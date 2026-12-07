import { BadRequestException } from '@nestjs/common';
import { PageService } from './page.service';

describe('PageService.parseData (nested blocks)', () => {
  const svc = new PageService(null as never);
  const card = { type: 'Card', props: { title: 'Free shipping' } };

  it('keeps blocks nested in Columns', () => {
    const data = { root: { props: {} }, content: [{ type: 'Columns', props: { id: 'c1', items: [card, { type: 'RichText', props: {} }] } }] };
    expect(svc.parseData(data)).toEqual(data);
  });

  it('rejects bad nesting', () => {
    const bad = [
      [{ type: 'Columns', props: { items: [{ type: 'Columns', props: {} }] } }], // Columns in Columns
      [{ type: 'Columns', props: { items: [{ type: 'Hero', props: {} }] } }], // not a nested type
      [{ type: 'Columns', props: { items: 'x' } }],
      [{ type: 'Columns', props: { items: Array(120).fill(card) } }], // nested blocks count toward the limit
    ];
    for (const content of bad) expect(() => svc.parseData({ content })).toThrow(BadRequestException);
  });
});
