import { BadRequestException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AiJobStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type AiRequest = { brief?: unknown; images?: { hero?: unknown; story?: unknown }; section?: unknown };
const SECTIONS = ['Hero', 'Banner', 'RichText', 'ImageWithText', 'Card'];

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
    const brief = typeof input.brief === 'string' ? input.brief.trim() : '';
    if (brief.length < 10 || brief.length > 2000) throw new BadRequestException('brief must be 10 to 2000 characters');
    const images: Record<string, string> = {};
    for (const role of ['hero', 'story'] as const) {
      const url = input.images?.[role];
      if (url === undefined || url === '') continue;
      if (typeof url !== 'string' || !/^https?:\/\/\S{1,500}$/i.test(url)) throw new BadRequestException(`images.${role} must be an http(s) URL`);
      images[role] = url;
    }
    const section = input.section ?? null;
    if (section !== null && !SECTIONS.includes(section as string)) throw new BadRequestException(`section must be one of ${SECTIONS.join(', ')}`);
    if (storeId) await this.assertQuota(storeId, section !== null);
    return this.prisma.aiJob.create({ data: { storeId, brief, images, templateName, section: section as string | null }, select: listed });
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
