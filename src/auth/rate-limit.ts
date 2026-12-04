import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const DAY = 24 * 60 * 60_000; // longest window in use is 1 hour

// Sliding-window counters for brute-force protection (failed logins, reset emails), stored in Postgres so
// every API instance behind NGINX counts the same attempts. Only failures and mail requests write a row.
// ponytail: check-then-insert is not atomic, so parallel attempts can overshoot a limit by a few; fine for
// slowing down password guessing, use an atomic counter (UPDATE ... RETURNING / Redis INCR) if it must be exact.
@Injectable()
export class RateLimiter {
  constructor(private readonly prisma: PrismaService) {}

  async assertNotLimited(key: string, max: number, windowMs: number) {
    const count = await this.prisma.rateLimitHit.count({ where: { key, at: { gt: new Date(Date.now() - windowMs) } } });
    if (count >= max) throw new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }

  async recordHit(key: string) {
    await this.prisma.rateLimitHit.create({ data: { key } });
    await this.prisma.rateLimitHit.deleteMany({ where: { at: { lt: new Date(Date.now() - DAY) } } });
  }

  async clearHits(key: string) {
    await this.prisma.rateLimitHit.deleteMany({ where: { key } });
  }

  // check and count in one go (requests that always count, like "send me a reset email")
  async limit(key: string, max: number, windowMs: number) {
    await this.assertNotLimited(key, max, windowMs);
    await this.recordHit(key);
  }
}
