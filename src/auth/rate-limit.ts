import { HttpException, HttpStatus } from '@nestjs/common';

// Sliding-window counters for brute-force protection (failed logins, reset emails).
// ponytail: in-memory per process; behind several API instances each keeps its own count, move to Redis/DB if that matters.
const hits = new Map<string, number[]>();

function recent(key: string, windowMs: number) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length) hits.set(key, list);
  else hits.delete(key);
  return list;
}

export function assertNotLimited(key: string, max: number, windowMs: number) {
  if (recent(key, windowMs).length >= max) throw new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
}

export function recordHit(key: string) {
  if (hits.size > 50_000) hits.clear(); // memory bound against key flooding; worst case resets the counters
  hits.set(key, [...(hits.get(key) ?? []), Date.now()]);
}

export function clearHits(key: string) {
  hits.delete(key);
}

// check and count in one go (requests that always count, like "send me a reset email")
export function limit(key: string, max: number, windowMs: number) {
  assertNotLimited(key, max, windowMs);
  recordHit(key);
}
