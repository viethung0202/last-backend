// What makes an AI page look designed, done by rules after the model: the model (3B, CPU) writes the copy and picks
// the blocks; photos, alternating backgrounds, image sides and a heading font come from here. Same input -> same page,
// so the page shown while it streams matches the final one.

type Section = { type: string; props: Record<string, unknown> };
type Page = { root?: { props?: Record<string, unknown> }; content: Section[] };

const photo = (id: string) => `https://images.unsplash.com/photo-${id}?w=1600&q=80&auto=format&fit=crop`;

// Unsplash photos picked by hand (looked at each one; no brand logos), first one = hero. Words are matched as whole
// words on the brief, the shop name and its product names; most hits wins.
// ponytail: 26 kinds of shop (bags share the shoes row: most bag photos carry a logo); a shop that fits none gets the neutral gift/shopping set. Add a kind = add a row.
export const IMAGE_LIBRARY: Record<string, { words: string[]; photos: string[] }> = {
  coffee: { words: ['cà phê', 'cafe', 'coffee', 'arabica', 'robusta', 'espresso', 'cold brew', 'rang xay'], photos: ['1495474472287-4d71bcdd2085', '1501339847302-ac426a4a7cbb', '1442512595331-e89e73853f31', '1511920170033-f8396924c348', '1447933601403-0c6688de566e'] },
  tea: { words: ['trà', 'tea', 'matcha', 'ô long', 'oolong', 'trà sen'], photos: ['1564890369478-c89ca6d9cde9', '1563822249548-9a72b6353cd1', '1627435601361-ec25f5b1d0e5', '1523920290228-4f321a939b4c'] },
  ceramics: { words: ['gốm', 'sứ', 'men lam', 'bát tràng', 'ceramic', 'ceramics', 'pottery', 'ấm chén', 'bình hoa'], photos: ['1493106641515-6b5631de4bb9', '1610701596007-11502861dcfa', '1578749556568-bc2c40e68b61', '1565193566173-7a0ee3dbe261'] },
  fashion: { words: ['thời trang', 'quần áo', 'áo', 'váy', 'đầm', 'quần', 'fashion', 'clothing', 'local brand', 'outfit'], photos: ['1490481651871-ab68de25d43d', '1445205170230-053b83016050', '1558769132-cb1aea458c5e', '1441984904996-e0b6ba687e04', '1523381210434-271e8be1f52b'] },
  bakery: { words: ['bánh', 'tiệm bánh', 'bánh mì', 'bánh ngọt', 'bakery', 'cake', 'bread', 'croissant'], photos: ['1517433670267-08bbd4be890f', '1509440159596-0249088772ff', '1555507036-ab1f4038808a', '1486427944299-d1955d23e34d'] },
  produce: { words: ['trái cây', 'hoa quả', 'rau', 'rau củ', 'nông sản', 'organic', 'hữu cơ', 'nông trại', 'farm', 'fruit'], photos: ['1610832958506-aa56368176cf', '1464226184884-fa280b87c399', '1488459716781-31db52582fe9', '1619566636858-adf3ef46400b', '1542838132-92c53300491e'] },
  flowers: { words: ['hoa', 'hoa khô', 'hoa tươi', 'flower', 'flowers', 'florist', 'cẩm tú cầu', 'tulip', 'bó hoa'], photos: ['1487070183336-b863922373d4', '1561181286-d3fee7d55364', '1490750967868-88aa4486c946'] },
  beauty: { words: ['xà phòng', 'mỹ phẩm', 'skincare', 'dưỡng da', 'serum', 'tinh dầu', 'soap', 'cosmetics', 'làm đẹp', 'spa', 'son môi', 'chăm sóc da'], photos: ['1608571423902-eed4a5ad8108', '1600857544200-b2f666a9a2ec', '1570172619644-dfd03ed5d881'] },
  home: { words: ['nội thất', 'đồ gỗ', 'gỗ', 'gỗ sồi', 'sofa', 'kệ', 'bàn', 'ghế', 'decor', 'furniture', 'căn hộ'], photos: ['1555041469-a586c61ea9bc', '1586023492125-27b2c045efd7', '1493663284031-b7e3aefcae8e', '1524758631624-e2822e304c36'] },
  jewelry: { words: ['trang sức', 'nhẫn', 'vòng tay', 'dây chuyền', 'bông tai', 'khuyên tai', 'lắc tay', 'ngọc trai', 'jewelry', 'jewellery'], photos: ['1515562141207-7a88fb7ce338', '1535632066927-ab7c9ab60908', '1611591437281-460bfbe1220a', '1605100804763-247f67b3557e', '1599643478518-a784e5dc4c8f'] },
  books: { words: ['sách', 'nhà sách', 'truyện', 'tiểu thuyết', 'văn phòng phẩm', 'sổ tay', 'bút', 'book', 'books', 'bookstore'], photos: ['1507842217343-583bb7270b66', '1481627834876-b7833e8f5570', '1495446815901-a7297e633e8d', '1456513080510-7bf3a84b82f8'] },
  pets: { words: ['thú cưng', 'chó', 'mèo', 'cún', 'pet', 'pets', 'pet shop', 'thức ăn cho chó', 'thức ăn cho mèo'], photos: ['1548199973-03cce0bbc87b', '1514888286974-6c03e2ca1dba', '1587300003388-59208cc962cb', '1543466835-00a7907e9de1'] },
  plants: { words: ['cây cảnh', 'cây xanh', 'sen đá', 'xương rồng', 'chậu cây', 'cây trong nhà', 'bonsai', 'plant', 'plants', 'làm vườn'], photos: ['1485955900006-10f4d324d411', '1459411552884-841db9b3cc2a', '1416879595882-3373a0480b5b', '1463936575829-25148e1db1b8', '1501004318641-b39e6451bec6'] },
  sport: { words: ['thể thao', 'gym', 'yoga', 'fitness', 'tập luyện', 'chạy bộ', 'dụng cụ tập', 'thảm tập', 'đồ tập', 'sport', 'sports'], photos: ['1534438327276-14e5300c3a48', '1571019613454-1cb2f99b2d8b', '1518611012118-696072aa579a'] },
  tech: { words: ['điện thoại', 'phụ kiện', 'tai nghe', 'laptop', 'máy tính', 'sạc', 'ốp lưng', 'loa', 'đồng hồ thông minh', 'công nghệ', 'điện tử', 'tech', 'gadget'], photos: ['1498049794561-7780e7231661', '1505740420928-5e560c06d30e', '1519389950473-47ba0277781c'] },
  toys: { words: ['đồ chơi', 'trẻ em', 'em bé', 'mẹ và bé', 'xếp hình', 'gấu bông', 'toy', 'toys', 'kids'], photos: ['1596461404969-9ae70f2830c1', '1566576912321-d58ddd7a6088', '1587654780291-39c9404d746b', '1558060370-d644479cb6f7'] },
  candles: { words: ['nến', 'nến thơm', 'sáp thơm', 'candle', 'candles'], photos: ['1602874801007-bd458bb1b8b6', '1602523961358-f9f03dd557db', '1603006905003-be475563bc59'] },
  food: { words: ['đồ ăn', 'món ăn', 'ăn vặt', 'đặc sản', 'nhà hàng', 'quán ăn', 'cơm', 'healthy', 'salad', 'pizza', 'eat clean', 'food'], photos: ['1504674900247-0877df9cc836', '1546069901-ba9599a7e63c', '1512621776951-a57141f2eefd', '1540189549336-e6e99c3679fe', '1565299624946-b28f40a0ae38'] },
  shoes: { words: ['giày', 'dép', 'sneaker', 'sneakers', 'giày cao gót', 'shoes', 'giày dép', 'túi xách', 'túi', 'balo', 'ví da', 'bag', 'bags'], photos: ['1560769629-975ec94e6a86', '1449505278894-297fdb3edbc1', '1566150905458-1bf1fc113f0d', '1520639888713-7851133b1ed0', '1533867617858-e7b97e060509'] },
  handmade: { words: ['handmade', 'thủ công', 'len', 'đan len', 'móc len', 'thêu', 'may vá', 'diy', 'đồ thủ công'], photos: ['1584992236310-6edddc08acff', '1452860606245-08befc0ff44b', '1606722590583-6951b5ea92ad'] },
  drinks: { words: ['đồ uống', 'nước ép', 'sinh tố', 'cocktail', 'rượu', 'rượu vang', 'bia', 'bar', 'nước giải khát', 'soda', 'drink', 'drinks'], photos: ['1497534446932-c925b458314e', '1600271886742-f049cd451bba', '1513558161293-cdaf765ed2fd', '1544145945-f90425340c7e', '1510812431401-41d2bd2722f3'] },
  travel: { words: ['du lịch', 'tour', 'homestay', 'khách sạn', 'resort', 'đặt phòng', 'phượt', 'vé máy bay', 'travel'], photos: ['1528127269322-539801943592', '1557750255-c76072a7aad1', '1559592413-7cec4d0cae2b', '1555921015-5532091f6026', '1507525428034-b723cf961d3e', '1583417319070-4a69db38a482'] },
  art: { words: ['tranh', 'tranh vẽ', 'tranh sơn dầu', 'nghệ thuật', 'họa cụ', 'màu vẽ', 'in tranh', 'art', 'gallery'], photos: ['1513364776144-60967b0f800f', '1541961017774-22349e4a1262', '1460661419201-fd4cecdf8a8b', '1579783902614-a3fb3927b6a5', '1578301978693-85fa9c0320b9'] },
  vehicles: { words: ['xe máy', 'mô tô', 'moto', 'motor', 'mũ bảo hiểm', 'nón bảo hiểm', 'phụ tùng', 'phụ kiện xe máy', 'ô tô', 'xe hơi', 'phụ kiện ô tô', 'sửa xe', 'garage', 'biker', 'helmet'], photos: ['1558980664-3a031cf67ea8', '1558980394-0a06c4631733', '1558981806-ec527fa84c39', '1625047509248-ec889cbff17f', '1489824904134-891ab64532f1'] },
  bicycles: { words: ['xe đạp', 'xe đạp thể thao', 'xe đạp địa hình', 'bicycle', 'bike', 'cycling'], photos: ['1507035895480-2b3156c31fc8', '1511994298241-608e28f14fde', '1532298229144-0ec0c57515c7'] },
  hardware: { words: ['dụng cụ', 'đồ nghề', 'điện nước', 'thiết bị điện', 'đồ điện', 'dây điện', 'ổ cắm', 'công tắc', 'ống nước', 'vòi nước', 'thiết bị vệ sinh', 'máy khoan', 'khoan', 'cờ lê', 'tua vít', 'búa', 'kim khí', 'ngũ kim', 'vật tư', 'vật liệu xây dựng', 'hardware', 'tools'], photos: ['1426927308491-6380b6a9936f', '1621905251918-48416bd8575a', '1585704032915-c3400ca199e7', '1544724569-5f546fd6f2b5', '1607472586893-edb57bdc0e39', '1586864387789-628af9feed72'] },
  gifts: { words: [], photos: ['1607082348824-0a96f2a4b9da', '1512909006721-3d6018887383', '1607344645866-009c320b63e0', '1441986300917-64674bd600d8'] },
};

