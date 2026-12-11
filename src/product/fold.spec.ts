import { fold } from './product.service';

test('fold strips Vietnamese accents and case', () => {
  expect(fold('Cà Phê Hạt Cầu Đất')).toBe('ca phe hat cau dat');
  expect(fold('ĐẶNG Ửng Ỹ ơ ư')).toBe('dang ung y o u');
  expect(fold('Cà phê')).toBe('ca phe'); // decomposed input (macOS)
});
