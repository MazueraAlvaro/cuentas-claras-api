import {
  generateLinkCode,
  hashLinkCode,
  LINK_CODE_ALPHABET,
  normalizeBotUsername,
  normalizeLinkCode,
} from './channel-link.util';

describe('generateLinkCode', () => {
  it('uses the base32 alphabet without 0, O, 1 and I', () => {
    expect(LINK_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
  });

  it('returns ten characters, all from the alphabet', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateLinkCode()).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    }
  });

  it('does not repeat itself over a thousand calls', () => {
    const codes = new Set(Array.from({ length: 1000 }, generateLinkCode));

    expect(codes.size).toBe(1000);
  });
});

describe('normalizeLinkCode', () => {
  it.each([
    ['48291-37kdp', '4829137KDP'],
    [' abcde fghjk\n', 'ABCDEFGHJK'],
    ['ABCDEFGHJK', 'ABCDEFGHJK'],
  ])('turns %j into %s', (raw, expected) => {
    expect(normalizeLinkCode(raw)).toBe(expected);
  });
});

describe('hashLinkCode', () => {
  it('is the SHA-256 of the code in hexadecimal', () => {
    // Known vector: SHA-256("abc").
    expect(hashLinkCode('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hashLinkCode('ABCDEFGHJK')).toBe(hashLinkCode('ABCDEFGHJK'));
    expect(hashLinkCode('ABCDEFGHJK')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('normalizeBotUsername', () => {
  it.each([
    'cuentas_bot',
    '@cuentas_bot',
    ' t.me/cuentas_bot/ ',
    'https://t.me/cuentas_bot',
  ])('reduces %j to the bare username', (raw) => {
    expect(normalizeBotUsername(raw)).toBe('cuentas_bot');
  });

  // Nothing to complain about here: the caller says it is not set.
  it.each(['', '  ', ' @ '])('leaves %j empty', (raw) => {
    expect(normalizeBotUsername(raw)).toBe('');
  });

  it.each([
    '@ x_bot',
    '"cuentas_bot"',
    "'cuentas_bot'",
    'telegram.me/cuentas_bot',
    'tg://resolve?domain=cuentas_bot',
    'https://t.me/cuentas_bot?start=abc',
    'cuentas bot',
  ])('refuses %j, naming the variable and the value', (raw) => {
    expect(() => normalizeBotUsername(raw)).toThrow(
      /TELEGRAM_BOT_USERNAME.*letters, digits and underscores/,
    );
    expect(() => normalizeBotUsername(raw)).toThrow(JSON.stringify(raw));
  });
});
