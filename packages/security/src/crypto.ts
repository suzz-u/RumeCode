import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const FORMAT_VERSION = 'v1';

export class SecretFormatError extends Error {
  constructor(message = 'The encrypted value is malformed') {
    super(message);
    this.name = 'SecretFormatError';
  }
}

function ensureDir(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

function readKeyFile(filePath: string): Buffer | null {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing to use a symlink for secret file: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Secret path is not a regular file: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  const key = Buffer.from(raw, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(`Expected a ${KEY_BYTES}-byte base64 key in ${filePath}`);
  }
  return key;
}

export function loadOrCreateMasterKey(filePath: string): Buffer {
  const existing = readKeyFile(filePath);
  if (existing) {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // chmod can fail on read-only bind mounts; the file mode is only a hardening layer.
    }
    return existing;
  }

  ensureDir(path.dirname(filePath));
  const key = randomBytes(KEY_BYTES);
  try {
    fs.writeFileSync(filePath, `${key.toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const raced = readKeyFile(filePath);
    if (!raced) throw new Error(`Failed to create master key: ${filePath}`);
    return raced;
  }
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Keep going; the secret is still separated from the database.
  }
  return key;
}

export function loadOrCreateRunnerToken(filePath: string): string {
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to use a symlink for runner token: ${filePath}`);
    }
    const token = fs.readFileSync(filePath, 'utf8').trim();
    if (token.length >= 32) return token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  ensureDir(path.dirname(filePath));
  const token = randomBytes(48).toString('base64url');
  try {
    fs.writeFileSync(filePath, `${token}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = fs.readFileSync(filePath, 'utf8').trim();
    if (existing.length < 32) throw new Error('Existing runner token is too short');
    return existing;
  }
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best effort only.
  }
  return token;
}

export function encryptString(masterKey: Buffer, plaintext: string): string {
  if (masterKey.length !== KEY_BYTES) throw new SecretFormatError('Invalid master key length');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    FORMAT_VERSION,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptString(masterKey: Buffer, payload: string): string {
  if (masterKey.length !== KEY_BYTES) throw new SecretFormatError('Invalid master key length');
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) throw new SecretFormatError();
  const [, ivPart, tagPart, dataPart] = parts;
  try {
    const iv = Buffer.from(ivPart!, 'base64url');
    const tag = Buffer.from(tagPart!, 'base64url');
    const data = Buffer.from(dataPart!, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== 16) throw new SecretFormatError();
    const decipher = createDecipheriv('aes-256-gcm', masterKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof SecretFormatError) throw error;
    throw new SecretFormatError('The encrypted value could not be decrypted');
  }
}

export function encryptJson(masterKey: Buffer, value: unknown): string {
  return encryptString(masterKey, JSON.stringify(value));
}

export function decryptJson<T>(masterKey: Buffer, payload: string): T {
  return JSON.parse(decryptString(masterKey, payload)) as T;
}

export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function constantTimeEqual(left: string, right: string): boolean {
  const leftHash = createHash('sha256').update(left).digest();
  const rightHash = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}
