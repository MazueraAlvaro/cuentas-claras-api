const createMock = jest.fn();

jest.mock('@nestjs/core', () => ({
  NestFactory: { create: (...args: unknown[]) => createMock(...args) },
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const loadBootstrap = () => require('./main').bootstrap as () => Promise<void>;

type FakeApp = {
  calls: string[];
  connectMicroservice: jest.Mock;
  setGlobalPrefix: jest.Mock;
  useGlobalPipes: jest.Mock;
  enableCors: jest.Mock;
  startAllMicroservices: jest.Mock;
  listen: jest.Mock;
};

function fakeApp(startAllMicroservices: jest.Mock): FakeApp {
  const calls: string[] = [];
  const record = (name: string, impl?: () => unknown) =>
    jest.fn(() => {
      calls.push(name);
      return impl ? impl() : undefined;
    });
  return {
    calls,
    connectMicroservice: record('connectMicroservice'),
    setGlobalPrefix: record('setGlobalPrefix'),
    useGlobalPipes: record('useGlobalPipes'),
    enableCors: record('enableCors'),
    startAllMicroservices: jest.fn(() => {
      calls.push('startAllMicroservices');
      return startAllMicroservices();
    }),
    listen: record('listen', () => Promise.resolve()),
  };
}

describe('bootstrap', () => {
  beforeEach(() => {
    jest.resetModules();
    createMock.mockReset();
  });

  it('opens the HTTP server even when the message broker never answers', async () => {
    // The real failure: amqp-connection-manager retries forever instead of
    // rejecting, so a promise that never settles is what production looks like.
    const app = fakeApp(jest.fn(() => new Promise<void>(() => undefined)));
    createMock.mockResolvedValue(app);

    await loadBootstrap()();

    expect(app.listen).toHaveBeenCalled();
  });

  it('opens the HTTP server before starting the microservice', async () => {
    const app = fakeApp(jest.fn(() => Promise.resolve()));
    createMock.mockResolvedValue(app);

    await loadBootstrap()();

    expect(app.calls.indexOf('listen')).toBeLessThan(
      app.calls.indexOf('startAllMicroservices'),
    );
  });

  it('does not reject when the message broker refuses the connection', async () => {
    const app = fakeApp(jest.fn(() => Promise.reject(new Error('ECONNREFUSED'))));
    createMock.mockResolvedValue(app);

    await expect(loadBootstrap()()).resolves.toBeUndefined();
    expect(app.listen).toHaveBeenCalled();
  });
});
