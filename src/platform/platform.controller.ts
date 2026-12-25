import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { AiService } from '../ai/ai.service';
import { PageService } from '../page/page.service';
import { PrismaService } from '../prisma/prisma.service';

// ponytail: platform admins are listed in env PLATFORM_ADMIN_EMAILS (comma-separated);
// move to a User.role column if admins need to be managed from the UI.
function isPlatformAdmin(email?: string) {
  const admins = (process.env.PLATFORM_ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return !!email && admins.includes(email.toLowerCase());
}

@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (!isPlatformAdmin(context.switchToHttp().getRequest().user?.email)) throw new ForbiddenException('Platform admin only');
    return true;
  }
}

// The admin UI asks once whether to show the Platform link (200 either way, no 403 noise for merchants).
@Controller('platform-access')
@UseGuards(MerchantAuthGuard)
export class PlatformAccessController {
  @Get()
  access(@CurrentUser() user: { email?: string }) {
    return { admin: isPlatformAdmin(user?.email) };
  }
}

type TemplateInput = {
  name?: string;
  description?: string | null;
  category?: string | null;
  thumbnailUrl?: string | null;
  data?: unknown;
  published?: boolean;
};

const templateSummary = {
  id: true, name: true, description: true, category: true, thumbnailUrl: true,
  source: true, published: true, createdAt: true, updatedAt: true,
} satisfies Prisma.TemplateSelect;

