import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { StoreModule } from './store/store.module';
import { ProductModule } from './product/product.module';
import { AuthModule } from './auth/auth.module';
import { AiModule } from './ai/ai.module';
import { OrderModule } from './order/order.module';
import { CollectionModule } from './collection/collection.module';
import { CatalogModule } from './catalog/catalog.module';
import { PaymentModule } from './payment/payment.module';
import { CustomerModule } from './customer/customer.module';
import { DiscountModule } from './discount/discount.module';
import { PageModule } from './page/page.module';
import { PlatformModule } from './platform/platform.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ShippingModule } from './shipping/shipping.module';
import { AppsModule } from './apps/apps.module';
import { UploadModule } from './upload/upload.module';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    StoreModule,
    ProductModule,
    AiModule,
    OrderModule,
    CollectionModule,
    CatalogModule,
    PaymentModule,
    CustomerModule,
    DashboardModule,
    DiscountModule,
    PageModule,
    PlatformModule,
    ShippingModule,
    AppsModule,
    UploadModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
