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
