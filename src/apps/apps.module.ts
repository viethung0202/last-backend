import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformAppsController, StoreAppsController } from './apps.controller';

@Module({
  imports: [AuthModule],
  controllers: [StoreAppsController, PlatformAppsController],
})
export class AppsModule {}
