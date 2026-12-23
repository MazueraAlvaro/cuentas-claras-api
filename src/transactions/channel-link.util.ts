import { createHash, randomInt } from 'crypto';

// Base32 without 0, O, 1 and I: a person has to be able to type the code.
export const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const LINK_CODE_LENGTH = 10;

export function generateLinkCode(): string {
  // randomInt is cryptographically secure and has no modulo bias.
  return Array.from(
    { length: LINK_CODE_LENGTH },
    () => LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)],
  ).join('');
}

// People type the code however it comes out: lowercase, grouped, spaced.
export function normalizeLinkCode(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase();
}

// SHA-256 and not bcrypt: redemption has to look the code up by its hash.
export function hashLinkCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

// Reduces what someone would plausibly paste (@name, t.me/name, stray spaces)
// to the bare username a t.me link needs.
// Anything else left over would only fail inside Telegram, so it is refused.
// Empty is let through for the caller to report as not set.
export function normalizeBotUsername(raw: string): string {
  const username = raw
    .trim()
    .replace(/^(https?:\/\/)?t\.me\//i, '')
    .replace(/^@/, '')
    .replace(/\/$/, '');

  if (username && !/^\w+$/.test(username)) {
    throw new Error(
      `TELEGRAM_BOT_USERNAME is not a bot username: ${JSON.stringify(raw)} must come down to letters, digits and underscores only`,
    );
  }
  return username;
}
