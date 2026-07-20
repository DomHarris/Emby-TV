import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(() => {
  process.env.EMBY_GUIDE_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
});

describe('encrypted secret storage', () => {
  it('round-trips without placing plaintext in the stored value', async () => {
    const { decryptSecret, encryptSecret, isEncryptedSecret } = await import('../src/security/secrets.js');
    const plaintext = 'admin-key-that-must-not-be-stored';
    const encrypted = encryptSecret(plaintext, 'http://emby:8096');

    expect(isEncryptedSecret(encrypted)).toBe(true);
    expect(encrypted).not.toContain(plaintext);
    expect(decryptSecret(encrypted, 'http://emby:8096')).toBe(plaintext);
  });

  it('rejects ciphertext moved to another server context', async () => {
    const { decryptSecret, encryptSecret } = await import('../src/security/secrets.js');
    const encrypted = encryptSecret('admin-key', 'http://emby:8096');

    expect(() => decryptSecret(encrypted, 'http://other-server:8096')).toThrow(
      'could not be decrypted',
    );
  });
});
