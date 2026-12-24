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
  coffee: { words: ['cà phê', 'cafe', 'coffee', 'arabica', 'robusta', 'espresso', 'cold brew', 'rang xay'], photos: ['1495474472287-4d71bcdd2085', '1501339847302-ac426a4a7cbb', '1442512595331-e89e73853f31', '1511920170033-f8396924c348', '1447933601403-0c6688de566e', '1461023058943-07fcbe16d735', '1545665225-b23b99e4d45e', '1497935586351-b67a49e012bf', '1453614512568-c4024d13c247', '1485808191679-5f86510681a2', '1494314671902-399b18174975', '1497515114629-f71d768fd07c', '1497636577773-f1231844b336', '1498804103079-a6351b050096', '1504630083234-14187a9df0f5', '1507133750040-4a8f57021571', '1509042239860-f550ce710b93', '1512568400610-62da28bc8a13', '1514432324607-a09d9b4aefdd', '1521017432531-fbd92d768814', '1525088553748-01d6e210e00b', '1541167760496-1628856ab772', '1554118811-1e0d58224f24', '1572442388796-11668a67e53d', '1587734195503-904fca47e0e9'] },
  tea: { words: ['trà', 'tea', 'matcha', 'ô long', 'oolong', 'trà sen'], photos: ['1564890369478-c89ca6d9cde9', '1563822249548-9a72b6353cd1', '1567922045116-2a00fae2ed03', '1523920290228-4f321a939b4c', '1531969179221-3946e6b5a5e7', '1558160074-4d7d8bdf4256', '1563911892437-1feda0179e1b', '1582793988951-9aed5509eb97', '1515823064-d6e0c04616a7', '1597318181409-cf64d0b5d8a2', '1594631252845-29fc4cc8cde9', '1499638673689-79a0b5115d87', '1556679343-c7306c1976bc'] },
  ceramics: { words: ['gốm', 'sứ', 'men lam', 'bát tràng', 'ceramic', 'ceramics', 'pottery', 'ấm chén', 'bình hoa'], photos: ['1493106641515-6b5631de4bb9', '1610701596007-11502861dcfa', '1578749556568-bc2c40e68b61', '1565193566173-7a0ee3dbe261', '1605883705077-8d3d3cebe78c'] },
  fashion: { words: ['thời trang', 'quần áo', 'áo', 'váy', 'đầm', 'quần', 'fashion', 'clothing', 'local brand', 'outfit'], photos: ['1490481651871-ab68de25d43d', '1445205170230-053b83016050', '1558769132-cb1aea458c5e', '1441984904996-e0b6ba687e04', '1523381210434-271e8be1f52b', '1483985988355-763728e1935b', '1485968579580-b6d095142e6e', '1515886657613-9f3515b0c78f', '1539109136881-3be0616acf4b'] },
  bakery: { words: ['bánh', 'tiệm bánh', 'bánh mì', 'bánh ngọt', 'bakery', 'cake', 'bread', 'croissant'], photos: ['1517433670267-08bbd4be890f', '1509440159596-0249088772ff', '1555507036-ab1f4038808a', '1486427944299-d1955d23e34d', '1517686469429-8bdb88b9f907', '1549931319-a545dcf3bc73', '1568254183919-78a4f43a2877', '1578985545062-69928b1d9587', '1608198093002-ad4e005484ec', '1612203985729-70726954388c'] },
  produce: { words: ['trái cây', 'hoa quả', 'rau', 'rau củ', 'nông sản', 'organic', 'hữu cơ', 'nông trại', 'farm', 'fruit'], photos: ['1610832958506-aa56368176cf', '1464226184884-fa280b87c399', '1488459716781-31db52582fe9', '1619566636858-adf3ef46400b', '1542838132-92c53300491e'] },
  flowers: { words: ['hoa', 'hoa khô', 'hoa tươi', 'flower', 'flowers', 'florist', 'cẩm tú cầu', 'tulip', 'bó hoa'], photos: ['1487070183336-b863922373d4', '1561181286-d3fee7d55364', '1490750967868-88aa4486c946', '1455659817273-f96807779a8a', '1457089328109-e5d9bd499191', '1469259943454-aa100abba749', '1487530811176-3780de880c2d', '1494972308805-463bc619d34e', '1525310072745-f49212b5ac6d', '1526047932273-341f2a7631f9', '1563241527-3004b7be0ffd'] },
  beauty: { words: ['xà phòng', 'mỹ phẩm', 'skincare', 'dưỡng da', 'serum', 'tinh dầu', 'soap', 'cosmetics', 'làm đẹp', 'spa', 'son môi', 'chăm sóc da'], photos: ['1608571423902-eed4a5ad8108', '1600857544200-b2f666a9a2ec', '1570172619644-dfd03ed5d881', '1544161515-4ab6ce6db874', '1596462502278-27bfdc403348', '1600428877878-1a0fd85beda8', '1515377905703-c4788e51af15', '1516975080664-ed2fc6a32937'] },
  home: { words: ['nội thất', 'đồ gỗ', 'gỗ', 'gỗ sồi', 'sofa', 'kệ', 'bàn', 'ghế', 'decor', 'furniture', 'căn hộ'], photos: ['1555041469-a586c61ea9bc', '1586023492125-27b2c045efd7', '1493663284031-b7e3aefcae8e', '1524758631624-e2822e304c36', '1611486212557-88be5ff6f941', '1543248939-ff40856f65d4'] },
  jewelry: { words: ['trang sức', 'nhẫn', 'vòng tay', 'dây chuyền', 'bông tai', 'khuyên tai', 'lắc tay', 'ngọc trai', 'jewelry', 'jewellery'], photos: ['1515562141207-7a88fb7ce338', '1535632066927-ab7c9ab60908', '1611591437281-460bfbe1220a', '1605100804763-247f67b3557e', '1599643478518-a784e5dc4c8f', '1573408301185-9146fe634ad0', '1588444837495-c6cfeb53f32d', '1602173574767-37ac01994b2a', '1617038220319-276d3cfab638'] },
  books: { words: ['sách', 'nhà sách', 'truyện', 'tiểu thuyết', 'văn phòng phẩm', 'sổ tay', 'bút', 'book', 'books', 'bookstore'], photos: ['1507842217343-583bb7270b66', '1481627834876-b7833e8f5570', '1495446815901-a7297e633e8d', '1456513080510-7bf3a84b82f8', '1474932430478-367dbb6832c1', '1497633762265-9d179a990aa6', '1524995997946-a1c2e315a42f', '1526243741027-444d633d7365', '1532012197267-da84d127e765'] },
  pets: { words: ['thú cưng', 'chó', 'mèo', 'cún', 'pet', 'pets', 'pet shop', 'thức ăn cho chó', 'thức ăn cho mèo'], photos: ['1548199973-03cce0bbc87b', '1514888286974-6c03e2ca1dba', '1587300003388-59208cc962cb', '1543466835-00a7907e9de1', '1450778869180-41d0601e046e', '1517849845537-4d257902454a', '1533738363-b7f9aef128ce', '1537151625747-768eb6cf92b2', '1574158622682-e40e69881006', '1592194996308-7b43878e84a6'] },
  plants: { words: ['cây cảnh', 'cây xanh', 'sen đá', 'xương rồng', 'chậu cây', 'cây trong nhà', 'bonsai', 'plant', 'plants', 'làm vườn'], photos: ['1485955900006-10f4d324d411', '1459411552884-841db9b3cc2a', '1416879595882-3373a0480b5b', '1463936575829-25148e1db1b8', '1501004318641-b39e6451bec6', '1509423350716-97f9360b4e09', '1520412099551-62b6bafeb5bb', '1545241047-6083a3684587'] },
  sport: { words: ['thể thao', 'gym', 'yoga', 'fitness', 'tập luyện', 'chạy bộ', 'dụng cụ tập', 'thảm tập', 'đồ tập', 'sport', 'sports'], photos: ['1534438327276-14e5300c3a48', '1571019613454-1cb2f99b2d8b', '1518611012118-696072aa579a', '1506126613408-eca07ce68773', '1517836357463-d25dfeac3438', '1517838277536-f5f99be501cd', '1540497077202-7c8a3999166f', '1544367567-0f2fcb009e0b', '1552674605-db6ffd4facb5', '1576678927484-cc907957088c', '1599058917212-d750089bc07e'] },
  tech: { words: ['điện thoại', 'phụ kiện', 'tai nghe', 'laptop', 'máy tính', 'sạc', 'ốp lưng', 'loa', 'đồng hồ thông minh', 'công nghệ', 'điện tử', 'tech', 'gadget'], photos: ['1498049794561-7780e7231661', '1505740420928-5e560c06d30e', '1519389950473-47ba0277781c', '1511707171634-5f897ff02aa9', '1525547719571-a2d4ac8945e2', '1546868871-7041f2a55e12', '1572569511254-d8f925fe2cbb', '1583394838336-acd977736f90', '1590658268037-6bf12165a8df'] },
  toys: { words: ['đồ chơi', 'trẻ em', 'em bé', 'mẹ và bé', 'xếp hình', 'gấu bông', 'toy', 'toys', 'kids'], photos: ['1596461404969-9ae70f2830c1', '1566576912321-d58ddd7a6088', '1587654780291-39c9404d746b', '1558060370-d644479cb6f7', '1515488042361-ee00e0ddd4e4', '1545558014-8692077e9b5c', '1558877385-81a1c7e67d72', '1596464716127-f2a82984de30'] },
  candles: { words: ['nến', 'nến thơm', 'sáp thơm', 'candle', 'candles'], photos: ['1602874801007-bd458bb1b8b6', '1602523961358-f9f03dd557db', '1603006905003-be475563bc59', '1572726729207-a78d6feb18d7', '1601479604588-68d9e6d386b5', '1605651202774-7d573fd3f12d'] },
  food: { words: ['đồ ăn', 'món ăn', 'ăn vặt', 'đặc sản', 'nhà hàng', 'quán ăn', 'cơm', 'healthy', 'salad', 'pizza', 'eat clean', 'food'], photos: ['1504674900247-0877df9cc836', '1546069901-ba9599a7e63c', '1512621776951-a57141f2eefd', '1540189549336-e6e99c3679fe', '1565299624946-b28f40a0ae38', '1414235077428-338989a2e8c0', '1476224203421-9ac39bcb3327', '1493770348161-369560ae357d', '1555939594-58d7cb561ad1', '1567620905732-2d1ec7ab7445'] },
  shoes: { words: ['giày', 'dép', 'sneaker', 'sneakers', 'giày cao gót', 'shoes', 'giày dép', 'túi xách', 'túi', 'balo', 'ví da', 'bag', 'bags'], photos: ['1560769629-975ec94e6a86', '1449505278894-297fdb3edbc1', '1566150905458-1bf1fc113f0d', '1520639888713-7851133b1ed0', '1533867617858-e7b97e060509'] },
  handmade: { words: ['handmade', 'thủ công', 'len', 'đan len', 'móc len', 'thêu', 'may vá', 'diy', 'đồ thủ công'], photos: ['1584992236310-6edddc08acff', '1452860606245-08befc0ff44b', '1606722590583-6951b5ea92ad'] },
  drinks: { words: ['đồ uống', 'nước ép', 'sinh tố', 'cocktail', 'rượu', 'rượu vang', 'bia', 'bar', 'nước giải khát', 'soda', 'drink', 'drinks'], photos: ['1497534446932-c925b458314e', '1600271886742-f049cd451bba', '1513558161293-cdaf765ed2fd', '1544145945-f90425340c7e', '1510812431401-41d2bd2722f3'] },
  travel: { words: ['du lịch', 'tour', 'homestay', 'khách sạn', 'resort', 'đặt phòng', 'phượt', 'vé máy bay', 'travel'], photos: ['1528127269322-539801943592', '1557750255-c76072a7aad1', '1559592413-7cec4d0cae2b', '1555921015-5532091f6026', '1507525428034-b723cf961d3e', '1583417319070-4a69db38a482'] },
  art: { words: ['tranh', 'tranh vẽ', 'tranh sơn dầu', 'nghệ thuật', 'họa cụ', 'màu vẽ', 'in tranh', 'art', 'gallery'], photos: ['1513364776144-60967b0f800f', '1541961017774-22349e4a1262', '1460661419201-fd4cecdf8a8b', '1579783902614-a3fb3927b6a5', '1578301978693-85fa9c0320b9', '1513519245088-0e12902e5a38'] },
  vehicles: { words: ['xe máy', 'mô tô', 'moto', 'motor', 'mũ bảo hiểm', 'nón bảo hiểm', 'phụ tùng', 'phụ kiện xe máy', 'ô tô', 'xe hơi', 'phụ kiện ô tô', 'sửa xe', 'garage', 'biker', 'helmet'], photos: ['1558980664-3a031cf67ea8', '1558980394-0a06c4631733', '1558981806-ec527fa84c39', '1625047509248-ec889cbff17f', '1489824904134-891ab64532f1', '1502744688674-c619d1586c9e'] },
  bicycles: { words: ['xe đạp', 'xe đạp thể thao', 'xe đạp địa hình', 'bicycle', 'bike', 'cycling'], photos: ['1507035895480-2b3156c31fc8', '1511994298241-608e28f14fde', '1532298229144-0ec0c57515c7', '1485965120184-e220f721d03e', '1541625602330-2277a4c46182', '1571068316344-75bc76f77890'] },
  hardware: { words: ['dụng cụ', 'đồ nghề', 'điện nước', 'thiết bị điện', 'đồ điện', 'dây điện', 'ổ cắm', 'công tắc', 'ống nước', 'vòi nước', 'thiết bị vệ sinh', 'máy khoan', 'khoan', 'cờ lê', 'tua vít', 'búa', 'kim khí', 'ngũ kim', 'vật tư', 'vật liệu xây dựng', 'hardware', 'tools'], photos: ['1426927308491-6380b6a9936f', '1621905251918-48416bd8575a', '1585704032915-c3400ca199e7', '1544724569-5f546fd6f2b5', '1607472586893-edb57bdc0e39', '1586864387789-628af9feed72', '1581783898377-1c85bf937427'] },
  gifts: { words: [], photos: ['1607082348824-0a96f2a4b9da', '1512909006721-3d6018887383', '1607344645866-009c320b63e0', '1441986300917-64674bd600d8', '1481391319762-47dff72954d9', '1512389142860-9c449e58a543', '1513885535751-8b9238bd345a', '1543589077-47d81606c1bf', '1549465220-1a8b9238cd48'] },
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

