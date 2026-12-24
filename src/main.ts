import { ArgumentsHost, Catch, ConflictException, NotFoundException } from '@nestjs/common';
import { BaseExceptionFilter, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import { AppModule } from './app.module';

// Unique-constraint races (slug, hostname...) become 409 instead of 500.
@Catch(Prisma.PrismaClientKnownRequestError)
class PrismaErrorFilter extends BaseExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    if (error.code === 'P2002') {
      return super.catch(new ConflictException('Already exists'), host);
    }
    if (error.code === 'P2025') {
      return super.catch(new NotFoundException('Not found'), host);
    }
    return super.catch(error, host);
  }
}

async function bootstrap() {
  // without it every login token is signed with the public fallback 'dev-secret-change-me': anyone could forge one
  if (!process.env.JWT_SECRET && process.env.NODE_ENV !== 'test') throw new Error('JWT_SECRET is not set (see .env.example)');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // demo third-party app blocks (public/demo-apps), see the App seeded in the app_blocks migration
  app.useStaticAssets(join(__dirname, '..', 'public'));
  app.enableCors();
  // behind NGINX every request comes from the proxy: TRUST_PROXY=1 (number of proxy hops) makes @Ip() the
  // client address from X-Forwarded-For, so per-IP login limits don't lock out everyone at once.
  // Leave unset when the API is reached directly, or clients could fake their IP with that header.
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
  app.useGlobalFilters(new PrismaErrorFilter(app.getHttpAdapter()));
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
