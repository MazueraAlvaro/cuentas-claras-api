import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ServiceAuthGuard } from './service-auth.guard';

function contextWith(headers: Record<string, string>): ExecutionContext {
  const request = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as any;
}

function guardWith(serviceApiKey: string | undefined): ServiceAuthGuard {
  const configService = {
    get: jest.fn((name: string) =>
      name === 'SERVICE_API_KEY' ? serviceApiKey : undefined,
    ),
  };
  return new ServiceAuthGuard(configService as any);
}

describe('ServiceAuthGuard', () => {
  it('allows a request whose x-service-key matches SERVICE_API_KEY', () => {
    const context = contextWith({ 'x-service-key': 'secret' });

    expect(guardWith('secret').canActivate(context)).toBe(true);
  });

  it('rejects a request with a wrong x-service-key', () => {
    const context = contextWith({ 'x-service-key': 'wrong' });

    expect(() => guardWith('secret').canActivate(context)).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a request with no x-service-key', () => {
    expect(() => guardWith('secret').canActivate(contextWith({}))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects every request when SERVICE_API_KEY is unset', () => {
    for (const unset of [undefined, '']) {
      for (const headers of [
        { 'x-service-key': 'secret' },
        { 'x-service-key': '' },
        {},
      ]) {
        expect(() =>
          guardWith(unset).canActivate(contextWith(headers)),
        ).toThrow(UnauthorizedException);
      }
    }
  });
});
