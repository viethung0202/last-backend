import { BadRequestException } from '@nestjs/common';
import { APP_BLOCK_TYPE, parseApp, parseBlocks } from './app-blocks';

describe('app blocks', () => {
  const block = { handle: 'countdown', name: 'Countdown', url: 'https://apps.example.com/c', fields: [{ key: 'theme', label: 'Style', type: 'select', options: ['dark', 'light'], default: 'dark' }] };

  it('accepts a valid app', () => {
    expect(parseApp({ handle: 'timer', name: 'Timer', developer: 'Acme', blocks: [block] }).blocks).toEqual([{ ...block, height: 200 }]);
  });

  it('rejects unsafe or malformed blocks', () => {
    const bad = [
      [],
      [{ ...block, url: 'javascript:alert(1)' }],
      [{ ...block, url: 'http://apps.example.com/c' }], // mixed content on an https storefront
      [{ ...block, url: 'http://localhost.evil.com/c' }],
      [{ ...block, handle: 'Bad Handle' }],
      [block, block], // duplicate handle
      [{ ...block, height: 5 }],
      [{ ...block, fields: [{ key: 'id', label: 'x' }] }], // reserved key
      [{ ...block, fields: [{ key: 'a', label: 'x', type: 'select' }] }], // select without options
      [{ ...block, fields: [{ key: 'a', label: 'x', type: 'html' }] }],
    ];
    for (const blocks of bad) expect(() => parseBlocks(blocks)).toThrow(BadRequestException);
    expect(parseBlocks([{ ...block, url: 'http://localhost:3999/demo-apps/countdown.html' }])[0].url).toContain('localhost');
  });

  it('names page block types App__<app>__<block>', () => {
    expect(APP_BLOCK_TYPE.test('App__countdown__countdown')).toBe(true);
    expect(APP_BLOCK_TYPE.test('App__x__y__z')).toBe(false);
    expect(APP_BLOCK_TYPE.test('Hero')).toBe(false);
  });
});
