import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StoreRole } from '@prisma/client';
import { createHmac } from 'crypto';
import { Resolver } from 'dns/promises';
import { PrismaService } from '../prisma/prisma.service';

// Subdomains the platform keeps for itself.
const RESERVED_SLUGS = new Set(['www', 'api', 'admin', 'platform', 'app', 'mail', 'static', 'cdn']);

@Injectable()
export class StoreService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, data: { slug?: string; name?: string; currency?: string }) {
    const name = data.name?.trim();
    const slug = data.slug?.trim().toLowerCase();
    const currency = data.currency?.trim().toUpperCase() || 'VND';
    if (!name) {
      throw new BadRequestException('name is required');
    }
    if (!slug || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
      throw new BadRequestException(
        'slug must be 1-63 lowercase letters, numbers, or inner hyphens',
      );
    }
    if (RESERVED_SLUGS.has(slug)) {
      throw new BadRequestException(`slug "${slug}" is reserved`);
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new BadRequestException('currency must be a 3-letter ISO code');
    }

    const hostname = `${slug}.${process.env.ROOT_DOMAIN ?? 'localhost'}`;
    const taken = await this.prisma.store.findFirst({
      where: { OR: [{ slug }, { domains: { some: { hostname } } }] },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException('slug is already taken');
    }

    return this.prisma.store.create({
      data: {
        name,
        slug,
        currency,
        members: { create: { userId, role: StoreRole.OWNER } },
        domains: { create: { hostname, isPrimary: true, verifiedAt: new Date() } },
      },
      include: { domains: true },
    });
  }

