import { designFullPage, dropCatalogLinks, isEnglish, matchGridTitles, fixCollectionLinks, libraryPhotos, polish, referencePhotos, shopKind } from './design';

describe('AI page design rules', () => {
  it('finds the kind of shop by whole words, most hits wins', () => {
    expect(shopKind('Gốm Bát Tràng men lam vẽ tay')).toBe('ceramics'); // "Tràng" is not "trà"
    expect(shopKind('Tiệm bánh Đà Lạt: bông lan, bánh mì hoa cúc')).toBe('bakery'); // one "hoa", two "bánh"
    expect(shopKind('Trà sen Tây Hồ')).toBe('tea');
    expect(shopKind('Ốp lưng điện thoại, tai nghe')).toBe('tech');
    expect(shopKind('Nến thơm sáp đậu nành')).toBe('candles');
    expect(shopKind('Pate cho chó mèo')).toBe('pets');
    expect(shopKind('Trái cây, hoa quả sạch Đà Lạt')).toBe('produce'); // "hoa quả" ties with "hoa": produce comes first
    expect(shopKind('Tour Hạ Long, homestay')).toBe('travel');
    expect(shopKind('Len Nhà Bống: móc len handmade')).toBe('handmade');
    expect(shopKind('Balo và túi xách da')).toBe('shoes');
    expect(shopKind('Mũ bảo hiểm 3/4, phụ kiện xe máy')).toBe('vehicles'); // "phụ kiện" alone is tech
    expect(shopKind('Xe đạp thể thao, xe đạp địa hình')).toBe('bicycles');
    expect(shopKind('Điện nước Minh Phát: ống nước, ổ cắm, máy khoan')).toBe('hardware');
    expect(shopKind('Dụng cụ tập gym tại nhà')).toBe('sport'); // tie on "dụng cụ": sport comes first
    expect(shopKind('Văn phòng cho thuê')).toBe('gifts'); // "văn phòng phẩm" is a phrase, not "văn phòng"
    expect(libraryPhotos('nope')).toEqual(libraryPhotos('gifts'));
  });

  it('drops stats the model filled with words', () => {
    const stat = (value: unknown, suffix: string) => ({ value, suffix, label: 'x' });
    const page = { content: [
      { type: 'Stats', props: { items: [stat(98, '%'), stat(5, 'năm'), stat(7, 'điều chỉnh')] } },
      { type: 'Stats', props: { items: [stat(10, 'được hỗ trợ'), stat('nhiều', '')] } },
    ] };
    polish(page);
    expect(page.content).toEqual([{ type: 'Stats', props: { items: [stat(98, '%'), stat(5, 'năm')], style: { background: 'dark' } } }]);
  });

  it('uses separate unbranded coffee imagery for the page background, hero, story and gallery', () => {
    const media = referencePhotos('coffee');
    expect(media.background).toContain('photo-1447933601403-0c6688de566e');
    expect(media.hero).not.toBe(media.background);
    expect(media.story).not.toBe(media.hero);
    expect(new Set(media.gallery).size).toBe(media.gallery.length);
    // the gallery never repeats the hero, background or story photo, and another brief gets other photos
    expect(media.gallery).not.toContain(media.hero);
    expect(media.gallery).not.toContain(media.background);
    expect(media.gallery).not.toContain(media.story);
    expect(referencePhotos('tea', 'Mùa nhài').story).not.toBe(referencePhotos('tea', 'Trà Tết').story);
  });

  it('turns Gemini copy and art direction into editable full-page blocks', () => {
    const page = { root: { props: { palette: 'warm' } as Record<string, unknown> }, content: [
      { type: 'Hero', props: { title: 'Mộc Coffee', imageUrl: '' } },
      { type: 'ImageWithText', props: { title: 'Câu chuyện Mộc', text: 'Chọn cà phê theo gu của bạn.', buttonLabel: 'Xem cà phê', buttonLink: '#/collections/all' } },
      { type: 'ProductGrid', props: { title: 'Cà phê của Mộc', collection: 'all' } },
    ] as Array<{ type: string; props: Record<string, unknown> }> };
    designFullPage(page, 'Trang cà phê ấm áp', 'Mộc Coffee', { palette: 'warm', designStyle: 'rustic', background: 'photo', effects: 'on', storyLayout: 'row', galleryTitle: 'Khoảnh khắc cà phê', galleryCaptions: ['Hạt cà phê'], ctaTitle: 'Ghé Mộc', ctaLabel: 'Xem sản phẩm' });
    expect(page.root.props).toMatchObject({ palette: 'warm', effects: 'on', bgOverlay: 'strong', headingFont: 'Playfair Display' });
    expect(page.root.props.bgImage).toContain('images.unsplash.com');
    expect(page.content.map((s) => s.type)).toEqual(['Hero', 'Row', 'ProductGrid', 'Gallery', 'Row']);
    expect((page.content[1].props.c1 as Array<{ type: string }>).map((s) => s.type)).toEqual(['Heading', 'Divider', 'RichText', 'Button']);
    expect((page.content[3].props.images as Array<{ imageUrl: string }>)[0].imageUrl).toContain('images.unsplash.com');
    // the Mùa sen look: wide image column floating, grid spaced
    expect(page.content[1].props).toMatchObject({ ratio: 'wide-last', mobileOrder: 'reverse' });
    expect((page.content[1].props.c2 as Array<{ props: Record<string, unknown> }>)[0].props.effect).toBe('float');
    expect(page.content[2].props.style).toMatchObject({ spaceTop: 'large', animation: 'fade' });
    // on the photo background no block gets its own colour band except the closing call to action
    const bands = page.content.filter((s) => (s.props.style as { background?: string } | undefined)?.background).map((s) => s.props.id);
    expect(bands).toEqual(['ai-final-row']);
  });

  it('keeps tinted bands on a solid background', () => {
    const page = { root: { props: {} as Record<string, unknown> }, content: [
      { type: 'ProductGrid', props: { title: 'Cà phê', collection: 'all' } },
    ] as Array<{ type: string; props: Record<string, unknown> }> };
    designFullPage(page, 'Trang cà phê', 'Mộc Coffee', { background: 'solid', effects: 'on', storyLayout: 'row', galleryTitle: 'Ảnh', ctaTitle: '' });
    expect((page.content.find((s) => s.type === 'Gallery')?.props.style as { background?: string }).background).toBe('surface');
  });

  it('dresses a page without overriding what is set', () => {
    const page = {
      root: { props: { palette: 'floral' } as Record<string, unknown> },
      content: [
        { type: 'Hero', props: { imageUrl: 'https://x/hero.jpg', height: 'medium' } },
        { type: 'ImageWithText', props: {} },
        { type: 'ImageWithText', props: {} },
        { type: 'Stats', props: { items: [{ value: 98, suffix: '%' }, { value: 3, suffix: '' }] } },
        { type: 'Features', props: { items: [1, 2, 3] } },
        { type: 'FAQ', props: { style: { background: 'accent' } } },
      ] as Array<{ type: string; props: Record<string, unknown> }>,
    };
    polish(page);
    const [hero, a, b, stats, features, faq] = page.content.map((s) => s.props);
    expect(page.root.props).toMatchObject({ headingFont: 'Playfair Display', ogImage: 'https://x/hero.jpg' });
    expect(hero.height).toBe('large');
    expect([a.imagePosition, b.imagePosition]).toEqual(['left', 'right']);
    expect([a.style, b.style]).toEqual([undefined, { background: 'surface' }]);
    expect(stats.style).toEqual({ background: 'dark' });
    expect([features.columns, features.style]).toEqual([3, undefined]);
    expect(faq.style).toEqual({ background: 'accent' });
  });

  it('sends links to unknown collections to all products, nested blocks included', () => {
    const blocks = [
      { props: { buttonLink: '#/collections/ca-phe-hat', link: '#/collections/c-ph-h-t' } },
      { props: { c1: [{ type: 'Button', props: { buttonLink: '#/collections/nope', other: '#/pages/about' } }] } },
    ];
    fixCollectionLinks(blocks, ['c-ph-h-t']);
    expect(blocks[0].props).toEqual({ buttonLink: '#/collections/all', link: '#/collections/c-ph-h-t' });
    expect((blocks[1].props.c1 as Array<{ props: unknown }>)[0].props).toEqual({ buttonLink: '#/collections/all', other: '#/pages/about' });
  });

  it('does not repeat the product grid title on the gallery', () => {
    const page = { root: { props: {} as Record<string, unknown> }, content: [
      { type: 'ProductGrid', props: { title: 'Bộ sưu tập mùa hè 2027', collection: 'all' } },
    ] as Array<{ type: string; props: Record<string, unknown> }> };
    designFullPage(page, 'Trà nhài', 'Tiệm Trà Sen', { background: 'solid', effects: 'on', storyLayout: 'row', galleryTitle: 'Bộ sưu tập mùa hè 2027', ctaTitle: '' });
    expect(page.content.find((s) => s.type === 'Gallery')?.props.title).toBe('Khoảnh khắc ở Tiệm Trà Sen');
  });

  it('tells an English brief from a Vietnamese one despite the shop prefix', () => {
    expect(isEnglish('Shop Mộc Coffee. Moc Coffee: single-origin Arabica from Cau Dat, roasted every Monday.')).toBe(true);
    expect(isEnglish('Summer sale 20% off all dresses')).toBe(true);
    expect(isEnglish('Shop Mộc Coffee. Cà phê hạt Cầu Đất rang mộc ở Đà Lạt')).toBe(false);
    expect(isEnglish('Make it look luxury but also very playful.')).toBe(true);
    expect(isEnglish('tiem banh nha lam o ha noi, banh mi sourdough')).toBe(false);
  });

  it('titles a product grid after its collection when the AI title names something else', () => {
    const cols = [{ slug: 'qu-t-ng', name: 'Quà tặng' }, { slug: 'tra', name: 'Trà' }];
    const blocks = [
      { type: 'ProductGrid', props: { title: 'Cà phê túi lọc', collection: 'qu-t-ng' } },
      { type: 'ProductGrid', props: { title: 'Sản phẩm trà', collection: 'tra' } },
      { type: 'ProductGrid', props: { title: 'Bán chạy', collection: 'all' } },
    ];
    matchGridTitles(blocks, cols, false);
    expect(blocks.map((b) => b.props.title)).toEqual(['Quà tặng', 'Sản phẩm trà', 'Bán chạy']);
  });

  it('clears links into the catalogue for a store without products', () => {
    const blocks = [
      { props: { buttonLabel: 'Đặt bánh', buttonLink: '#/collections/all', link: '#/pages/lien-he' } },
      { props: { c1: [{ type: 'Button', props: { buttonLink: '#/collections/banh' } }] } },
    ];
    dropCatalogLinks(blocks);
    expect(blocks[0].props).toEqual({ buttonLabel: '', buttonLink: '', link: '#/pages/lien-he' });
    expect(blocks[1].props.c1).toEqual([]);
    const page = [{ props: { id: 'ai-final-row', c1: [{ type: 'Heading', props: {} }, { type: 'Button', props: { buttonLink: '#/collections/all' } }] } }];
    dropCatalogLinks(page);
    expect(page).toEqual([]); // the CTA band lost its only button
  });
});
