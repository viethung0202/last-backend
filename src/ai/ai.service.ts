import { BadRequestException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AiJobStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AI_LOOKS } from './design';

export type AiRequest = { brief?: unknown; images?: { hero?: unknown; story?: unknown; background?: unknown; reference?: unknown }; referencePage?: { storeSlug?: unknown; pageSlug?: unknown }; section?: unknown; input?: unknown; look?: unknown };
const SECTIONS = ['Hero', 'Banner', 'RichText', 'ImageWithText', 'Card', 'FAQ', 'Testimonials', 'Features', 'Stats', 'Countdown'];
// assistant jobs: brief = the product name / the chat instruction, input = what the model needs besides it
export const ASSIST = ['ProductDescription', 'PageEdit', 'Rewrite', 'Review'];
const REWRITE_ACTIONS = ['shorter', 'formal', 'warm', 'english', 'personalize', 'seo', 'follow'];
const MAX_INPUT = 30_000;
// a job made from a reference image: its brief starts with this, the rest is the merchant's own note
export const REFERENCE_PREFIX = 'Theo ảnh mẫu: ';

const listed = { id: true, brief: true, status: true, error: true, createdAt: true, finishedAt: true } satisfies Prisma.AiJobSelect;

@Injectable()
export class AiService {
  constructor(private readonly prisma: PrismaService) {}

  enabled() {
    return Boolean(process.env.AI_SERVICE_URL);
  }

  // Validates the request, enforces the per-store quota (GPU time costs money) and queues a job.
  // storeId null = platform admin generating a template (no quota, no store collections).
  async create(storeId: string | null, input: AiRequest, templateName?: string) {
    if (!this.enabled()) throw new ServiceUnavailableException('AI generation is not configured');
    let brief = typeof input.brief === 'string' ? input.brief.trim() : '';
    const assist = ASSIST.includes(input.section as string);
    // image -> page: the brief is written from the reference image (worker), the merchant's words are optional
    const reference = !assist && !input.section && typeof input.images?.reference === 'string' && input.images.reference !== '';
    if (reference) {
      if (brief.length > 500) throw new BadRequestException('brief must be at most 500 characters');
      brief = brief ? `${REFERENCE_PREFIX}${brief}` : REFERENCE_PREFIX.slice(0, -2);
    } else if (assist) {
      if (brief.length < 2 || brief.length > 500) throw new BadRequestException('brief must be 2 to 500 characters');
    } else if (brief.length < 10 || brief.length > 2000) throw new BadRequestException('brief must be 10 to 2000 characters');
    const images: Record<string, string> = {};
    for (const role of ['hero', 'story', 'background', 'reference'] as const) {
      const url = input.images?.[role];
      if (url === undefined || url === '') continue;
      if (typeof url !== 'string' || !/^https?:\/\/\S{1,500}$/i.test(url)) throw new BadRequestException(`images.${role} must be an http(s) URL`);
      images[role] = url;
    }
    const section = input.section ?? null;
    if (section !== null && !SECTIONS.includes(section as string) && !assist) {
      throw new BadRequestException(`section must be one of ${[...SECTIONS, ...ASSIST].join(', ')}`);
    }
    let extra = assist ? this.parseInput(section as string, input.input) : undefined;
    if (input.referencePage !== undefined) {
      if (assist || section || reference || !storeId) throw new BadRequestException('referencePage is only available for a whole store page');
      if (!input.referencePage || typeof input.referencePage !== 'object') throw new BadRequestException('referencePage must be an object');
      const { storeSlug, pageSlug } = input.referencePage;
      const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
      if (typeof storeSlug !== 'string' || typeof pageSlug !== 'string' || !slug.test(storeSlug) || !slug.test(pageSlug)) {
        throw new BadRequestException('referencePage needs valid storeSlug and pageSlug');
      }
      extra = { referencePage: { storeSlug, pageSlug } };
    }
    if (storeId) await this.assertQuota(storeId, section !== null);
    if (input.look !== undefined && input.look !== '') {
      if (assist || section || typeof input.look !== 'string' || !Object.hasOwn(AI_LOOKS, input.look)) throw new BadRequestException(`look must be one of ${Object.keys(AI_LOOKS).join(', ')}`);
      extra = { ...((extra ?? {}) as Record<string, Prisma.InputJsonValue>), look: input.look };
    }
    return this.prisma.aiJob.create({ data: { storeId, brief, images, templateName, section: section as string | null, input: extra }, select: listed });
  }

