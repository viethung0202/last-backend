import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TenantGuard } from '../store/tenant.guard';
import { AccountController } from './account.controller';
import { CustomerController } from './customer.controller';

@Module({
  imports: [AuthModule],
  controllers: [CustomerController, AccountController],
  providers: [TenantGuard],
})
export class CustomerModule {}
