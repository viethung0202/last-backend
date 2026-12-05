import { Body, Controller, Param, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { MerchantAuthGuard } from '../auth/merchant-auth.guard';
import { StoreMemberGuard } from '../auth/store-member.guard';
import { TenantGuard } from '../store/tenant.guard';

// Signed parameters must be sorted by name, joined as k=v&..., followed by the API secret, then SHA-1 hashed.
export function signUpload(params: Record<string, string | number>, secret: string) {
  const query = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1').update(query + secret).digest('hex');
}

// Cloudinary signed upload: staff get a short-lived signature and the browser uploads straight to Cloudinary,
// so files never pass through this server and the API secret stays here.
@Controller('stores/:storeSlug/uploads')
@UseGuards(TenantGuard, MerchantAuthGuard, StoreMemberGuard)
export class UploadController {
  @Post('sign')
  sign(@Param('storeSlug') storeSlug: string, @Body() body?: { kind?: string }) {
    const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(process.env.CLOUDINARY_URL ?? '');
    if (!m) throw new ServiceUnavailableException('Image upload is not configured (CLOUDINARY_URL)');
    const [, apiKey, secret, cloud] = m;
    const timestamp = Math.floor(Date.now() / 1000);
    // 3D models (.glb) are "raw" files on Cloudinary; the product/page only accepts URLs ending in .glb/.gltf
    const model = body?.kind === 'model';
    const params: Record<string, string | number> = model
      ? { folder: `hula/${storeSlug}/models`, timestamp }
      : { allowed_formats: 'jpg,jpeg,png,webp,gif,avif', folder: `hula/${storeSlug}`, timestamp };
    const type = model ? 'raw' : 'image';
    return { url: `https://api.cloudinary.com/v1_1/${cloud}/${type}/upload`, fields: { ...params, api_key: apiKey, signature: signUpload(params, secret) } };
  }
}
