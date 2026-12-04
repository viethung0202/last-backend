import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { StoreOwnerGuard } from '../auth/store-owner.guard';
import { PlatformAdminGuard } from '../platform/platform.controller';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { parseApp } from './app-blocks';
import type { AppInput } from './app-blocks';

const publicApp = { id: true, handle: true, name: true, developer: true, description: true, blocks: true } satisfies Prisma.AppSelect;

// Merchant side (Shopify "Apps"): browse the catalog, install / uninstall on a store.
@Controller('stores/:storeSlug/apps')
@UseGuards(TenantGuard)
export class StoreAppsController {
  constructor(private readonly prisma: PrismaService) {}

  // public: the storefront and the page editor render the installed apps' blocks
  @Get()
  async installed(@CurrentStore() store: { id: string }) {
    const rows = await this.prisma.storeApp.findMany({
      where: { storeId: store.id, app: { published: true } },
      select: { installedAt: true, app: { select: publicApp } },
      orderBy: { installedAt: 'asc' },
    });
    return rows.map((r) => ({ ...r.app, installedAt: r.installedAt }));
  }

  @Get('catalog')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  catalog() {
    return this.prisma.app.findMany({ where: { published: true }, select: publicApp, orderBy: { name: 'asc' } });
  }

  @Post(':appId')
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async install(@CurrentStore() store: { id: string }, @Param('appId') appId: string) {
    const app = await this.prisma.app.findFirst({ where: { id: appId, published: true }, select: { id: true } });
    if (!app) throw new NotFoundException('App not found');
    await this.prisma.storeApp.upsert({ where: { storeId_appId: { storeId: store.id, appId } }, create: { storeId: store.id, appId }, update: {} });
    return this.installed(store);
  }

  // blocks already placed on pages stay in the page data; the storefront skips them until the app is back
  @Delete(':appId')
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async uninstall(@CurrentStore() store: { id: string }, @Param('appId') appId: string) {
    await this.prisma.storeApp.deleteMany({ where: { storeId: store.id, appId } });
    return this.installed(store);
  }
}

// Platform side: register third-party apps and the blocks they declare.
// ponytail: the platform admin enters the app; a developer portal / manifest URL comes when there are real developers.
@Controller('platform/apps')
@UseGuards(MerchantAuthGuard, PlatformAdminGuard)
export class PlatformAppsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list() {
    return this.prisma.app.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { installs: true } } } });
  }

  @Post()
  create(@Body() body: AppInput) {
    const data = parseApp(body);
    return this.prisma.app.create({ data: { ...data, blocks: data.blocks as unknown as Prisma.InputJsonArray } as Prisma.AppCreateInput });
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: AppInput) {
    const data = parseApp(body, true);
    return this.prisma.app.update({ where: { id }, data: { ...data, blocks: data.blocks as unknown as Prisma.InputJsonArray | undefined } });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.prisma.app.delete({ where: { id } });
    return { deleted: true };
  }
}
