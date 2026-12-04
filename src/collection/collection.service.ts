import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { parseMetafields } from '../product/custom-fields';

@Injectable()
export class CollectionService {
  constructor(private readonly prisma: PrismaService) {}

  findAllForStore(storeId: string) {
    return this.prisma.collection.findMany({
      where: { storeId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { products: true } } },
    });
  }

  async update(storeId: string, collectionId: string, data: { name?: string; slug?: string; metafields?: unknown }) {
    await this.requireCollection(storeId, collectionId);
    const metafields = data.metafields !== undefined ? await parseMetafields(this.prisma, storeId, 'COLLECTION', data.metafields) : undefined;
    return this.prisma.collection.update({
      where: { id: collectionId },
      data: {
        ...(data.name !== undefined ? { name: this.requiredText(data.name, 'name') } : {}),
        ...(data.slug !== undefined ? { slug: this.slugify(data.slug) } : {}),
        ...(metafields ? { metafields } : {}),
      },
    });
  }

  // Products stay; only their membership in this collection is removed.
  async remove(storeId: string, collectionId: string) {
    await this.requireCollection(storeId, collectionId);
    await this.prisma.$transaction([
      this.prisma.productCollection.deleteMany({ where: { collectionId } }),
      this.prisma.collection.delete({ where: { id: collectionId } }),
    ]);
    return { deleted: true };
  }

  private async requireCollection(storeId: string, collectionId: string) {
    const collection = await this.prisma.collection.findFirst({
      where: { id: collectionId, storeId },
      select: { id: true },
    });
    if (!collection) {
      throw new NotFoundException('Collection not found');
    }
  }

  create(storeId: string, data: { name?: string; slug?: string }) {
    const name = this.requiredText(data.name, 'name');
    const slug = this.slugify(data.slug || name);
    return this.prisma.collection.create({
      data: { storeId, name, slug },
    });
  }

  private requiredText(value: string | undefined, field: string) {
    const text = value?.trim();
    if (!text) {
      throw new BadRequestException(`${field} is required`);
    }
    return text;
  }

  private slugify(value: string) {
    const slug = value
      .trim()
      .toLowerCase()
      // "Cà phê hạt" -> "ca-phe-hat", not "c-ph-h-t": drop Vietnamese tone marks first (same as page slugs)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!slug) {
      throw new BadRequestException('slug is required');
    }
    return slug;
  }
}
