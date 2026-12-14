import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { CurrentStore } from '../store/current-store.decorator';
import { TenantGuard } from '../store/tenant.guard';
import { AiService } from './ai.service';
import type { AiRequest } from './ai.service';
import { IMAGE_LIBRARY, libraryPhotos, shopKind } from './design';

// Merchant flow: POST a brief -> poll GET :id -> take `result` and create a page with it (POST /pages {title, data}).
@Controller('stores/:storeSlug/ai/pages')
@UseGuards(TenantGuard, MerchantAuthGuard, StoreMemberGuard)
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Post()
  create(@CurrentStore() store: { id: string }, @Body() body: AiRequest) {
    return this.ai.create(store.id, body);
  }

  @Get()
  list(@CurrentStore() store: { id: string }) {
    return this.ai.list(store.id);
  }

  // the photo sets the AI picks from, for the editor's "Sample photos": the shop's own kind first, labelled by its first keyword
  @Get('photos')
  photos(@CurrentStore() store: { name?: string }) {
    const first = shopKind(store.name ?? '');
    return Object.keys(IMAGE_LIBRARY)
      .sort((a, b) => Number(b === first) - Number(a === first))
      .map((kind) => ({ kind, label: IMAGE_LIBRARY[kind].words[0] ?? '', photos: libraryPhotos(kind) }));
  }

  @Get(':id')
  get(@CurrentStore() store: { id: string }, @Param('id') id: string) {
    return this.ai.get(store.id, id);
  }
}