// A reference page needs different compositions for each role: a texture behind the page, a wide Hero,
// a storytelling image and a varied gallery. Product covers can be branded packshots, so use the vetted library.
export function referencePhotos(kind: string, seed = '') {
  const photos = libraryPhotos(kind);
  // background and hero are hand-picked per kind (a calm texture, a wide shot); the rest rotate by brief, so two
  // shops of one kind get different story/gallery photos while one brief always gets the same page
  const [bg, hero] = kind === 'coffee' ? [4, 0] : [1, 0];
  const rest = photos.filter((_, i) => i !== bg && i !== hero);
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const at = (i: number) => rest.length ? rest[(h + i) % rest.length] : photos[0] ?? '';
  return { background: photos[bg] ?? photos[0] ?? '', hero: photos[hero] ?? '', story: at(0), gallery: [1, 2, 3, 4].map(at) };
}

export type PageDesignPlan = {
  palette?: string;
  designStyle?: string;
  background?: 'photo' | 'solid';
  effects?: 'on' | 'off';
  storyLayout?: 'row' | 'keep';
  galleryTitle?: string;
  galleryCaptions?: string[];
  ctaTitle?: string;
  ctaLabel?: string;
};

// the "Style" cards in Pages: a whole look (colours + fonts from PAGE_LOOKS, shapes from the designStyle CSS);
// a picked one overrides Gemini's plan, so the page always matches the card the user clicked
export const AI_LOOKS: Record<string, { palette: string; designStyle: string }> = {
  rustic: { palette: 'warm', designStyle: 'rustic' },
  luxury: { palette: 'luxury', designStyle: 'elegant' },
  soft: { palette: 'floral', designStyle: 'organic' },
  minimal: { palette: 'cool', designStyle: 'minimal' },
  playful: { palette: 'youthful', designStyle: 'playful' },
  bold: { palette: 'bold', designStyle: 'bold' },
  editorial: { palette: 'default', designStyle: 'editorial' },
};

