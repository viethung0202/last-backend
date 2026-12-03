import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { MetafieldType, Prisma } from '@prisma/client';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreOwnerGuard } from '../auth/store-owner.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';

// Custom product fields (Shopify "metafield definitions"). Values live in Product.metafields as { key: value }.
@Controller('stores/:storeSlug/metafields')
@UseGuards(TenantGuard)
export class MetafieldController {
  constructor(private readonly prisma: PrismaService) {}

  // public: the storefront needs the names to label values
  @Get()
  findAll(@CurrentStore() store: { id: string }) {
    return this.prisma.metafieldDefinition.findMany({ where: { storeId: store.id }, orderBy: { createdAt: 'asc' } });
  }

  @Post()
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async create(@CurrentStore() store: { id: string }, @Body() body: { name?: string; key?: string; type?: string }) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('name is required');
    const key = (body.key?.trim() || name)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    if (!key) throw new BadRequestException('key must contain letters or digits');
    const type = (body.type ?? 'TEXT').toUpperCase() as MetafieldType;
    if (!Object.values(MetafieldType).includes(type)) throw new BadRequestException('type must be TEXT, NUMBER, BOOLEAN or DATE');
    try {
      return await this.prisma.metafieldDefinition.create({ data: { storeId: store.id, key, name, type } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`A field with key "${key}" already exists`);
      }
      throw error;
    }
  }

  // ponytail: product values under a deleted key stay in the JSON but are no longer shown or editable
  @Delete(':id')
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async remove(@CurrentStore() store: { id: string }, @Param('id') id: string) {
    const { count } = await this.prisma.metafieldDefinition.deleteMany({ where: { id, storeId: store.id } });
    if (!count) throw new NotFoundException('Field not found');
    return { ok: true };
  }
}
