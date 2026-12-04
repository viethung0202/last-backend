import { BadRequestException } from '@nestjs/common';

export type AppField = { key: string; label: string; type: 'text' | 'number' | 'select'; options?: string[]; default?: string | number };
export type AppBlock = { handle: string; name: string; url: string; height: number; fields: AppField[] };
export type AppInput = { handle?: unknown; name?: unknown; developer?: unknown; description?: unknown; blocks?: unknown; published?: unknown };

export const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// page JSON type of an app block; PageService accepts it next to the built-in sections
export const APP_BLOCK_TYPE = /^App__[a-z0-9-]{1,40}__[a-z0-9-]{1,40}$/;

const bad = (message: string) => new BadRequestException(message);
function text(value: unknown, what: string, max: number, required = true) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${what} is required`);
    return '';
  }
  if (typeof value !== 'string' || value.trim().length > max) throw bad(`${what} must be text up to ${max} characters`);
  return value.trim();
}

// What a developer declares for their app. The URL is only ever loaded in a sandboxed iframe
// (no same-origin, so no access to the shop's cookies, storage or DOM); settings go in its query string.
export function parseBlocks(raw: unknown): AppBlock[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) throw bad('blocks must be a list of 1 to 10 blocks');
  const handles = new Set<string>();
  return raw.map((b: Record<string, unknown>, i) => {
    const where = `blocks[${i}]`;
    if (!b || typeof b !== 'object') throw bad(`${where} must be an object`);
    const handle = text(b.handle, `${where}.handle`, 40);
    if (!HANDLE.test(handle) || handles.has(handle)) throw bad(`${where}.handle must be a unique slug like "countdown"`);
    handles.add(handle);
    const url = text(b.url, `${where}.url`, 500);
    // https only: an http iframe on an https storefront is blocked as mixed content (http is fine for local dev apps)
    if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)[^\s"'<>]+$/i.test(url)) throw bad(`${where}.url must be an https URL (http only for localhost)`);
    const height = b.height === undefined ? 200 : Number(b.height);
    if (!Number.isInteger(height) || height < 40 || height > 2000) throw bad(`${where}.height must be 40 to 2000`);
    const fieldsRaw = b.fields ?? [];
    if (!Array.isArray(fieldsRaw) || fieldsRaw.length > 12) throw bad(`${where}.fields must be a list of up to 12 fields`);
    const keys = new Set<string>();
    const fields = fieldsRaw.map((f: Record<string, unknown>, j) => {
      const at = `${where}.fields[${j}]`;
      if (!f || typeof f !== 'object') throw bad(`${at} must be an object`);
      const key = text(f.key, `${at}.key`, 30);
      // id/shop/block are set by the platform
      if (!/^[a-z][a-zA-Z0-9]*$/.test(key) || ['id', 'shop', 'block'].includes(key) || keys.has(key)) throw bad(`${at}.key must be a unique camelCase name`);
      keys.add(key);
      const type = f.type ?? 'text';
      if (type !== 'text' && type !== 'number' && type !== 'select') throw bad(`${at}.type must be text, number or select`);
      const field: AppField = { key, label: text(f.label, `${at}.label`, 60), type };
      if (type === 'select') {
        const options = f.options;
        if (!Array.isArray(options) || options.length < 1 || options.length > 20 || options.some((o) => typeof o !== 'string' || !o || o.length > 40)) {
          throw bad(`${at}.options must be 1 to 20 short texts`);
        }
        field.options = options as string[];
      }
      if (f.default !== undefined) {
        if (typeof f.default !== 'string' && typeof f.default !== 'number') throw bad(`${at}.default must be text or a number`);
        if (String(f.default).length > 200) throw bad(`${at}.default is too long`);
        field.default = f.default;
      }
      return field;
    });
    return { handle, name: text(b.name, `${where}.name`, 60), url, height, fields };
  });
}

export function parseApp(input: AppInput, partial = false) {
  const data: { handle?: string; name?: string; developer?: string; description?: string; blocks?: AppBlock[]; published?: boolean } = {};
  if (!partial || input.handle !== undefined) {
    data.handle = text(input.handle, 'handle', 40);
    if (!HANDLE.test(data.handle)) throw bad('handle must be a slug like "countdown"');
  }
  if (!partial || input.name !== undefined) data.name = text(input.name, 'name', 60);
  if (!partial || input.developer !== undefined) data.developer = text(input.developer, 'developer', 60);
  if (input.description !== undefined) data.description = text(input.description, 'description', 500, false);
  if (!partial || input.blocks !== undefined) data.blocks = parseBlocks(input.blocks);
  if (input.published !== undefined) {
    if (typeof input.published !== 'boolean') throw bad('published must be true or false');
    data.published = input.published;
  }
  return data;
}
