import { Module } from '@nestjs/common';
import { ProductController } from './product.controller';
import { ProductService } from './product.service';
import { MetafieldController } from './metafield.controller';
import { TenantGuard } from '../store/tenant.guard';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [ProductController, MetafieldController],
  providers: [ProductService, TenantGuard],
})
export class ProductModule {}
