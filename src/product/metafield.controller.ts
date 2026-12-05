import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { MetafieldOwner, Prisma } from '@prisma/client';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreOwnerGuard } from '../auth/store-owner.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { parseType, toKey } from './custom-fields';

// Custom fields (Shopify "metafield definitions") for products or collections.
// Values live in Product/Collection.metafields as { key: value }.
// ponytail: the enum still has CUSTOMER (table kept); customers are out of scope, so it is not accepted
const OWNERS: MetafieldOwner[] = ['PRODUCT', 'COLLECTION'];
const parseOwner = (raw?: string) => {
  const owner = (raw ?? 'PRODUCT').toUpperCase() as MetafieldOwner;
  if (!OWNERS.includes(owner)) throw new BadRequestException('owner must be PRODUCT or COLLECTION');
  return owner;
};

@Controller('stores/:storeSlug/metafields')
@UseGuards(TenantGuard)
export class MetafieldController {
  constructor(private readonly prisma: PrismaService) {}

  // public: the storefront needs the names to label values
  @Get()
  findAll(@CurrentStore() store: { id: string }, @Query('owner') owner?: string) {
    return this.prisma.metafieldDefinition.findMany({ where: { storeId: store.id, owner: parseOwner(owner) }, orderBy: { createdAt: 'asc' } });
  }

  @Post()
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async create(@CurrentStore() store: { id: string }, @Body() body: { name?: string; key?: string; type?: string; owner?: string; refType?: string }) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('name is required');
    const key = toKey(body.key?.trim() || name);
    if (!key) throw new BadRequestException('key must contain letters or digits');
    const type = parseType(body.type);
    const owner = parseOwner(body.owner);
    let refType: string | null = null;
    if (type === 'METAOBJECT') {
      refType = body.refType?.trim() ?? '';
      if (!(await this.prisma.metaobjectDefinition.count({ where: { storeId: store.id, type: refType } }))) {
        throw new BadRequestException('Choose which metaobject this field points to');
      }
    }
    try {
      return await this.prisma.metafieldDefinition.create({ data: { storeId: store.id, key, name, type, owner, refType } });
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