export function shopKind(text: string): string {
  // whole words: "trà" must not match "Bát Tràng" (JS \b is ASCII-only, so split on anything that is not a letter)
  const words = ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
  let best = 'gifts';
  let hits = 0;
  for (const [kind, { words: list }] of Object.entries(IMAGE_LIBRARY)) {
    const n = list.reduce((sum, w) => sum + (words.split(` ${w} `).length - 1), 0);
    if (n > hits) [best, hits] = [kind, n];
  }
  return best;
}

export const libraryPhotos = (kind: string) => (IMAGE_LIBRARY[kind] ?? IMAGE_LIBRARY.gifts).photos.map(photo);

// heading font per palette (the editor's Google fonts, all with Vietnamese letters); a page that set one keeps it
const HEADING_FONT: Record<string, string> = {
  default: 'Be Vietnam Pro', floral: 'Playfair Display', warm: 'Lora', luxury: 'Playfair Display',
  cool: 'Lexend', youthful: 'Quicksand', bold: 'Montserrat',
};
// blocks that sit on the page background and can take a tinted one; Hero/Banner have their own look
const PLAIN = new Set(['RichText', 'ImageWithText', 'ProductGrid', 'CollectionList', 'FAQ', 'Testimonials', 'Features', 'Countdown', 'Map', 'Video']);

