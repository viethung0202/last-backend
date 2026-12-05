import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { PageService } from './page.service';

type Store = { id: string };
const MAX_SAVED = 100;

// "Saved blocks" of the page editor library: one section each, reused by inserting a copy.
@Controller('stores/:storeSlug/saved-blocks')
@UseGuards(TenantGuard, MerchantAuthGuard, StoreMemberGuard)
export class SavedBlockController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pages: PageService,
  ) {}

  @Get()
  list(@CurrentStore() store: Store) {
    return this.prisma.savedBlock.findMany({ where: { storeId: store.id }, orderBy: { createdAt: 'desc' } });
  }

  @Post()
  async create(@CurrentStore() store: Store, @Body() body: { name?: string; data?: unknown }) {
    const name = String(body?.name ?? '').trim().slice(0, 80);
    if (!name) throw new BadRequestException('name is required');
    const data = this.parse(body?.data);
    if ((await this.prisma.savedBlock.count({ where: { storeId: store.id } })) >= MAX_SAVED) {
      throw new BadRequestException(`At most ${MAX_SAVED} saved blocks`);
    }
    return this.prisma.savedBlock.create({ data: { storeId: store.id, name, data } });
  }

  // "Update from selected block": every Synced block showing it changes on the live store right away
  @Put(':id')
  async update(@CurrentStore() store: Store, @Param('id') id: string, @Body() body: { data?: unknown }) {
    const { count } = await this.prisma.savedBlock.updateMany({ where: { id, storeId: store.id }, data: { data: this.parse(body?.data) } });
    if (!count) throw new NotFoundException('Saved block not found');
    return this.prisma.savedBlock.findUnique({ where: { id } });
  }

  // same checks as a page with this one section; a Synced block cannot be saved (it would show itself)
  private parse(raw: unknown) {
    const [data] = (this.pages.parseData({ root: { props: {} }, content: [raw] }) as { content: Array<{ type: string }> }).content;
    if (data.type === 'Synced') throw new BadRequestException('A synced block cannot be saved again');
    return data;
  }

  @Delete(':id')
  async remove(@CurrentStore() store: Store, @Param('id') id: string) {
    const { count } = await this.prisma.savedBlock.deleteMany({ where: { id, storeId: store.id } });
    if (!count) throw new NotFoundException('Saved block not found');
    return { ok: true };
  }
}

// Public: saved blocks as the storefront needs them for Synced blocks
@Controller('stores/:storeSlug/shared-blocks')
@UseGuards(TenantGuard)
export class SharedBlockController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentStore() store: Store) {
    return this.prisma.savedBlock.findMany({ where: { storeId: store.id }, select: { id: true, name: true, data: true } });
  }
}
