import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { APP_BLOCK_TYPE } from '../apps/app-blocks';
import { PrismaService } from '../prisma/prisma.service';
import { ogSize, shareHtml, shareMeta } from './share';

const plain = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
const httpUrl = (url?: string) => (url && /^https?:\/\//i.test(url) ? ogSize(url) : '');

// Must match the section registry in admin/src/builder/sections.tsx and storefront/src/builder/sections.tsx.
export const SECTION_TYPES = [
  'Hero',
  'ImageWithText',
  'RichText',
  'ProductGrid',
  'FeaturedProduct',
  'CollectionList',
  'Banner',
  'Spacer',
  'Columns',
  'Card',
  'ProductMetafields',
  'CollectionMetafields',
  'ProductMain',
  'CollectionMain',
  'Metaobjects',
  'FAQ',
  'Testimonials',
  'Gallery',
  'Video',
  'LogoList',
  'Model3D',
  'Spline3D',
  'Slideshow',
  'Tabs',
  'Lookbook',
  'BeforeAfter',
  'Stats',
  'Features',
  'Countdown',
  'SiteHeader',
  'SiteFooter',
  'Synced',
  'Map',
  'Heading',
  'Button',
  'Image',
  'Divider',
  'Row',
  'Sidebar',
] as const;
// Nested blocks: which props of a section hold child sections, and which types may go there
// (sections.tsx NESTED_TYPES; no Columns in Columns, so nesting stops at one level).
const LOOK_KEYS = ['designStyle', 'palette', 'font'];
const SLOTS: Record<string, string[]> = { Columns: ['items'], Row: ['c1', 'c2', 'c3', 'c4'], Sidebar: ['main', 'side'] };
const NESTED_TYPES = ['Card', 'RichText', 'Banner', 'Heading', 'Button', 'Image', 'Divider', 'Spacer', 'Video'];
// Sidebar's main column and every Row column also take content sections (sections.tsx SIDEBAR_MAIN_TYPES)
const SIDEBAR_MAIN_TYPES = [...NESTED_TYPES, 'ProductGrid', 'FeaturedProduct', 'CollectionList', 'ImageWithText', 'FAQ', 'Testimonials', 'Gallery', 'Features', 'Stats', 'Tabs', 'Map'];

const MAX_SECTIONS = 120; // counts blocks inside Columns/Row too: a Row page is many small elements
const MAX_BYTES = 200_000;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type PageData = {
  root: { props: Record<string, unknown> };
  content: Array<{ type: string; props: Record<string, unknown> }>;
};

const summary = {
  id: true,
  slug: true,
  title: true,
  updatedAt: true,
  publishedVersion: { select: { id: true, version: true, createdAt: true } },
} satisfies Prisma.PageSelect;

@Injectable()
export class PageService {
  constructor(private readonly prisma: PrismaService) {}

  list(storeId: string) {
    return this.prisma.page.findMany({ where: { storeId }, select: summary, orderBy: { createdAt: 'asc' } });
  }

  async get(storeId: string, id: string) {
    const page = await this.prisma.page.findFirst({
      where: { id, storeId },
      include: {
        publishedVersion: { select: { id: true, version: true, createdAt: true } },
        versions: { select: { id: true, version: true, createdAt: true }, orderBy: { version: 'desc' } },
      },
    });
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }

  async create(storeId: string, input: { title?: string; slug?: string; data?: unknown; templateId?: string; look?: unknown }) {
    const title = input.title?.trim();
    if (input.templateId) {
      const template = await this.prisma.template.findFirst({ where: { id: input.templateId, published: true } });
      if (!template) throw new BadRequestException('Template not found');
      input = { ...input, data: template.data };
    }
    if (!title) throw new BadRequestException('title is required');
    const slug = (input.slug?.trim() || title).toLowerCase().normalize('NFD')
      .replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!SLUG.test(slug)) throw new BadRequestException('slug must be lowercase letters, digits and -');
    const draft = input.data === undefined ? { root: { props: {} }, content: [] } : this.parseData(input.data);
    // the create form's look (industry suggestion / picked style, palette, font) goes over the template's own
    const look = input.look && typeof input.look === 'object' ? (input.look as Record<string, unknown>) : {};
    const picked = Object.fromEntries(LOOK_KEYS.filter((k) => typeof look[k] === 'string' && /^[a-z]{1,20}$/.test(look[k] as string)).map((k) => [k, look[k]]));
    if (Object.keys(picked).length) {
      const root = (draft as { root?: { props?: Record<string, unknown> } }).root ?? {};
      (draft as { root: unknown }).root = { ...root, props: { ...(root.props ?? {}), ...picked } };
    }
    try {
      return await this.prisma.page.create({ data: { storeId, slug, title, draft }, select: summary });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException(`A page with slug "${slug}" already exists`);
      }
      throw e;
    }
  }

  async saveDraft(storeId: string, id: string, input: { title?: string; data?: unknown }) {
    await this.get(storeId, id);
    const title = input.title === undefined ? undefined : input.title.trim();
    if (title === '') throw new BadRequestException('title is required');
    await this.prisma.page.update({ where: { id }, data: { title, draft: this.parseData(input.data) } });
    return this.get(storeId, id);
  }

  // Snapshot the draft into a new immutable version and point the page at it.
  async publish(storeId: string, id: string) {
    const page = await this.get(storeId, id);
    const data = this.parseData(page.draft);
    await this.prisma.$transaction(async (tx) => {
      const version = await tx.pageVersion.create({
        data: { pageId: id, version: (page.versions[0]?.version ?? 0) + 1, data },
      });
      await tx.page.update({ where: { id }, data: { publishedVersionId: version.id } });
    });
    return this.get(storeId, id);
  }

  // Rollback: copy an old version back into the draft (publish again to make it live).
  async restore(storeId: string, id: string, versionId: string) {
    await this.get(storeId, id);
    const version = await this.prisma.pageVersion.findFirst({ where: { id: versionId, pageId: id } });
    if (!version) throw new NotFoundException('Version not found');
    await this.prisma.page.update({ where: { id }, data: { draft: version.data as Prisma.InputJsonValue } });
    return this.get(storeId, id);
  }

  async remove(storeId: string, id: string) {
    await this.get(storeId, id);
    await this.prisma.$transaction([
      this.prisma.page.update({ where: { id }, data: { publishedVersionId: null } }),
      this.prisma.pageVersion.deleteMany({ where: { pageId: id } }),
      this.prisma.page.delete({ where: { id } }),
    ]);
    return { deleted: true };
  }

  // Public: what the storefront renders.
  async published(storeId: string, slug: string) {
    const page = await this.prisma.page.findUnique({
      where: { storeId_slug: { storeId, slug } },
      select: { slug: true, title: true, publishedVersion: { select: { version: true, data: true } } },
    });
    if (!page?.publishedVersion) throw new NotFoundException('Page not published');
    return { slug: page.slug, title: page.title, version: page.publishedVersion.version, data: page.publishedVersion.data };
  }

  // Public: link preview page for Facebook / Zalo (see share.ts). shareUrl = the URL it was requested at.
  async share(store: { id: string; slug: string; name: string }, slug: string, shareUrl: string) {
    if (slug === 'header' || slug === 'footer' || slug === 'product' || slug === 'collection') throw new NotFoundException('Page not published');
    const page = await this.published(store.id, slug);
    const meta = shareMeta(page.data, slug === 'home' ? store.name : `${page.title} – ${store.name}`);
    return shareHtml(meta, shareUrl, await this.storefront(store, slug === 'home' ? '' : `pages/${encodeURIComponent(slug)}`), store.name);
  }

  // same title/description as the storefront product page; only products on sale
  async shareProduct(store: { id: string; slug: string; name: string }, productId: string, shareUrl: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, storeId: store.id, status: 'ACTIVE' },
      select: { id: true, name: true, description: true, seoTitle: true, seoDescription: true, images: { orderBy: { position: 'asc' }, take: 1, select: { url: true } } },
    });
    if (!product) throw new NotFoundException('Product not found');
    const meta = {
      title: product.seoTitle?.trim() || `${product.name} – ${store.name}`,
      description: plain(product.seoDescription?.trim() || product.description || ''),
      image: httpUrl(product.images[0]?.url),
    };
    return shareHtml(meta, shareUrl, await this.storefront(store, `products/${encodeURIComponent(product.id)}`), store.name);
  }

  // collection: its name, a few product names as the description, the first product photo
  async shareCollection(store: { id: string; slug: string; name: string }, slug: string, shareUrl: string) {
    const collection = await this.prisma.collection.findFirst({ where: { storeId: store.id, slug }, select: { name: true, slug: true } });
    if (!collection) throw new NotFoundException('Collection not found');
    const products = await this.prisma.product.findMany({
      where: { storeId: store.id, status: 'ACTIVE', collections: { some: { collection: { slug, storeId: store.id } } } },
      orderBy: { createdAt: 'desc' },
      take: 4,
      select: { name: true, images: { orderBy: { position: 'asc' }, take: 1, select: { url: true } } },
    });
    const meta = {
      title: `${collection.name} – ${store.name}`,
      description: products.map((p) => p.name).join(', '),
      image: httpUrl(products.find((p) => p.images[0])?.images[0].url),
    };
    return shareHtml(meta, shareUrl, await this.storefront(store, `collections/${encodeURIComponent(collection.slug)}`), store.name);
  }

  // storefront address of a path ('' = home), like the admin's storefrontUrl()
  private async storefront(store: { id: string; slug: string }, path: string) {
    const domain = await this.prisma.storeDomain.findFirst({ where: { storeId: store.id, isPrimary: true }, select: { hostname: true } });
    const base = (process.env.STOREFRONT_URL_TEMPLATE || 'http://{host}:5175').replace('{host}', domain?.hostname ?? store.slug).replace(/\/$/, '');
    return path ? `${base}/#/${path}` : `${base}/`;
  }

  // Shape check only; section props are rendered as text/escaped by React and URLs are
  // filtered at render time, so no HTML ever goes from here to the page.
  parseData(raw: unknown): Prisma.InputJsonObject {
    const data = raw as PageData;
    if (!data || typeof data !== 'object' || !Array.isArray(data.content)) {
      throw new BadRequestException('data.content must be an array');
    }
    if (JSON.stringify(data).length > MAX_BYTES) throw new BadRequestException('Page is too large');
    let count = 0;
    const parse = (section: PageData['content'][number], where: string, allowed: readonly string[]): PageData['content'][number] => {
      if (++count > MAX_SECTIONS) throw new BadRequestException(`At most ${MAX_SECTIONS} sections`);
      // App__<app>__<block> = a block from an installed app (rendered as a sandboxed iframe), allowed anywhere
      if (!section || !(allowed.includes(section.type) || APP_BLOCK_TYPE.test(String(section.type)))) {
        throw new BadRequestException(`${where}: unknown type "${section?.type}"`);
      }
      if (!section.props || typeof section.props !== 'object' || Array.isArray(section.props)) {
        throw new BadRequestException(`${where}: props must be an object`);
      }
      const props = { ...section.props };
      for (const slot of SLOTS[section.type] ?? []) {
        if (props[slot] === undefined) continue;
        if (!Array.isArray(props[slot])) throw new BadRequestException(`${where}: ${slot} must be a list of blocks`);
        props[slot] = (props[slot] as PageData['content']).map((child, j) => parse(child, `${where}, block ${j + 1}`, (section.type === 'Sidebar' && slot === 'main') || section.type === 'Row' ? SIDEBAR_MAIN_TYPES : NESTED_TYPES));
      }
      return { type: section.type, props };
    };
    const content = data.content.map((section, i) => parse(section, `Section ${i + 1}`, SECTION_TYPES));
    const rootProps = data.root?.props;
    return { root: { props: rootProps && typeof rootProps === "object" ? rootProps : {} }, content } as unknown as Prisma.InputJsonObject;
  }
}
