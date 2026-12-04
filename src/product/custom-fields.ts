import { BadRequestException } from '@nestjs/common';
import { MetafieldOwner, MetafieldType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// Shared by product metafields and metaobject entries: a field definition and its value rules.
export type FieldDef = { key: string; name: string; type: MetafieldType; refType?: string | null };

// "Chất liệu vải" -> "chat_lieu_vai"
export function toKey(raw: string) {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

export function parseType(raw?: string) {
  const type = (raw ?? 'TEXT').toUpperCase() as MetafieldType;
  if (!Object.values(MetafieldType).includes(type)) throw new BadRequestException('type must be TEXT, NUMBER, BOOLEAN, DATE, IMAGE or METAOBJECT');
  return type;
}

// keeps only defined keys, coerced to their type; empty values are dropped
export function parseValues(defs: FieldDef[], raw: unknown, what = 'field') {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException(`${what}s must be an object`);
  const known = new Map(defs.map((d) => [d.key, d]));
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    const def = known.get(key);
    if (!def) throw new BadRequestException(`Unknown ${what} "${key}"`);
    if (value === null || value === undefined || value === '') continue;
    if (def.type === 'NUMBER') {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new BadRequestException(`${def.name} must be a number`);
      out[key] = n;
    } else if (def.type === 'BOOLEAN') {
      if (typeof value !== 'boolean') throw new BadRequestException(`${def.name} must be true or false`);
      out[key] = value;
    } else if (def.type === 'DATE') {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
        throw new BadRequestException(`${def.name} must be a date (YYYY-MM-DD)`);
      }
      out[key] = value;
    } else if (def.type === 'METAOBJECT') {
      // an entry id; parseMetafields checks it belongs to def.refType
      if (typeof value !== 'string' || value.length > 40) throw new BadRequestException(`${def.name} must be a metaobject entry`);
      out[key] = value;
    } else {
      if (typeof value !== 'string') throw new BadRequestException(`${def.name} must be text`);
      const text = value.trim().slice(0, 2000);
      if (def.type === 'IMAGE' && text && !/^https?:\/\/\S+$/i.test(text)) throw new BadRequestException(`${def.name} must be an image URL (https://...)`);
      if (text) out[key] = text;
    }
  }
  return out;
}

// metafield values of a product / collection / customer: shape check, then referenced entries must exist
export async function parseMetafields(prisma: PrismaService, storeId: string, owner: MetafieldOwner, raw: unknown) {
  const defs = await prisma.metafieldDefinition.findMany({ where: { storeId, owner } });
  const values = parseValues(defs, raw, 'metafield');
  for (const def of defs) {
    const id = values[def.key];
    if (def.type !== 'METAOBJECT' || id === undefined) continue;
    const found = await prisma.metaobject.count({ where: { id: String(id), definition: { storeId, type: def.refType ?? '' } } });
    if (!found) throw new BadRequestException(`${def.name}: entry not found`);
  }
  return values;
}