const PAGE_LOOKS: Record<string, { bg: string; brand: string; text: string; heading: string; font: string }> = {
  warm: { bg: '#faf5ec', brand: '#8c3b2e', text: '#2e241b', heading: 'Playfair Display', font: 'serif' },
  luxury: { bg: '#14110d', brand: '#c9a24a', text: '#f3ead8', heading: 'Playfair Display', font: 'serif' },
  floral: { bg: '#fff5f5', brand: '#9f546c', text: '#33252b', heading: 'Playfair Display', font: 'serif' },
  cool: { bg: '#f2f7fa', brand: '#21617c', text: '#1c2b33', heading: 'Lexend', font: 'sans' },
  youthful: { bg: '#fff8ed', brand: '#d85e41', text: '#31241f', heading: 'Quicksand', font: 'display' },
  bold: { bg: '#171717', brand: '#ef5b48', text: '#f8f4ef', heading: 'Montserrat', font: 'display' },
  default: { bg: '#ffffff', brand: '#333333', text: '#222222', heading: 'Be Vietnam Pro', font: 'sans' },
};

// Turns the model's copy into editable Puck blocks. The plan decides the visual direction; URLs and links come
// from the backend's known store assets, so the model never has to invent a product, photo or section prop.
const SECTION_LOOK: Record<string, Record<string, string>> = {
  Stats: { animation: 'flip-up', background: 'surface' },
  ProductGrid: { spaceTop: 'large', animation: 'fade' },
  Features: { animation: 'swing' },
  Testimonials: { animation: 'depth' },
  FAQ: { width: 'narrow', animation: 'fade' },
  CollectionList: { animation: 'fade' },
};