@Controller('platform')
@UseGuards(MerchantAuthGuard, PlatformAdminGuard)
export class PlatformController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pages: PageService,
    private readonly ai: AiService,
  ) {}

  @Get('stats')
  async stats() {
    const [stores, suspended, merchants, pages, templates] = await Promise.all([
      this.prisma.store.count(),
      this.prisma.store.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.user.count(),
      this.prisma.page.count(),
      this.prisma.template.count(),
    ]);
    return { stores, suspended, merchants, pages, templates };
  }

  // Analytics tab: daily activity and AI health over the last `days` days (Vietnam calendar days).
  // ponytail: buckets in JS from the rows in range; fine for thousands of rows, use GROUP BY date_trunc if it grows.
  @Get('analytics')
  async analytics(@Query('days') daysParam?: string) {
    const days = Math.min(Math.max(Math.round(Number(daysParam)) || 30, 7), 90);
    const since = new Date(Date.now() - days * 86_400_000);
    const inRange = { createdAt: { gte: since } };
    const [stores, users, versions, jobs, pages, published] = await Promise.all([
      this.prisma.store.findMany({ where: inRange, select: { createdAt: true } }),
      this.prisma.user.findMany({ where: inRange, select: { createdAt: true } }),
      this.prisma.pageVersion.findMany({ where: inRange, select: { createdAt: true } }),
      this.prisma.aiJob.findMany({
        where: inRange,
        select: { createdAt: true, finishedAt: true, status: true, section: true, error: true, store: { select: { name: true, slug: true } } },
      }),
      this.prisma.page.count(),
      this.prisma.page.count({ where: { publishedVersionId: { not: null } } }),
    ]);
    const day = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }); // YYYY-MM-DD
    const series = new Map<string, { date: string; stores: number; merchants: number; publishes: number; aiOk: number; aiFailed: number }>();
    for (let i = days - 1; i >= 0; i--) {
      const date = day(new Date(Date.now() - i * 86_400_000));
      series.set(date, { date, stores: 0, merchants: 0, publishes: 0, aiOk: 0, aiFailed: 0 });
    }
    const bump = (d: Date, key: 'stores' | 'merchants' | 'publishes' | 'aiOk' | 'aiFailed') => {
      const row = series.get(day(d));
      if (row) row[key]++;
    };
    stores.forEach((r) => bump(r.createdAt, 'stores'));
    users.forEach((r) => bump(r.createdAt, 'merchants'));
    versions.forEach((r) => bump(r.createdAt, 'publishes'));
    jobs.forEach((j) => {
      if (j.status === 'SUCCEEDED') bump(j.createdAt, 'aiOk');
      if (j.status === 'FAILED') bump(j.createdAt, 'aiFailed');
    });
    const top = (counts: Map<string, number>, n: number) =>
      [...counts].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, count }));
    const countBy = <T,>(rows: T[], key: (r: T) => string | null) => {
      const m = new Map<string, number>();
      for (const r of rows) {
        const k = key(r);
        if (k) m.set(k, (m.get(k) ?? 0) + 1);
      }
      return m;
    };
    // whole-page jobs, queue included: what the merchant waits for
    const secs = jobs
      .filter((j) => !j.section && j.status === 'SUCCEEDED' && j.finishedAt)
      .map((j) => (j.finishedAt!.getTime() - j.createdAt.getTime()) / 1000)
      .sort((a, b) => a - b);
    const stores2 = new Map<string, { name: string; slug: string; count: number }>();
    for (const j of jobs) {
      if (!j.store) continue;
      const row = stores2.get(j.store.slug) ?? { ...j.store, count: 0 };
      row.count++;
      stores2.set(j.store.slug, row);
    }
    // all-time snapshot of every store and merchant (small table, one query each)
    const [allStores, allUsers] = await Promise.all([
      this.prisma.store.findMany({
        select: {
          name: true, slug: true, status: true, createdAt: true,
          members: { where: { role: 'OWNER' }, select: { user: { select: { name: true, email: true } } } },
          pages: { select: { publishedVersionId: true, updatedAt: true } },
          _count: { select: { domains: { where: { isPrimary: false } } } }, // primary = auto subdomain
        },
      }),
      this.prisma.user.findMany({ select: { _count: { select: { memberships: true } } } }),
    ]);
    const storeRows = allStores
      .map((st) => {
        const last = Math.max(st.createdAt.getTime(), ...st.pages.map((pg) => pg.updatedAt.getTime()));
        return {
          name: st.name,
          slug: st.slug,
          status: st.status,
          owner: st.members[0]?.user.name ?? null,
          ownerEmail: st.members[0]?.user.email ?? null,
          pages: st.pages.length,
          published: st.pages.filter((pg) => pg.publishedVersionId).length,
          aiJobs: stores2.get(st.slug)?.count ?? 0,
          lastActivity: new Date(last).toISOString(),
          active: last >= since.getTime() || stores2.has(st.slug),
        };
      })
      .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
    const owned = allUsers.map((u) => u._count.memberships);
    return {
      days,
      overview: {
        stores: {
          total: allStores.length,
          active: storeRows.filter((r) => r.active).length,
          suspended: storeRows.filter((r) => r.status === 'SUSPENDED').length,
          live: storeRows.filter((r) => r.published > 0).length,
          customDomain: allStores.filter((st) => st._count.domains > 0).length,
        },
        merchants: {
          total: allUsers.length,
          withStore: owned.filter((n) => n > 0).length,
          noStore: owned.filter((n) => n === 0).length,
          multiStore: owned.filter((n) => n > 1).length,
        },
      },
      storeRows,
      series: [...series.values()],
      pages: { total: pages, published },
      ai: {
        total: jobs.length,
        succeeded: jobs.filter((j) => j.status === 'SUCCEEDED').length,
        failed: jobs.filter((j) => j.status === 'FAILED').length,
        pageJobs: jobs.filter((j) => !j.section).length,
        medianPageSeconds: secs.length ? Math.round(secs[Math.floor(secs.length / 2)]) : null,
        kinds: top(countBy(jobs, (j) => j.section ?? 'page'), 8),
        errors: top(countBy(jobs, (j) => (j.status === 'FAILED' && j.error ? j.error.slice(0, 120) : null)), 5),
      },
      topStores: [...stores2.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    };
  }

  @Get('stores')
  async stores(@Query('q') q?: string) {
    const query = q?.trim();
    const stores = await this.prisma.store.findMany({
      where: query ? { OR: [{ name: { contains: query, mode: 'insensitive' } }, { slug: { contains: query, mode: 'insensitive' } }] } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        members: { where: { role: 'OWNER' }, include: { user: { select: { email: true, name: true } } } },
        _count: { select: { products: true, pages: true } },
      },
    });
    return stores.map(({ members, _count, theme: _theme, ...store }) => ({
      ...store,
      owners: members.map((m) => m.user),
      productCount: _count.products,
      pageCount: _count.pages,
    }));
  }

  @Patch('stores/:id')
  async setStatus(@Param('id') id: string, @Body() body: { status?: string }) {
    if (body.status !== 'ACTIVE' && body.status !== 'SUSPENDED') throw new BadRequestException('status must be ACTIVE or SUSPENDED');
    const { count } = await this.prisma.store.updateMany({ where: { id }, data: { status: body.status } });
    if (!count) throw new NotFoundException('Store not found');
    return { id, status: body.status };
  }

  @Get('merchants')
  async merchants(@Query('q') q?: string) {
    const query = q?.trim();
    const users = await this.prisma.user.findMany({
      where: query ? { OR: [{ name: { contains: query, mode: 'insensitive' } }, { email: { contains: query, mode: 'insensitive' } }] } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, email: true, name: true, createdAt: true, disabledAt: true,
        memberships: { select: { role: true, store: { select: { slug: true, name: true, status: true } } } },
      },
    });
    return users.map(({ memberships, ...u }) => ({
      ...u,
      platformAdmin: isPlatformAdmin(u.email),
      stores: memberships.map((m) => ({ ...m.store, role: m.role })),
    }));
  }

  // One merchant: each store with pages, published pages, AI use and last activity.
  @Get('merchants/:id')
  async merchant(@Param('id') id: string) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true, email: true, name: true, createdAt: true, disabledAt: true,
        memberships: {
          select: {
            role: true,
            store: {
              select: {
                id: true, slug: true, name: true, status: true, createdAt: true,
                domains: { select: { hostname: true, isPrimary: true } },
                pages: { select: { publishedVersionId: true, updatedAt: true } },
                _count: { select: { aiJobs: true } },
                aiJobs: { where: { createdAt: { gte: since } }, select: { status: true } },
              },
            },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('Merchant not found');
    const { memberships, ...u } = user;
    return {
      ...u,
      platformAdmin: isPlatformAdmin(u.email),
      stores: memberships.map(({ role, store: { pages, aiJobs, _count, domains, ...st } }) => ({
        ...st,
        role,
        hostnames: domains.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).map((d) => d.hostname),
        pages: pages.length,
        published: pages.filter((pg) => pg.publishedVersionId).length,
        aiJobs: _count.aiJobs,
        aiJobs30: aiJobs.length,
        aiFailed30: aiJobs.filter((j) => j.status === 'FAILED').length,
        lastActivity: new Date(Math.max(st.createdAt.getTime(), ...pages.map((pg) => pg.updatedAt.getTime()))).toISOString(),
      })),
    };
  }

  // Lock / unlock the account, and/or suspend / reactivate every store the merchant owns (staff seats are left alone).
  @Patch('merchants/:id')
  async updateMerchant(@Param('id') id: string, @Body() body: { disabled?: boolean; storeStatus?: string }) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { email: true } });
    if (!user) throw new NotFoundException('Merchant not found');
    if (body.storeStatus !== undefined && body.storeStatus !== 'ACTIVE' && body.storeStatus !== 'SUSPENDED') {
      throw new BadRequestException('storeStatus must be ACTIVE or SUSPENDED');
    }
    if (typeof body.disabled === 'boolean') {
      if (body.disabled && isPlatformAdmin(user.email)) throw new BadRequestException('A platform admin account cannot be locked');
      await this.prisma.user.update({ where: { id }, data: { disabledAt: body.disabled ? new Date() : null } });
    }
    let stores = 0;
    if (body.storeStatus) {
      ({ count: stores } = await this.prisma.store.updateMany({
        where: { members: { some: { userId: id, role: 'OWNER' } } },
        data: { status: body.storeStatus as 'ACTIVE' | 'SUSPENDED' },
      }));
    }
    return { id, stores };
  }

  // Generate a template from a brief: the result lands as an unpublished AI template (review it, then publish).
  @Post('ai/templates')
  generateTemplate(@Body() body: { name?: string; brief?: string; images?: { hero?: string; story?: string } }) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('name is required');
    return this.ai.create(null, body, name);
  }

  // Recent template jobs (store-less), so failures are visible.
  @Get('ai/templates')
  templateJobs() {
    return this.ai.list(null);
  }

  @Get('templates')
  templates() {
    return this.prisma.template.findMany({ select: templateSummary, orderBy: { createdAt: 'desc' } });
  }

  @Get('templates/:id')
  async template(@Param('id') id: string) {
    const template = await this.prisma.template.findUnique({ where: { id } });
    if (!template) throw new NotFoundException('Template not found');
    return template;
  }

  @Post('templates')
  createTemplate(@Body() body: TemplateInput) {
    const data = this.templateData(body, true) as Prisma.TemplateCreateInput;
    return this.prisma.template.create({ data, select: templateSummary });
  }

  @Put('templates/:id')
  async updateTemplate(@Param('id') id: string, @Body() body: TemplateInput) {
    await this.template(id);
    return this.prisma.template.update({ where: { id }, data: this.templateData(body, false), select: templateSummary });
  }

  @Delete('templates/:id')
  async deleteTemplate(@Param('id') id: string) {
    await this.template(id);
    await this.prisma.template.delete({ where: { id } });
    return { id };
  }

  private templateData(body: TemplateInput, requireAll: boolean): Prisma.TemplateUpdateInput {
    const out: Prisma.TemplateUpdateInput = {};
    if (body.name !== undefined || requireAll) {
      const name = body.name?.trim();
      if (!name) throw new BadRequestException('name is required');
      out.name = name;
    }
    for (const key of ['description', 'category'] as const) {
      if (body[key] !== undefined) out[key] = body[key]?.trim() || null;
    }
    if (body.thumbnailUrl !== undefined) {
      const url = body.thumbnailUrl?.trim() || null;
      // http(s) or a picture shipped with the admin (/templates/3.jpg)
      if (url && !/^(https?:\/\/|\/(?!\/))/.test(url)) throw new BadRequestException('thumbnailUrl must be http(s) or /path');
      out.thumbnailUrl = url;
    }
    if (body.data !== undefined || requireAll) {
      out.data = this.pages.parseData(body.data ?? { root: { props: {} }, content: [] });
    }
    if (body.published !== undefined) out.published = !!body.published;
    return out;
  }
}

// Merchants browse published templates when creating a page.
@Controller('templates')
@UseGuards(MerchantAuthGuard)
export class TemplateController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list() {
    return this.prisma.template.findMany({
      where: { published: true },
      select: { id: true, name: true, description: true, category: true, thumbnailUrl: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
