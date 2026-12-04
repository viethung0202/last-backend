import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { StoreOwnerGuard } from '../auth/store-owner.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { FieldDef, parseType, parseValues, toKey } from './custom-fields';

const MAX_FIELDS = 20;
const MAX_ENTRIES = 200;

// Custom content types (Shopify "metaobjects"): the owner defines a type and its fields,
// staff add entries, the Metaobjects page-builder block lists a type's entries.
@Controller('stores/:storeSlug/metaobjects')
@UseGuards(TenantGuard)
export class MetaobjectController {
  constructor(private readonly prisma: PrismaService) {}

  // public: the storefront renders entries on builder pages
  @Get()
  findAll(@CurrentStore() store: { id: string }) {
    return this.prisma.metaobjectDefinition.findMany({
      where: { storeId: store.id },
      orderBy: { createdAt: 'asc' },
      include: { entries: { orderBy: { createdAt: 'asc' }, select: { id: true, values: true } } },
    });
  }

  @Post()
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async create(@CurrentStore() store: { id: string }, @Body() body: { name?: string; type?: string; fields?: Array<{ name?: string; key?: string; type?: string }> }) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('name is required');
    const type = toKey(body.type?.trim() || name);
    if (!type) throw new BadRequestException('key must contain letters or digits');
    if (!Array.isArray(body.fields) || body.fields.length === 0) throw new BadRequestException('Add at least one field');
    if (body.fields.length > MAX_FIELDS) throw new BadRequestException(`At most ${MAX_FIELDS} fields`);
    const fields: FieldDef[] = body.fields.map((f) => {
      const fieldName = f?.name?.trim();
      if (!fieldName) throw new BadRequestException('Every field needs a name');
      const key = toKey(f.key?.trim() || fieldName);
      if (!key) throw new BadRequestException('key must contain letters or digits');
      const type = parseType(f.type);
      if (type === 'METAOBJECT') throw new BadRequestException('Metaobject fields cannot point to other metaobjects');
      return { key, name: fieldName.slice(0, 80), type };
    });
    if (new Set(fields.map((f) => f.key)).size !== fields.length) throw new BadRequestException('Field names must be different');
    try {
      return await this.prisma.metaobjectDefinition.create({
        data: { storeId: store.id, type, name: name.slice(0, 80), fields },
        include: { entries: { select: { id: true, values: true } } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`A metaobject with key "${type}" already exists`);
      }
      throw error;
    }
  }

  // ponytail: builder blocks pointing at a deleted type render nothing; pages are not rewritten
  @Delete(':id')
  @UseGuards(MerchantAuthGuard, StoreOwnerGuard)
  async remove(@CurrentStore() store: { id: string }, @Param('id') id: string) {
    const { count } = await this.prisma.metaobjectDefinition.deleteMany({ where: { id, storeId: store.id } });
    if (!count) throw new NotFoundException('Metaobject not found');
    return { ok: true };
  }

  @Post(':id/entries')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  async addEntry(@CurrentStore() store: { id: string }, @Param('id') id: string, @Body() body: { values?: unknown }) {
    const def = await this.definition(store.id, id);
    if ((await this.prisma.metaobject.count({ where: { definitionId: id } })) >= MAX_ENTRIES) {
      throw new BadRequestException(`At most ${MAX_ENTRIES} entries`);
    }
    const values = this.values(def, body.values);
    return this.prisma.metaobject.create({ data: { definitionId: id, values }, select: { id: true, values: true } });
  }

  @Put(':id/entries/:entryId')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  async updateEntry(@CurrentStore() store: { id: string }, @Param('id') id: string, @Param('entryId') entryId: string, @Body() body: { values?: unknown }) {
    const values = this.values(await this.definition(store.id, id), body.values);
    const { count } = await this.prisma.metaobject.updateMany({ where: { id: entryId, definitionId: id }, data: { values } });
    if (!count) throw new NotFoundException('Entry not found');
    return { id: entryId, values };
  }

  @Delete(':id/entries/:entryId')
  @UseGuards(MerchantAuthGuard, StoreMemberGuard)
  async removeEntry(@CurrentStore() store: { id: string }, @Param('id') id: string, @Param('entryId') entryId: string) {
    await this.definition(store.id, id);
    const { count } = await this.prisma.metaobject.deleteMany({ where: { id: entryId, definitionId: id } });
    if (!count) throw new NotFoundException('Entry not found');
    return { ok: true };
  }

  private async definition(storeId: string, id: string) {
    const def = await this.prisma.metaobjectDefinition.findFirst({ where: { id, storeId } });
    if (!def) throw new NotFoundException('Metaobject not found');
    return def;
  }

  private values(def: { fields: Prisma.JsonValue }, raw: unknown) {
    const values = parseValues(def.fields as FieldDef[], raw);
    if (Object.keys(values).length === 0) throw new BadRequestException('Fill in at least one field');
    return values;
  }
}