// same rule as the AI service (postprocess.is_english): English words and few marked words, so the "Shop Mộc Coffee."
// prefix or a Vietnamese place name does not turn an English brief Vietnamese
export function isEnglish(brief: string) {
  const words = brief.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const marked = words.filter((w) => /[ăâđêôơưàáạảãèéẹẻẽìíịỉĩòóọỏõùúụủũỳýỵỷỹ]/.test(w)).length;
  const hits = new Set(words.filter((w) => /^(the|and|for|with|our|we|to|of|is|in|from|every|your|you|this|that|are|at|by|shop|store|sale|off|free|over|home|page|please|need|want|should|a|make|look|also|very|called|brand|small|product|products|homepage|section|three)$/.test(w))).size;
  return (hits >= 3 && marked < words.length * 0.2) || (hits >= 2 && marked === 0);
}

export function designFullPage(page: Page, brief: string, shop: string, plan: PageDesignPlan, images: Record<string, string> = {}) {
  const kind = shopKind(`${shop} ${brief}`);
  const en = isEnglish(brief); // fallback texts in the brief's language
  const media = referencePhotos(kind, brief);
  const palette = plan.palette && PAGE_LOOKS[plan.palette] ? plan.palette : kind === 'coffee' || kind === 'tea' ? 'warm' : String(page.root?.props?.palette ?? 'default');
  const look = PAGE_LOOKS[palette] ?? PAGE_LOOKS.default;
  const root = (page.root ??= {}).props ?? (page.root.props = {});
  Object.assign(root, {
    palette, font: look.font, designStyle: plan.designStyle || root.designStyle || 'modern',
    bgColor: look.bg, brandColor: look.brand, textColor: look.text,
    headingFont: look.heading, bodyFont: 'Be Vietnam Pro', radius: 'medium', buttonShape: 'pill',
    bgImage: plan.background === 'solid' ? '' : images.background || media.background,
    bgOverlay: kind === 'coffee' ? 'strong' : 'medium', effects: plan.effects ?? 'on',
  });
  const firstHero = page.content.find((s) => s.type === 'Hero');
  if (firstHero) {
    firstHero.props.imageUrl = images.hero || media.hero;
    firstHero.props.height = 'large';
    firstHero.props.style = { ...(firstHero.props.style as object ?? {}), animation: 'fade' };
    root.ogImage = firstHero.props.imageUrl;
    root.seoTitle = `${String(firstHero.props.title || shop).slice(0, 55)} | ${shop}`.slice(0, 90);
    root.seoDescription = String(firstHero.props.subtitle || firstHero.props.text || brief).replace(/<[^>]*>/g, '').slice(0, 160);
  }
  const storyIndex = page.content.findIndex((s) => s.type === 'ImageWithText');
  if (plan.storyLayout !== 'keep' && storyIndex >= 0) {
    const old = page.content[storyIndex];
    const p = old.props;
    const button = p.buttonLabel && p.buttonLink ? [{ type: 'Button', props: { id: 'ai-story-button', buttonLabel: p.buttonLabel, buttonLink: p.buttonLink, variant: 'outline', align: 'left' } }] : [];
    page.content[storyIndex] = { type: 'Row', props: {
      id: 'ai-story-row', columns: 2, ratio: 'wide-last', valign: 'center', mobileColumns: 1, mobileOrder: 'reverse',
      c1: [
        { type: 'Heading', props: { id: 'ai-story-heading', text: p.title || p.heading || shop, size: 'large', align: 'left' } },
        { type: 'Divider', props: { id: 'ai-story-divider', look: 'solid', width: 'short' } },
        { type: 'RichText', props: { id: 'ai-story-copy', heading: '', text: p.text || p.subtitle || '', align: 'left' } },
        ...button,
      ],
      c2: [{ type: 'Image', props: { id: 'ai-story-image', imageUrl: images.story || media.story, alt: String(p.title || shop), caption: '', link: '', ratio: 'landscape', width: 'full', effect: plan.effects === 'off' ? 'none' : 'float' } }],
      c3: [], c4: [], style: { spaceTop: 'large', animation: 'slide-up' },
    } };
  }
  let remainingStory = 0;
  for (const section of page.content) if (section.type === 'ImageWithText') {
    section.props.imageUrl = plan.storyLayout === 'keep' && remainingStory === 0 && images.story ? images.story : media.gallery[remainingStory % media.gallery.length];
    remainingStory++;
  }
  let galleryTitle = typeof plan.galleryTitle === 'string' ? plan.galleryTitle.trim().slice(0, 100) : '';
  // the plan sometimes reuses the product grid's title ("Bộ sưu tập mùa hè 2027" twice in a row)
  if (galleryTitle && page.content.some((s) => String(s.props.title ?? '').trim().toLowerCase() === galleryTitle.toLowerCase())) galleryTitle = en ? `Moments at ${shop}` : `Khoảnh khắc ở ${shop}`;
  if (galleryTitle && !page.content.some((s) => s.type === 'Gallery')) {
    const gallery = { type: 'Gallery', props: {
      id: 'ai-gallery', title: galleryTitle, columns: 4, style: { background: 'surface', animation: 'fade' },
      images: media.gallery.slice(0, 4).map((imageUrl, i) => ({ imageUrl, caption: String(plan.galleryCaptions?.[i] ?? '').slice(0, 80) })),
    } };
    const after = page.content.findIndex((s) => s.type === 'ProductGrid');
    page.content.splice(after >= 0 ? after + 1 : page.content.length, 0, gallery);
  }
  const ctaTitle = typeof plan.ctaTitle === 'string' ? plan.ctaTitle.trim().slice(0, 100) : '';
  if (ctaTitle) page.content.push({ type: 'Row', props: {
    id: 'ai-final-row', columns: 1, ratio: 'equal', valign: 'center', mobileColumns: 1, mobileOrder: 'normal',
    c1: [
      { type: 'Heading', props: { id: 'ai-final-heading', text: ctaTitle, size: 'large', align: 'center' } },
      { type: 'Button', props: { id: 'ai-final-button', buttonLabel: String(plan.ctaLabel || (en ? 'Shop now' : 'Khám phá sản phẩm')).slice(0, 80), buttonLink: '#/collections/all', variant: 'solid', align: 'center' } },
    ], c2: [], c3: [], c4: [], style: { background: 'accent', spaceTop: 'large', spaceBottom: 'large', animation: 'slide-up' },
  } });
  // the hand-made Mùa sen page's look per block; with effects off only the layout parts stay
  const calm = plan.effects === 'off';
  for (const section of page.content) {
    const recipe = SECTION_LOOK[section.type];
    if (!recipe) continue;
    const style = (section.props.style && typeof section.props.style === 'object' ? section.props.style : {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(recipe)) if (!style[key] && !(calm && key === 'animation')) style[key] = value;
    section.props.style = style;
  }
  // on a photo background, tinted / dark bands cut the photo into stripes: blocks stay see-through (the overlay keeps
  // text readable) and only the closing call to action keeps its band
  if (root.bgImage) for (const section of page.content) {
    const style = section.props.style as Record<string, unknown> | undefined;
    if (style && section.props.id !== 'ai-final-row' && ['surface', 'dark', 'accent'].includes(String(style.background))) delete style.background;
  }
  return page;
}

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

// The model sometimes links to a collection the store does not have (e.g. '#/collections/ca-phe-hat'): send those to
// the all-products page instead of a 404. Nested blocks (Row columns...) are walked too.
export function fixCollectionLinks(blocks: Array<{ props: Record<string, unknown> }>, slugs: string[]) {
  for (const { props } of blocks) {
    for (const [key, value] of Object.entries(props)) {
      const slug = typeof value === 'string' ? /^#\/collections\/([^/?#]+)$/.exec(value)?.[1] : undefined;
      if (slug && slug !== 'all' && !slugs.includes(slug)) props[key] = '#/collections/all';
      else if (Array.isArray(value)) fixCollectionLinks(value.filter((v) => v && typeof v === 'object' && 'props' in v), slugs);
    }
  }
}

// A store with no products: every link into the catalogue would open an empty list, so links are cleared (the
// storefront hides a button that has no link).
// shop with no products: a button into an empty catalogue goes nowhere. Its label goes with the link (a hidden button
// left "Xem bánh hôm nay" in the fields panel) and a Button block with only that link is removed.
// "Cà phê túi lọc" over the products of "Quà tặng": a grid titled with a product type the collection does not hold.
// A title sharing no word with its collection's name becomes that name (English pages keep theirs: the names are Vietnamese).
export function matchGridTitles(blocks: Array<{ type?: string; props: Record<string, unknown> }>, collections: Array<{ slug: string; name: string }>, english: boolean) {
  if (english) return;
  const words = (t: string) => new Set(t.toLowerCase().normalize('NFC').match(/[\p{L}\d]+/gu) ?? []);
  for (const b of blocks) {
    const col = collections.find((c) => c.slug === b.props.collection);
    if (b.type !== 'ProductGrid' || !col || typeof b.props.title !== 'string') continue;
    const name = words(col.name);
    if (![...words(b.props.title)].some((w) => name.has(w))) b.props.title = col.name;
  }
}

export function dropCatalogLinks(blocks: Array<{ type?: string; props: Record<string, unknown> }>) {
  const toCatalog = (v: unknown) => typeof v === 'string' && v.startsWith('#/collections/');
  for (const { props } of blocks) {
    for (const [key, value] of Object.entries(props)) {
      if (/link$/i.test(key) && toCatalog(value)) {
        props[key] = '';
        const label = key.replace(/Link$/, 'Label');
        if (label !== key && label in props) props[label] = '';
      } else if (Array.isArray(value) && value.some((v) => v && typeof v === 'object' && 'props' in v)) {
        props[key] = value.filter((b) => !(b.type === 'Button' && toCatalog(b.props?.buttonLink)));
        dropCatalogLinks(props[key] as Array<{ type?: string; props: Record<string, unknown> }>);
      }
    }
  }
  // the closing call-to-action band is a heading + its button: without the button it asks and offers nothing
  const cta = blocks.findIndex((b) => b.props.id === 'ai-final-row');
  if (cta >= 0 && !JSON.stringify(blocks[cta].props).includes('"Button"')) blocks.splice(cta, 1);
}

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
