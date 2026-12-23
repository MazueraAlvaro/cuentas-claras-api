import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from 'src/database/entities/user.entity';
import { Repository } from 'typeorm';
import { IS_PUBLIC_KEY } from './public.decorator';
import { isValidServiceKey } from './service-auth.guard';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private reflector: Reflector,
    private readonly configService: ConfigService,
    @InjectRepository(User) private readonly userRepository: Repository<User>,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const serviceKey = request.headers['x-service-key'];
    if (serviceKey === undefined) {
      return super.canActivate(context) as Promise<boolean>;
    }

    // A service key was sent: it decides the request, with no JWT fallback.
    const expected = this.configService.get<string>('SERVICE_API_KEY');
    if (!isValidServiceKey(serviceKey, expected)) {
      throw new UnauthorizedException('Invalid service key');
    }

    // Digits only: parseInt would turn "12abc" or "12.9" into user 12.
    const header = request.headers['x-user-id'];
    const userId = /^\d+$/.test(header) ? Number(header) : NaN;
    const user = Number.isSafeInteger(userId)
      ? await this.userRepository.findOneBy({ id: userId })
      : null;
    if (!user) throw new UnauthorizedException('Invalid x-user-id');

    request.user = user;
    return true;
  }
}
