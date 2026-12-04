import { Module } from '@nestjs/common';
import { ProductController } from './product.controller';
import { ProductService } from './product.service';
import { MetafieldController } from './metafield.controller';
import { MetaobjectController } from './metaobject.controller';
import { TenantGuard } from '../store/tenant.guard';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [ProductController, MetafieldController, MetaobjectController],
  providers: [ProductService, TenantGuard],
})
export class ProductModule {}
