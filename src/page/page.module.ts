import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TenantGuard } from '../store/tenant.guard';
import { PageController, SiteController } from './page.controller';
import { PageService } from './page.service';
import { SavedBlockController, SharedBlockController } from './saved-block.controller';

@Module({
  imports: [AuthModule],
  controllers: [PageController, SiteController, SavedBlockController, SharedBlockController],
  providers: [PageService, TenantGuard],
  exports: [PageService],
})
export class PageModule {}
