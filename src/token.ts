import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Factory } from './config.ts';

const BYTES = 32;
const TOKEN = /^[\w-]{43}$/;

/**
 * The token that changes to projects on the dashboard need: they decide what unattended agents do on
 * this machine, and everyone on the LAN can open the dashboard. Created on the first start and kept,
 * so browsers that know it stay authorized. Without a usable file there is a new one, never none.
 */
export const accessToken = ({ token: file }: Pick<Factory, 'token'>): string => {
  const saved = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (TOKEN.test(saved)) {
    chmodSync(file, 0o600);
    return saved;
  }
  const token = randomBytes(BYTES).toString('base64url');
  writeFileSync(`${file}.tmp`, `${token}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return token;
};

/** Hashed first, because the constant-time comparison needs equal lengths. */
const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

export const isToken = (given: string | string[] | undefined, token: string): boolean =>
  typeof given === 'string' && timingSafeEqual(digest(given), digest(token));
