import { shareHtml, shareMeta } from './share';

describe('share page', () => {
  it('takes SEO fields first, then the hero, and sizes Cloudinary images for previews', () => {
    const meta = shareMeta(
      { root: { props: { seoTitle: '', ogImage: '' } }, content: [{ type: 'Hero', props: { subtitle: 'Trà mới', imageUrl: 'https://res.cloudinary.com/x/image/upload/v1/a.jpg' } }] },
      'Mùa sen – Tiệm',
    );
    expect(meta).toEqual({ title: 'Mùa sen – Tiệm', description: 'Trà mới', image: 'https://res.cloudinary.com/x/image/upload/c_fill,g_auto,w_1200,h_630,f_jpg,q_auto/v1/a.jpg' });
    expect(shareMeta({ root: { props: { seoTitle: 'SEO', ogImage: 'javascript:alert(1)' } } }, 'x')).toEqual({ title: 'SEO', description: '', image: '' });
  });

  it('escapes page text and the redirect target', () => {
    const html = shareHtml({ title: '"><script>x</script>', description: '', image: '' }, 'https://api/s', 'https://shop/#/pages/a</script>', 'Shop');
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('a</script>');
    expect(html).toContain('<meta property="og:title" content="&#34;&#62;&#60;script&#62;x&#60;/script&#62;">');
    expect(html).toContain('<meta property="og:url" content="https://api/s">');
    expect(html).not.toContain('og:image');
  });
});
