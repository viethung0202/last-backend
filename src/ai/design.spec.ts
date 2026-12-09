import { libraryPhotos, polish, shopKind } from './design';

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
});