  async findMine(userId: string) {
    const memberships = await this.prisma.storeMember.findMany({
      where: { userId },
      include: { store: { include: { domains: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map(({ store, role }) => ({ ...store, role }));
  }

  update(storeId: string, data: { name?: string; currency?: string; theme?: unknown }) {
    const patch: { name?: string; currency?: string; theme?: Theme } = {};
    if (data.theme !== undefined) {
      patch.theme = parseTheme(data.theme);
    }
    if (data.name !== undefined) {
      patch.name = data.name.trim();
      if (!patch.name) {
        throw new BadRequestException('name is required');
      }
    }
    if (data.currency !== undefined) {
      patch.currency = data.currency.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(patch.currency)) {
        throw new BadRequestException('currency must be a 3-letter ISO code');
      }
    }
    return this.prisma.store.update({
      where: { id: storeId },
      data: patch,
      include: { domains: true },
    });
  }

  // --- domains ---

  async listDomains(storeId: string) {
    const domains = await this.prisma.storeDomain.findMany({
      where: { storeId },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
    return domains.map((d) => (d.verifiedAt ? d : { ...d, verifyRecord: verifyRecord(storeId, d.hostname) }));
  }

  // Custom domains only: subdomains of ROOT_DOMAIN belong to store slugs. A new domain does nothing until
  // verifyDomain finds its TXT record, so typing someone else's hostname gains nothing.
  async addDomain(storeId: string, rawHostname: string | undefined) {
    // people paste URLs: keep only the host (no scheme, path, port or trailing dot)
    const hostname = (rawHostname ?? '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
    const label = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
    if (hostname.length > 253 || !new RegExp(`^(${label}\\.)+[a-z]{2,63}$`).test(hostname)) {
      throw new BadRequestException('hostname must look like shop.example.com');
    }
    const root = process.env.ROOT_DOMAIN ?? 'localhost';
    if (hostname === root || hostname.endsWith(`.${root}`)) {
      throw new BadRequestException('This is a platform subdomain: each store gets one from its slug');
    }
    const taken = await this.prisma.storeDomain.findUnique({ where: { hostname } });
    if (taken && (taken.verifiedAt || taken.storeId === storeId)) {
      throw new ConflictException('hostname is already used');
    }
    // another store's unverified claim must not block the real owner (they can't verify, we can)
    // ponytail: the squatter can re-add it before the owner verifies; owner then re-adds and verifies at once
    if (taken) await this.prisma.storeDomain.delete({ where: { id: taken.id } });
    const domain = await this.prisma.storeDomain.create({ data: { storeId, hostname } });
    return { ...domain, verifyRecord: verifyRecord(storeId, hostname) };
  }

  async verifyDomain(storeId: string, domainId: string) {
    const domain = await this.requireDomain(storeId, domainId);
    if (!domain.verifiedAt) {
      const { name, value } = verifyRecord(storeId, domain.hostname);
      const resolver = new Resolver({ timeout: 3000, tries: 2 });
      if (process.env.DNS_SERVER) resolver.setServers([process.env.DNS_SERVER]); // tests: test/mock-dns.js
      const found = await resolver.resolveTxt(name).then((records) => records.map((chunks) => chunks.join('')), () => [] as string[]);
      if (!found.includes(value)) {
        throw new BadRequestException('TXT record not found yet. DNS changes can take up to an hour.');
      }
      await this.prisma.storeDomain.update({ where: { id: domainId }, data: { verifiedAt: new Date() } });
    }
    return this.listDomains(storeId);
  }

  async setPrimaryDomain(storeId: string, domainId: string) {
    const domain = await this.requireDomain(storeId, domainId);
    if (!domain.verifiedAt) {
      throw new BadRequestException('verify the domain first');
    }
    await this.prisma.$transaction([
      this.prisma.storeDomain.updateMany({ where: { storeId }, data: { isPrimary: false } }),
      this.prisma.storeDomain.update({ where: { id: domainId }, data: { isPrimary: true } }),
    ]);
    return this.listDomains(storeId);
  }

  async removeDomain(storeId: string, domainId: string) {
    const domain = await this.requireDomain(storeId, domainId);
    if (domain.isPrimary) {
      throw new BadRequestException('make another domain primary first');
    }
    // addDomain refuses platform subdomains, so a deleted <slug>.<root> could never come back (and custom domains CNAME to it)
    if (domain.hostname.endsWith(`.${process.env.ROOT_DOMAIN ?? 'localhost'}`)) {
      throw new BadRequestException('The platform subdomain cannot be removed');
    }
    await this.prisma.storeDomain.delete({ where: { id: domainId } });
    return this.listDomains(storeId);
  }

  private async requireDomain(storeId: string, domainId: string) {
    const domain = await this.prisma.storeDomain.findFirst({ where: { id: domainId, storeId } });
    if (!domain) {
      throw new NotFoundException('Domain not found');
    }
    return domain;
  }

  // --- staff ---

  listMembers(storeId: string) {
    return this.prisma.storeMember.findMany({
      where: { storeId },
      include: { user: { select: { id: true, email: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  // ponytail: adds an already-registered user by email; no invitation emails.
  async addMember(storeId: string, data: { email?: string; role?: StoreRole }) {
    const email = data.email?.trim().toLowerCase();
    const role = this.parseRole(data.role ?? StoreRole.STAFF);
    const user = email ? await this.prisma.user.findUnique({ where: { email } }) : null;
    if (!user) {
      throw new NotFoundException('No merchant account with that email; ask them to register first');
    }
    const existing = await this.prisma.storeMember.findUnique({
      where: { userId_storeId: { userId: user.id, storeId } },
    });
    if (existing) {
      throw new ConflictException('Already a member');
    }
    await this.prisma.storeMember.create({ data: { userId: user.id, storeId, role } });
    return this.listMembers(storeId);
  }

  async updateMemberRole(storeId: string, userId: string, rawRole: StoreRole | undefined) {
    const role = this.parseRole(rawRole);
    await this.requireMember(storeId, userId);
    if (role !== StoreRole.OWNER) {
      await this.assertNotLastOwner(storeId, userId);
    }
    await this.prisma.storeMember.update({
      where: { userId_storeId: { userId, storeId } },
      data: { role },
    });
    return this.listMembers(storeId);
  }

  async removeMember(storeId: string, userId: string) {
    await this.requireMember(storeId, userId);
    await this.assertNotLastOwner(storeId, userId);
    await this.prisma.storeMember.delete({ where: { userId_storeId: { userId, storeId } } });
    return this.listMembers(storeId);
  }

  private parseRole(role: StoreRole | undefined) {
    if (!role || !Object.values(StoreRole).includes(role)) {
      throw new BadRequestException('role must be OWNER or STAFF');
    }
    return role;
  }

  private async requireMember(storeId: string, userId: string) {
    const member = await this.prisma.storeMember.findUnique({
      where: { userId_storeId: { userId, storeId } },
    });
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    return member;
  }

  private async assertNotLastOwner(storeId: string, userId: string) {
    const owners = await this.prisma.storeMember.findMany({
      where: { storeId, role: StoreRole.OWNER },
      select: { userId: true },
    });
    if (owners.length === 1 && owners[0].userId === userId) {
      throw new BadRequestException('A store needs at least one owner');
    }
  }

  findBySlug(slug: string) {
    return this.prisma.store.findUnique({ where: { slug }, include: { domains: { where: { verifiedAt: { not: null } } } } });
  }

  // www.<host> and <host> are one site to shoppers: a verified domain also answers for its www/apex twin.
  // An exact match wins, so two stores holding the two names each keep their own.
  async findByHostname(hostname: string) {
    const host = hostname.trim().toLowerCase();
    const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
    const domains = await this.prisma.storeDomain.findMany({
      where: { hostname: { in: [host, twin] }, verifiedAt: { not: null } },
      include: { store: { include: { domains: { where: { verifiedAt: { not: null } } } } } },
    });
    return (domains.find((d) => d.hostname === host) ?? domains[0])?.store ?? null;
  }
}

// The TXT record that proves a store controls a custom domain. Derived (HMAC), so nothing extra is stored.
function verifyRecord(storeId: string, hostname: string) {
  const secret = process.env.JWT_SECRET ?? 'dev-secret-change-me';
  const token = createHmac('sha256', `${secret}:domain`).update(`${storeId}:${hostname}`).digest('hex').slice(0, 32);
  return { name: `_hula-verify.${hostname}`, value: `hula-verify=${token}` };
}

const PALETTES = ['default', 'floral', 'warm', 'luxury', 'cool', 'youthful', 'bold'];
const FOOTER_KEYS = ['about', 'phone', 'email', 'address', 'facebook', 'instagram', 'tiktok'] as const;
type Theme = {
  logoUrl?: string;
  announcement?: string;
  menu?: string[];
  palette?: string;
  accent?: string;
  language?: 'vi' | 'en';
  footer?: Partial<Record<(typeof FOOTER_KEYS)[number], string>>;
};

// Theme settings (Online Store -> Theme settings): header/footer content and store-wide colours.
// The whole object is replaced on save; empty values are dropped so the storefront falls back to defaults.
export function parseTheme(raw: unknown): Theme {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException('theme must be an object');
  const input = raw as Record<string, unknown>;
  const text = (key: string, value: unknown, max: number) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') throw new BadRequestException(`theme.${key} must be text`);
    const trimmed = value.trim();
    if (trimmed.length > max) throw new BadRequestException(`theme.${key} is too long (max ${max})`);
    return trimmed || undefined;
  };
  // links end up in href/src on the storefront: only http(s), never javascript:
  const url = (key: string, value: unknown) => {
    const v = text(key, value, 500);
    if (v && !/^https?:\/\/\S+$/i.test(v)) throw new BadRequestException(`theme.${key} must start with http:// or https://`);
    return v;
  };
  const theme: Theme = {
    logoUrl: url('logoUrl', input.logoUrl),
    announcement: text('announcement', input.announcement, 200),
    palette: text('palette', input.palette, 20),
    accent: text('accent', input.accent, 7)?.toLowerCase(),
    language: text('language', input.language, 2) as Theme['language'],
  };
  if (theme.palette && !PALETTES.includes(theme.palette)) throw new BadRequestException('theme.palette is not a known palette');
  if (theme.language && !['vi', 'en'].includes(theme.language)) throw new BadRequestException('theme.language must be vi or en');
  if (theme.accent && !/^#[0-9a-f]{6}$/.test(theme.accent)) throw new BadRequestException('theme.accent must be a colour like #1a2b3c');
  if (input.menu !== undefined && input.menu !== null) {
    if (!Array.isArray(input.menu) || input.menu.length > 20 || input.menu.some((m) => typeof m !== 'string' || m.length > 100)) {
      throw new BadRequestException('theme.menu must be a list of collection slugs');
    }
    theme.menu = input.menu as string[];
  }
  if (input.footer !== undefined && input.footer !== null) {
    if (typeof input.footer !== 'object' || Array.isArray(input.footer)) throw new BadRequestException('theme.footer must be an object');
    const f = input.footer as Record<string, unknown>;
    const footer: NonNullable<Theme['footer']> = {};
    for (const key of FOOTER_KEYS) {
      const value = ['facebook', 'instagram', 'tiktok'].includes(key) ? url(`footer.${key}`, f[key]) : text(`footer.${key}`, f[key], key === 'about' ? 1000 : 200);
      if (value) footer[key] = value;
    }
    if (Object.keys(footer).length) theme.footer = footer;
  }
  return JSON.parse(JSON.stringify(theme)) as Theme; // drops undefined keys
}
