import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformAppsController, StoreAppsController } from './apps.controller';
import { ReviewsController } from './reviews.controller';

@Module({
  imports: [AuthModule],
  controllers: [StoreAppsController, PlatformAppsController, ReviewsController],
})
export class AppsModule {}
