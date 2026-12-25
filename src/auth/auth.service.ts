import { BadRequestException, ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { passwordFingerprint, readLink, signLink } from './account-links';
import { sendMail } from '../mail/mail';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from './password';
import { TokenService } from './token.service';

type RegisterInput = {
  email?: string;
  password?: string;
  name?: string;
};

type LoginInput = {
  email?: string;
  password?: string;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
  ) {}

  async register(input: RegisterInput) {
    const email = this.requiredEmail(input.email);
    const password = this.requiredPassword(input.password);
    const name = this.requiredText(input.name, 'name');

    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = hashPassword(password);
    const user = await this.prisma.user.create({
      data: { email, name, passwordHash },
      select: { id: true, email: true, name: true },
    });
    return { user, token: this.tokens.sign({ ...user, passwordHash }) };
  }

  async login(input: LoginInput) {
    const email = this.requiredEmail(input.email);
    const password = this.requiredText(input.password, 'password');
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.disabledAt) throw new UnauthorizedException('This account has been locked. Contact the platform.');

    const publicUser = { id: user.id, email: user.email, name: user.name };
    return { user: publicUser, token: this.tokens.sign({ ...publicUser, passwordHash: user.passwordHash }) };
  }

  // Merchant "forgot password": a 1-hour signed link to the admin (ADMIN_URL), dead once the password changes.
  // Same answer whether or not the email has an account. Also how a Google-created merchant sets a password.
  async forgot(rawEmail: string | undefined) {
    const email = this.requiredEmail(rawEmail);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user) {
      const link = `${(process.env.ADMIN_URL ?? 'http://localhost:5199').replace(/\/$/, '')}/#/reset/${signLink(user.id, 'admin-reset', 3600, user.passwordHash)}`;
      sendMail(
        email,
        'Đặt lại mật khẩu Hula / Reset your Hula password',
        `Chào ${user.name},\n\nBấm vào link dưới đây để đặt mật khẩu mới cho tài khoản quản trị Hula (hiệu lực 1 giờ, dùng được một lần):\n${link}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này.\n\n---\nOpen the link above to choose a new password for your Hula admin account (valid for 1 hour, works once).`,
      ).catch((e: Error) => new Logger('AuthMail').error(`mail to ${email} failed: ${e.message}`));
    }
    return { ok: true };
  }

  async reset(token: string | undefined, rawPassword: string | undefined) {
    const link = readLink(token, 'admin-reset');
    const password = this.requiredPassword(rawPassword);
    const user = await this.prisma.user.findUnique({ where: { id: link.sub } });
    // a used link no longer matches: the password hash it was issued for has changed
    if (!user || passwordFingerprint(user.passwordHash) !== link.ph) throw new BadRequestException('This link is invalid or has expired');
    if (user.disabledAt) throw new UnauthorizedException('This account has been locked. Contact the platform.');
    // the new hash ends every session signed for the old one; this browser gets a fresh token
    const passwordHash = hashPassword(password);
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    const publicUser = { id: user.id, email: user.email, name: user.name };
    return { user: publicUser, token: this.tokens.sign({ ...publicUser, passwordHash }) };
  }

  private requiredEmail(value: string | undefined) {
    const email = value?.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new BadRequestException('Valid email is required');
    }
    return email;
  }

  private requiredPassword(value: string | undefined) {
    const password = this.requiredText(value, 'password');
    if (password.length < 8) {
      throw new BadRequestException('Password must be at least 8 characters');
    }
    return password;
  }

  private requiredText(value: string | undefined, field: string) {
    const text = value?.trim();
    if (!text) {
      throw new BadRequestException(`${field} is required`);
    }
    return text;
  }
}
