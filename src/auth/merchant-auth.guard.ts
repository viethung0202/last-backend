import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TokenService } from './token.service';

@Injectable()
export class MerchantAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header = request.headers.authorization;
    const [type, token] = typeof header === 'string' ? header.split(' ') : [];
    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const { pv, ...user } = this.tokens.verify(token);
    // one indexed lookup per request: a password reset (or a deleted account) ends older sessions
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true, disabledAt: true } });
    if (!row || !this.tokens.isCurrent(pv, row.passwordHash)) {
      throw new UnauthorizedException('Invalid token: sign in again');
    }
    if (row.disabledAt) throw new UnauthorizedException('This account has been locked. Contact the platform.');
    request.user = user;
    return true;
  }
}