  // Shape and size only: the ai-service validates again and the editor applies the answer through its own checks.
  private parseInput(kind: string, raw: unknown): Prisma.InputJsonObject {
    const input = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    if (JSON.stringify(input).length > MAX_INPUT) throw new BadRequestException('input is too large');
    if (kind === 'PageEdit') {
      const outline = Array.isArray(input.outline) ? input.outline : [];
      if (outline.length > 60 || outline.some((b) => !b || typeof b !== 'object' || typeof (b as { type?: unknown }).type !== 'string')) {
        throw new BadRequestException('input.outline must be a list of {type, props}');
      }
      return { outline: outline.map((b) => ({ type: String(b.type).slice(0, 80), props: b.props && typeof b.props === 'object' ? b.props : {} })) } as Prisma.InputJsonObject;
    }
    if (kind === 'Rewrite') {
      const fields = input.fields && typeof input.fields === 'object' && !Array.isArray(input.fields) ? (input.fields as Record<string, unknown>) : {};
      const entries = Object.entries(fields);
      if (!REWRITE_ACTIONS.includes(input.action as string)) throw new BadRequestException(`action must be one of ${REWRITE_ACTIONS.join(', ')}`);
      if (!entries.length || entries.length > 8 || entries.some(([k, v]) => k.length > 40 || typeof v !== 'string' || v.length > 2000)) {
        throw new BadRequestException('input.fields must be 1 to 8 texts');
      }
      return { action: input.action as string, fields: fields as Prisma.InputJsonObject, context: typeof input.context === 'string' ? input.context.slice(0, 1500) : '' };
    }
    if (kind === 'Review') {
      const blocks = Array.isArray(input.blocks) ? input.blocks : [];
      if (!blocks.length || blocks.length > 40 || blocks.some((b) => !b || typeof b !== 'object' || typeof (b as { type?: unknown }).type !== 'string')) {
        throw new BadRequestException('input.blocks must be 1 to 40 blocks');
      }
      return {
        blocks: blocks.map((b: { type: string; text?: unknown }) => ({ type: b.type.slice(0, 40), text: typeof b.text === 'string' ? b.text.slice(0, 500) : '' })),
      } as Prisma.InputJsonObject;
    }
    const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 10).map((x: string) => x.slice(0, 80)) : []);
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    return { collections: texts(input.collections), price: text(input.price, 40), hint: text(input.hint, 300) };
  }

  // Pages and single sections have separate daily quotas: a section costs a few seconds of model time, a page 20-40 s.
  // ponytail: counts per store, not per user; add a userId column if one member could hog the quota.
  private async assertQuota(storeId: string, isSection: boolean) {
    const [active, today] = await Promise.all([
      this.prisma.aiJob.count({ where: { storeId, status: { in: [AiJobStatus.PENDING, AiJobStatus.RUNNING] } } }),
      this.prisma.aiJob.count({
        where: { storeId, section: isSection ? { not: null } : null, status: { not: AiJobStatus.FAILED }, createdAt: { gt: new Date(Date.now() - 86_400_000) } },
      }),
    ]);
    if (active >= 2) throw new HttpException('Wait for your current generations to finish', HttpStatus.TOO_MANY_REQUESTS);
    const max = isSection ? Number(process.env.AI_SECTION_DAILY_LIMIT ?? 100) : Number(process.env.AI_DAILY_LIMIT ?? 20);
    if (today >= max) throw new HttpException('Daily AI generation limit reached', HttpStatus.TOO_MANY_REQUESTS);
  }

  list(storeId: string | null) {
    return this.prisma.aiJob.findMany({ where: { storeId, section: null }, select: listed, orderBy: { createdAt: 'desc' }, take: 10 });
  }

  async get(storeId: string, id: string) {
    const job = await this.prisma.aiJob.findFirst({ where: { id, storeId }, select: { ...listed, result: true } });
    if (!job) throw new HttpException('Job not found', HttpStatus.NOT_FOUND);
    return job;
  }
}