// a stat is a number with at most a short unit ("98 %", "5 năm", "10+"); the 3B model sometimes writes a phrase there
// ("7 điều chỉnh"), which reads as nonsense: drop that item, and the block when fewer than 2 are left
const realStat = (item: unknown) => {
  const it = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
  const unit = String(it.suffix ?? '').trim();
  return /^\d[\d.,]*$/.test(String(it.value ?? '').trim()) && unit.length <= 6 && !/\s/.test(unit);
};

export function polish(page: Page) {
  for (const s of page.content) if (s.type === 'Stats' && Array.isArray(s.props.items)) s.props.items = s.props.items.filter(realStat);
  page.content = page.content.filter((s) => s.type !== 'Stats' || (Array.isArray(s.props.items) && s.props.items.length >= 2));
  const root = (page.root ??= {}).props ?? (page.root.props = {});
  const palette = typeof root.palette === 'string' ? root.palette : 'default';
  // A design style (other than modern) brings its own heading font.
  if (!root.headingFont && (!root.designStyle || root.designStyle === 'modern')) root.headingFont = HEADING_FONT[palette] ?? HEADING_FONT.default;
  let side = 0;
  let tint = false;
  for (const s of page.content) {
    const p = s.props;
    const style = (p.style && typeof p.style === 'object' ? p.style : {}) as Record<string, unknown>;
    if (s.type === 'Hero' && p.imageUrl) p.height = 'large';
    // story blocks take turns: image left, then right
    if (s.type === 'ImageWithText') p.imagePosition = side++ % 2 ? 'right' : 'left';
    if (Array.isArray(p.items) && ['Features', 'Testimonials'].includes(s.type) && p.items.length >= 2) p.columns = Math.min(p.items.length, s.type === 'Features' ? 4 : 3);
    // every other plain block on a tinted background, numbers on a dark band, so sections read apart
    if (s.type === 'Stats') style.background ??= 'dark';
    else if (PLAIN.has(s.type)) {
      if (tint) style.background ??= 'surface';
      tint = !tint;
    } else tint = false;
    if (Object.keys(style).length) p.style = style;
  }
  const hero = page.content.find((s) => s.type === 'Hero' && typeof s.props.imageUrl === 'string' && s.props.imageUrl);
  if (!root.ogImage && hero) root.ogImage = hero.props.imageUrl;
}
