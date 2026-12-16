import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { PageModule } from '../page/page.module';
import { PlatformAccessController, PlatformController, TemplateController } from './platform.controller';

@Module({
  imports: [AuthModule, PageModule, AiModule],
  controllers: [PlatformController, PlatformAccessController, TemplateController],
})
export class PlatformModule {}
