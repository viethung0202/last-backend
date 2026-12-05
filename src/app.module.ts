import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { StoreModule } from './store/store.module';
import { ProductModule } from './product/product.module';
import { AuthModule } from './auth/auth.module';
import { AiModule } from './ai/ai.module';
import { CollectionModule } from './collection/collection.module';
import { CatalogModule } from './catalog/catalog.module';
import { PageModule } from './page/page.module';
import { PlatformModule } from './platform/platform.module';
import { AppsModule } from './apps/apps.module';
import { UploadModule } from './upload/upload.module';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    StoreModule,
    ProductModule,
    AiModule,
    CollectionModule,
    CatalogModule,
    PageModule,
    PlatformModule,
    AppsModule,
    UploadModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
