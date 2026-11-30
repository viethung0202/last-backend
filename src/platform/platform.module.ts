import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { PageModule } from '../page/page.module';
import { PlatformController, TemplateController } from './platform.controller';

@Module({
  imports: [AuthModule, PageModule, AiModule],
  controllers: [PlatformController, TemplateController],
})
export class PlatformModule {}
