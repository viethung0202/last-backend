import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PageModule } from '../page/page.module';
import { TenantGuard } from '../store/tenant.guard';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiWorker } from './ai.worker';

@Module({
  imports: [AuthModule, PageModule],
  controllers: [AiController],
  providers: [AiService, AiWorker, TenantGuard],
  exports: [AiService],
})
export class AiModule {}
