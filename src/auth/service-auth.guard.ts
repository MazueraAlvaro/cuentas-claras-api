import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';

// An unset or empty SERVICE_API_KEY matches nothing: an API without a
// configured key does not open the door.
export function isValidServiceKey(
  provided: unknown,
  expected: string | undefined,
): boolean {
  if (!expected || typeof provided !== 'string') return false;
  // Hashing gives equal-length buffers, so the comparison is constant-time.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const expected = this.configService.get<string>('SERVICE_API_KEY');
    if (!isValidServiceKey(request.headers['x-service-key'], expected)) {
      throw new UnauthorizedException('Invalid service key');
    }
    return true;
  }
}
