import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GoogleCallbackController } from './google.controller';
import { MerchantAuthGuard } from './merchant-auth.guard';
import { StoreMemberGuard } from './store-member.guard';
import { StoreOwnerGuard } from './store-owner.guard';
import { TokenService } from './token.service';
import { RateLimiter } from './rate-limit';

@Module({
  controllers: [AuthController, GoogleCallbackController],
  providers: [AuthService, TokenService, RateLimiter, MerchantAuthGuard, StoreMemberGuard, StoreOwnerGuard],
  exports: [TokenService, RateLimiter, MerchantAuthGuard, StoreMemberGuard, StoreOwnerGuard],
})
export class AuthModule {}
