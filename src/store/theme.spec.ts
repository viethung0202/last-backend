import { BadRequestException } from '@nestjs/common';
import { parseTheme } from './store.service';

describe('parseTheme', () => {
  it('keeps valid values and drops empty ones', () => {
    expect(
      parseTheme({ logoUrl: ' https://x.vn/logo.png ', announcement: '', accent: '#AABBCC', palette: 'floral', language: 'en', menu: ['ao'], footer: { phone: '0901', about: ' ', tiktok: 'https://tiktok.com/@x' } }),
    ).toEqual({ logoUrl: 'https://x.vn/logo.png', accent: '#aabbcc', palette: 'floral', language: 'en', menu: ['ao'], footer: { phone: '0901', tiktok: 'https://tiktok.com/@x' } });
  });

  it('rejects unsafe or malformed values', () => {
    for (const bad of [null, [], { logoUrl: 'javascript:alert(1)' }, { footer: { facebook: 'data:x' } }, { accent: 'red' }, { palette: 'neon' }, { language: 'fr' }, { menu: 'ao' }, { announcement: 'x'.repeat(201) }]) {
      expect(() => parseTheme(bad)).toThrow(BadRequestException);
    }
  });
});
