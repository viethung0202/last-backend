import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AiJobStatus, Prisma } from '@prisma/client';
import { PageService } from '../page/page.service';
import { PrismaService } from '../prisma/prisma.service';

const timeoutMs = () => Number(process.env.AI_TIMEOUT_MS ?? 120_000);

// ponytail: jobs live in PostgreSQL and this in-process loop runs one at a time (the model serves one request
// at a time anyway). Several API instances are safe: a job is claimed with a PENDING -> RUNNING update.
// Move to BullMQ if jobs need retries/priorities or the API should not run them itself.
@Injectable()
export class AiWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(AiWorker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly pages: PageService,
  ) {}

  onModuleInit() {
    const every = Number(process.env.AI_POLL_MS ?? 2000);
    if (!process.env.AI_SERVICE_URL || !(every > 0)) return;
    this.timer = setInterval(() => void this.tick(), every);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.failStuck();
      const job = await this.claim();
      if (job) await this.run(job);
    } catch (e) {
      this.log.error(e);
    } finally {
      this.busy = false;
    }
  }

  // A crash mid-job leaves it RUNNING forever; give up on it after twice the AI timeout.
  private failStuck() {
    return this.prisma.aiJob.updateMany({
      where: { status: AiJobStatus.RUNNING, startedAt: { lt: new Date(Date.now() - 2 * timeoutMs()) } },
      data: { status: AiJobStatus.FAILED, error: 'Timed out', finishedAt: new Date() },
    });
  }

  private async claim() {
    const job = await this.prisma.aiJob.findFirst({ where: { status: AiJobStatus.PENDING }, orderBy: { createdAt: 'asc' } });
    if (!job) return null;
    const { count } = await this.prisma.aiJob.updateMany({
      where: { id: job.id, status: AiJobStatus.PENDING },
      data: { status: AiJobStatus.RUNNING, startedAt: new Date() },
    });
    return count ? job : null;
  }

  private async run(job: { id: string; storeId: string | null; brief: string; images: Prisma.JsonValue; templateName: string | null; section: string | null }) {
    try {
      const page = await this.generate(job);
      await this.prisma.$transaction(async (tx) => {
        await tx.aiJob.update({ where: { id: job.id }, data: { status: AiJobStatus.SUCCEEDED, result: page, finishedAt: new Date() } });
        if (job.templateName) {
          await tx.template.create({
            data: { name: job.templateName, description: `AI: ${job.brief.slice(0, 200)}`, data: page, source: 'AI', published: false },
          });
        }
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unknown error';
      this.log.warn(`Job ${job.id} failed: ${message}`);
      await this.prisma.aiJob.update({ where: { id: job.id }, data: { status: AiJobStatus.FAILED, error: message.slice(0, 500), finishedAt: new Date() } });
    }
  }

  private async generate(job: { storeId: string | null; brief: string; images: Prisma.JsonValue; section: string | null }) {
    // the model may only link to this store's collections, so send the real ones
    const collections = job.storeId
      ? await this.prisma.collection.findMany({ where: { storeId: job.storeId }, select: { slug: true, name: true }, orderBy: { name: 'asc' }, take: 30 })
      : [];
    // the model was trained on briefs that name the shop; a short brief without it makes the model invent a name
    const store = job.storeId ? await this.prisma.store.findUnique({ where: { id: job.storeId }, select: { name: true } }) : null;
    const brief = store && !job.brief.toLowerCase().includes(store.name.toLowerCase()) ? `Shop ${store.name}. ${job.brief}`.slice(0, 2000) : job.brief; // ai-service caps briefs at 2000
    let res: Response;
    try {
      // a section job (page editor "Rewrite / Create with AI") asks for that one section: a few seconds, not a page.
      // A Card has no model section of its own: its copy comes from an ImageWithText (the editor maps the props).
      const type = job.section === 'Card' ? 'ImageWithText' : job.section;
      const post = (path: string) =>
        fetch(`${process.env.AI_SERVICE_URL!.replace(/\/$/, '')}/${path}`, {
          method: 'POST',
          // ngrok's free plan may answer with a browser warning page instead of forwarding; this header skips it
          headers: { 'content-type': 'application/json', 'ngrok-skip-browser-warning': '1', ...(process.env.AI_SERVICE_TOKEN ? { 'x-api-key': process.env.AI_SERVICE_TOKEN } : {}) },
          body: JSON.stringify({ brief, collections, images: job.images ?? {}, ...(type ? { type } : {}) }),
          signal: AbortSignal.timeout(timeoutMs()),
        });
      res = await post(type ? 'generate-section' : 'generate');
      // an older ai-service (e.g. a Colab still running an old ai.zip) has no /generate-section: write the whole page,
      // the page editor picks the section out of it (slower, same result)
      if (type && res.status === 404) res = await post('generate');
    } catch (e) {
      this.log.warn(`AI service request failed: ${(e as Error).message} ${String((e as { cause?: unknown }).cause ?? '')}`);
      throw new Error('The AI service did not answer in time. Try again later.');
    }
    const body = (await res.json().catch(() => null)) as { page?: unknown; detail?: { message?: string; errors?: string[] } | string } | null;
    if (!res.ok || !body?.page) {
      const detail = typeof body?.detail === 'object' ? body.detail : undefined;
      throw new Error(detail?.message ? `${detail.message}${detail.errors?.[0] ? `: ${detail.errors[0]}` : ''}` : `The AI service answered HTTP ${res.status}`);
    }
    // never trust another service's output: our own validator has the final say before anything is stored
    const page = this.pages.parseData(body.page) as unknown as { content: Array<{ type: string; props: Record<string, unknown> }> };
    if (job.storeId) await this.fillImages(job.storeId, page.content);
    return page as unknown as Prisma.InputJsonObject;
  }

  // The model may not invent image URLs, so a brief without photos gives bare sections;
  // use the store's own product photos for the empty Hero / ImageWithText images instead.
  private async fillImages(storeId: string, content: Array<{ type: string; props: Record<string, unknown> }>) {
    const empty = content.filter((s) => (s.type === 'Hero' || s.type === 'ImageWithText') && !s.props.imageUrl);
    if (!empty.length) return;
    const images = await this.prisma.productImage.findMany({
      where: { position: 0, url: { startsWith: 'http' }, product: { storeId, status: 'ACTIVE' } },
      select: { url: true },
      orderBy: { product: { createdAt: 'asc' } },
      take: empty.length,
    });
    empty.forEach((section, i) => {
      if (images[i]) section.props.imageUrl = images[i].url;
    });
  }
}
