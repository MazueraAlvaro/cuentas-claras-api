import {
  ExecutionContext,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { User } from 'src/database/entities/user.entity';
import { JwtAuthGuard } from './jwt-auth.guard';

// The class AuthGuard('jwt') builds; its canActivate is the passport path.
const passportGuard = Object.getPrototypeOf(JwtAuthGuard.prototype);

const user = Object.assign(new User(), { id: 7, email: 'a@b.co', name: 'A' });

function setup(headers: Record<string, string>, isPublic = false) {
  const request: { headers: Record<string, string>; user?: User } = {
    headers,
  };
  const context = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => request }),
  } as any as ExecutionContext;
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(isPublic),
  };
  const configService = { get: jest.fn().mockReturnValue('secret') };
  const userRepository = {
    findOneBy: jest.fn(async ({ id }) => (id === user.id ? user : null)),
  };
  const guard = new JwtAuthGuard(
    reflector as any,
    configService as any,
    userRepository as any,
  );
  return { guard, context, request, configService, userRepository };
}

describe('JwtAuthGuard', () => {
  let jwtCanActivate: jest.SpyInstance;

  beforeEach(() => {
    jwtCanActivate = jest
      .spyOn(passportGuard, 'canActivate')
      .mockResolvedValue(true);
  });

  afterEach(() => jest.restoreAllMocks());

  it('returns true for a public route without touching the service key', async () => {
    const { guard, context, configService, userRepository } = setup(
      { 'x-service-key': 'wrong' },
      true,
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(configService.get).not.toHaveBeenCalled();
    expect(userRepository.findOneBy).not.toHaveBeenCalled();
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it('loads the user and returns true for a valid service key with x-user-id', async () => {
    const { guard, context, request, userRepository } = setup({
      'x-service-key': 'secret',
      'x-user-id': '7',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(userRepository.findOneBy).toHaveBeenCalledWith({ id: 7 });
    expect(request.user).toBe(user);
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it('falls through to JWT when the service key is absent', async () => {
    const { guard, context, request, userRepository } = setup({
      'x-user-id': '7',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(jwtCanActivate).toHaveBeenCalledWith(context);
    expect(userRepository.findOneBy).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('rejects a valid service key whose x-user-id does not exist', async () => {
    const { guard, context, request } = setup({
      'x-service-key': 'secret',
      'x-user-id': '999',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(request.user).toBeUndefined();
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it('rejects a valid service key with a non-numeric x-user-id', async () => {
    const { guard, context, userRepository } = setup({
      'x-service-key': 'secret',
      'x-user-id': 'abc',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(userRepository.findOneBy).not.toHaveBeenCalled();
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  it.each(['12abc', '12.9', '', '-3', '9007199254740993'])(
    "rejects a valid service key with x-user-id '%s'",
    async (userId) => {
      const { guard, context, userRepository } = setup({
        'x-service-key': 'secret',
        'x-user-id': userId,
      });

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(userRepository.findOneBy).not.toHaveBeenCalled();
      expect(jwtCanActivate).not.toHaveBeenCalled();
    },
  );

  it('rejects a service key that does not match', async () => {
    const { guard, context, userRepository } = setup({
      'x-service-key': 'wrong',
      'x-user-id': '7',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(userRepository.findOneBy).not.toHaveBeenCalled();
    expect(jwtCanActivate).not.toHaveBeenCalled();
  });

  describe('rejected service-key requests', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    async function rejectionOf(headers: Record<string, string>) {
      const { guard, context } = setup(headers);
      return guard.canActivate(context).then(
        () => {
          throw new Error('expected a rejection');
        },
        (error: UnauthorizedException) => error,
      );
    }

    it('gives the client the same 401 for a wrong key and for a bad user', async () => {
      const generic = new UnauthorizedException().getResponse();

      for (const headers of [
        { 'x-service-key': 'wrong', 'x-user-id': '999' },
        { 'x-service-key': 'secret', 'x-user-id': '999' },
        { 'x-service-key': 'secret', 'x-user-id': 'abc' },
      ]) {
        const error = await rejectionOf(headers);
        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(error.getResponse()).toEqual(generic);
      }
    });

    it('logs a key mismatch without anything about either key', async () => {
      await rejectionOf({ 'x-service-key': 'wrong', 'x-user-id': '7' });

      expect(warn.mock.calls).toEqual([
        ['Service request rejected: service key mismatch'],
      ]);
    });

    it('logs an unresolvable user with the x-user-id received', async () => {
      await rejectionOf({ 'x-service-key': 'secret', 'x-user-id': '999' });

      expect(warn.mock.calls).toEqual([
        ['Service request rejected: no user for x-user-id "999"'],
      ]);
    });
  });
});
