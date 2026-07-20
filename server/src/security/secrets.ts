import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config } from '../config.js';

const ALGORITHM = 'aes-256-gcm';
const PREFIX = 'enc:v1';
const DOCKER_SECRET_PATH = '/run/secrets/emby_guide_master_key';
const AAD_PREFIX = 'emby-guide:emby-api-key:v1:';
let masterKey: Buffer | null = null;

function parseMasterKey(raw: string, source: string): Buffer {
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new Error(`Emby Guide encryption key in ${source} is not valid base64`);
  }
  const key = Buffer.from(trimmed, 'base64');
  if (key.length !== 32) {
    throw new Error(`Emby Guide encryption key in ${source} must decode to exactly 32 bytes`);
  }
  return key;
}

function keyFromFile(path: string): Buffer {
  try {
    return parseMasterKey(readFileSync(path, 'utf8'), path);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Emby Guide encryption key')) throw err;
    throw new Error(`Unable to read the Emby Guide encryption key at ${path}`, { cause: err });
  }
}

function persistentMasterKeyFile(path: string): Buffer {
  path = resolve(path);
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path)) {
    const encoded = `${randomBytes(32).toString('base64')}\n`;
    try {
      writeFileSync(path, encoded, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    } catch (err) {
      // A second process may have created the key between existsSync and the
      // exclusive write. If it still does not exist, surface the real error.
      if (!existsSync(path)) throw err;
    }
  }
  try {
    chmodSync(path, 0o600);
  } catch {
    // Some mounted filesystems do not expose POSIX modes.
  }
  return keyFromFile(path);
}

function localMasterKey(): Buffer {
  return persistentMasterKeyFile(
    resolve(dirname(resolve(config.dbPath)), '.emby-guide-master-key'),
  );
}

function getMasterKey(): Buffer {
  if (masterKey) return masterKey;

  const configuredFile = process.env.EMBY_GUIDE_MASTER_KEY_FILE?.trim();
  if (configuredFile) {
    // A writable path is generated on first boot. Existing read-only Docker
    // secrets continue to be read unchanged.
    masterKey = persistentMasterKeyFile(configuredFile);
  } else if (existsSync(DOCKER_SECRET_PATH)) {
    masterKey = keyFromFile(DOCKER_SECRET_PATH);
  } else if (process.env.EMBY_GUIDE_MASTER_KEY?.trim()) {
    masterKey = parseMasterKey(process.env.EMBY_GUIDE_MASTER_KEY, 'EMBY_GUIDE_MASTER_KEY');
  } else {
    masterKey = localMasterKey();
  }
  return masterKey;
}

function aad(context: string): Buffer {
  return Buffer.from(`${AAD_PREFIX}${context}`, 'utf8');
}

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(`${PREFIX}:`);
}

export function encryptSecret(plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getMasterKey(), iv, { authTagLength: 16 });
  cipher.setAAD(aad(context));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
}

export function decryptSecret(value: string, context: string): string {
  const parts = value.split(':');
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== PREFIX) {
    throw new Error('Stored value is not an encrypted Emby Guide secret');
  }

  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const ciphertext = Buffer.from(parts[4], 'base64');
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid encrypted value');
    const decipher = createDecipheriv(ALGORITHM, getMasterKey(), iv, { authTagLength: 16 });
    decipher.setAAD(aad(context));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (err) {
    throw new Error(
      'The saved Emby admin key could not be decrypted. Restore the installation master key or register the server again.',
      { cause: err },
    );
  }
}
