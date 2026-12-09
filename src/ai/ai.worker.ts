import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AiJobStatus, Prisma } from '@prisma/client';
import { PageService } from '../page/page.service';
import { PrismaService } from '../prisma/prisma.service';
import { ASSIST } from './ai.service';
import { libraryPhotos, polish, shopKind } from './design';

type Job = { id: string; storeId: string | null; brief: string; images: Prisma.JsonValue; input: Prisma.JsonValue; templateName: string | null; section: string | null };

// ai-service call with the shared key; ngrok's free plan may answer with a browser warning page, the header skips it
function post(path: string, body: unknown) {
  return fetch(`${process.env.AI_SERVICE_URL!.replace(/\/$/, '')}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'ngrok-skip-browser-warning': '1', ...(process.env.AI_SERVICE_TOKEN ? { 'x-api-key': process.env.AI_SERVICE_TOKEN } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs()),
  });
}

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

  private async run(job: Job) {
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

  private async generate(job: Job): Promise<Prisma.InputJsonObject> {
    if (job.section && ASSIST.includes(job.section)) return this.assist(job);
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
      const body = { brief, collections, images: job.images ?? {}, ...(type ? { type } : {}) };
      // a whole page streams its sections as they are written (an older ai-service ignores `stream`, answers JSON)
      res = await post(type ? 'generate-section' : 'generate', type ? body : { ...body, stream: true });
      // an older ai-service (e.g. a Colab still running an old ai.zip) has no /generate-section: write the whole page,
      // the page editor picks the section out of it (slower, same result)
      if (type && res.status === 404) res = await post('generate', body);
    } catch (e) {
      this.log.warn(`AI service request failed: ${(e as Error).message} ${String((e as { cause?: unknown }).cause ?? '')}`);
      throw new Error('The AI service did not answer in time. Try again later.');
    }
    const streamed = res.ok && (res.headers.get('content-type') ?? '').includes('ndjson');
    const body = (streamed ? await this.readStream(job, res) : await res.json().catch(() => null)) as { page?: unknown; detail?: { message?: string; errors?: string[] } | string } | null;
    if (!res.ok || !body?.page) {
      const detail = typeof body?.detail === 'object' ? body.detail : undefined;
      throw new Error(detail?.message ? `${detail.message}${detail.errors?.[0] ? `: ${detail.errors[0]}` : ''}` : `The AI service answered HTTP ${res.status}`);
    }
    // never trust another service's output: our own validator has the final say before anything is stored
    const page = this.pages.parseData(body.page) as unknown as Parameters<typeof polish>[0];
    await this.dress(job, page);
    return page as unknown as Prisma.InputJsonObject;
  }

  // Assistant jobs: a product description, or chat edit ops the page editor applies (and validates) itself.
  private async assist(job: Job): Promise<Prisma.InputJsonObject> {
    const input = (job.input ?? {}) as Record<string, unknown>;
    const store = job.storeId ? await this.prisma.store.findUnique({ where: { id: job.storeId }, select: { name: true } }) : null;
    const shop = store?.name ?? '';
    const edit = job.section === 'PageEdit';
    const collections = edit && job.storeId
      ? await this.prisma.collection.findMany({ where: { storeId: job.storeId }, select: { slug: true, name: true }, orderBy: { name: 'asc' }, take: 30 })
      : [];
    const rewrite = job.section === 'Rewrite';
    const review = job.section === 'Review';
    let res: Response;
    try {
      res = review
        ? await post('review', { blocks: input.blocks ?? [], shop })
        : rewrite
        ? await post('rewrite', { action: input.action, fields: input.fields ?? {}, shop, context: input.context ?? '' })
        : edit
          ? await post('edit-page', { instruction: job.brief, shop, outline: input.outline ?? [], collections })
          : await post('describe', { name: job.brief, shop, collections: input.collections ?? [], price: input.price || null, hint: input.hint ?? '' });
    } catch (e) {
      this.log.warn(`AI service request failed: ${(e as Error).message}`);
      throw new Error('The AI service did not answer in time. Try again later.');
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !body) throw new Error(`The AI service answered HTTP ${res.status}`);
    if (review) {
      // tips point at a block by index; the editor checks the index against the page it sent
      const count = Array.isArray(input.blocks) ? input.blocks.length : 0;
      const fixes = ['shorter', 'formal', 'warm', 'personalize', 'none'];
      const tips = (Array.isArray(body.tips) ? body.tips : [])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string')
        .slice(0, 4)
        .map((x) => ({
          block: Number.isInteger(x.block) && (x.block as number) >= -1 && (x.block as number) < count ? (x.block as number) : -1,
          text: (x.text as string).slice(0, 200),
          fix: fixes.includes(x.fix as string) ? (x.fix as string) : 'none',
        }));
      return { tips, source: String(body.source ?? '') } as Prisma.InputJsonObject;
    }
    if (rewrite) {
      // only the fields that were sent, as text: the editor merges them into the block
      const sent = (input.fields ?? {}) as Record<string, unknown>;
      const got = (body.fields && typeof body.fields === 'object' ? body.fields : {}) as Record<string, unknown>;
      const fields = Object.fromEntries(Object.keys(sent).filter((k) => typeof got[k] === 'string').map((k) => [k, (got[k] as string).slice(0, 2000)]));
      if (!Object.keys(fields).length) throw new Error('The AI service sent no text');
      return { fields, source: String(body.source ?? '') };
    }
    if (edit) {
      if (!Array.isArray(body.ops)) throw new Error('The AI service sent no edits');
      return { reply: String(body.reply ?? '').slice(0, 300), ops: body.ops.slice(0, 8), source: String(body.source ?? '') } as Prisma.InputJsonObject;
    }
    if (typeof body.text !== 'string' || !body.text.trim()) throw new Error('The AI service sent no description');
    return { text: body.text.slice(0, 1200), source: String(body.source ?? '') };
  }

  // NDJSON from /generate {stream: true}: every {"partial": [...]} goes into the job's result while it runs, so the
  // admin can show the page being built; the last line is {"page"} or {"error"} (returned as the JSON body would be).
  private async readStream(job: Job, res: Response): Promise<Record<string, unknown> | null> {
    let last: Record<string, unknown> | null = null;
    let buffer = '';
    const handle = async (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as Record<string, unknown>;
      if (!Array.isArray(event.partial)) {
        last = event.error ? { detail: event.error } : event;
        return;
      }
      try {
        // the same checks as the final page; a partial that fails them is just not shown
        const page = this.pages.parseData({ root: { props: {} }, content: event.partial }) as unknown as Parameters<typeof polish>[0];
        await this.dress(job, page);
        await this.prisma.aiJob.updateMany({ where: { id: job.id, status: AiJobStatus.RUNNING }, data: { result: { partial: true, content: page.content } as unknown as Prisma.InputJsonObject } });
      } catch {
        return;
      }
    };
    for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) await handle(line);
    }
    await handle(buffer);
    return last;
  }

  // photos, then (a whole page only, not one rewritten section) the design rules of design.ts
  private async dress(job: Job, page: Parameters<typeof polish>[0]) {
    if (job.storeId) await this.fillImages(job.storeId, job.brief, page.content);
    if (!job.section) polish(page);
  }

  // The model may not invent image URLs. Empty Hero images get a photo from the library for this kind of shop (a
  // product packshot makes a poor banner); empty ImageWithText images get the store's own product photos first.
  private async fillImages(storeId: string, brief: string, content: Array<{ type: string; props: Record<string, unknown> }>) {
    const empty = content.filter((s) => (s.type === 'Hero' || s.type === 'ImageWithText') && !s.props.imageUrl);
    if (!empty.length) return;
    const [store, products] = await Promise.all([
      this.prisma.store.findUnique({ where: { id: storeId }, select: { name: true } }),
      this.prisma.product.findMany({
        where: { storeId, status: 'ACTIVE' },
        select: { name: true, images: { where: { position: 0, url: { startsWith: 'http' } }, select: { url: true }, take: 1 } },
        orderBy: { createdAt: 'asc' },
        take: 30,
      }),
    ]);
    const library = libraryPhotos(shopKind([brief, store?.name ?? '', ...products.map((p) => p.name)].join(' ')));
    const own = products.flatMap((p) => p.images.map((i) => i.url));
    const heroPhotos = [...library];
    const storyPhotos = [...own, ...library.slice(1)];
    for (const section of empty) {
      const url = section.type === 'Hero' ? heroPhotos.shift() ?? storyPhotos.shift() : storyPhotos.shift() ?? heroPhotos.shift();
      if (url) section.props.imageUrl = url;
    }
  }
}
