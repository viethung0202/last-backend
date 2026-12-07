// Link preview for Facebook / Zalo / Messenger. Their crawlers don't run JavaScript and the storefront is a SPA with
// hash routes (#/pages/x never reaches a server), so a shared storefront link shows no title or image.
// The share link points here instead: a tiny HTML page with the Open Graph tags of the published page,
// and a script that sends people on to the real storefront page (crawlers stop at the tags).
// No <link rel=canonical> to the storefront: a crawler following it would land on the page without tags.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const http = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : '');
// Cloudinary: 1200x630 JPEG, the size and format every crawler accepts
export const ogSize = (url: string) =>
  url.replace(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)/, '$1c_fill,g_auto,w_1200,h_630,f_jpg,q_auto/');

type Section = { type?: string; props?: Record<string, unknown> };
type PageData = { root?: { props?: Record<string, unknown> }; content?: Section[] };

// same rules as pageMeta() in the builder sections (storefront <title>/meta and the editor's share preview)
export function shareMeta(data: unknown, fallbackTitle: string) {
  const d = (data ?? {}) as PageData;
  const root = d.root?.props ?? {};
  const hero = d.content?.find((s) => s.type === 'Hero')?.props ?? {};
  const image = http(root.ogImage) || http(hero.imageUrl);
  return {
    title: str(root.seoTitle).trim() || fallbackTitle,
    description: (str(root.seoDescription).trim() || str(hero.subtitle)).slice(0, 300),
    image: image && ogSize(image),
  };
}

export function shareHtml(meta: { title: string; description: string; image: string }, shareUrl: string, target: string, site: string) {
  const tags = [
    ['og:type', 'website'],
    ['og:site_name', site],
    ['og:title', meta.title],
    ['og:description', meta.description],
    ['og:url', shareUrl],
    ['og:image', meta.image],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`);
  if (meta.image.includes('/c_fill,g_auto,w_1200,h_630,')) tags.push('<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">');
  return `<!doctype html>
<html><head><meta charset="utf-8">
<title>${esc(meta.title)}</title>
${meta.description ? `<meta name="description" content="${esc(meta.description)}">\n` : ''}${tags.join('\n')}
<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}">
<meta name="robots" content="noindex">
<script>location.replace(${JSON.stringify(target).replace(/</g, '\\u003c')})</script>
</head><body><a href="${esc(target)}">${esc(meta.title)}</a></body></html>`;
}
