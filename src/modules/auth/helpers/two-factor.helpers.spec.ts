import {
  decryptSecret,
  derivedKey,
  encryptSecret,
  isEncryptedSecret,
  keyFromText,
} from './two-factor-secret.cipher';
import {
  claimOnce,
  countAttempt,
  TwoFactorRedisClient,
} from './two-factor-store.helper';

/** Cliente de Redis en memoria con la forma de "redis"@3. */
function fakeRedis() {
  const values = new Map<string, number | string>();
  const ttls = new Map<string, number>();
  const client: TwoFactorRedisClient = {
    incr: (key, cb) => {
      const next = Number(values.get(key) ?? 0) + 1;
      values.set(key, next);
      setImmediate(() => cb(null, next));
    },
    expire: (key, seconds, cb) => {
      ttls.set(key, seconds);
      setImmediate(() => cb(null, 1));
    },
    set: (key, value, _mode, seconds, _flag, cb) => {
      if (values.has(key)) {
        setImmediate(() => cb(null, null));
        return;
      }
      values.set(key, value);
      ttls.set(key, seconds);
      setImmediate(() => cb(null, 'OK'));
    },
  };
  return { client, values, ttls };
}

describe('two-factor-store', () => {
  it('cuenta cada intento aunque lleguen a la vez y fija la caducidad una vez', async () => {
    const { client, ttls } = fakeRedis();
    const results = await Promise.all(
      Array.from({ length: 30 }, () => countAttempt(client, 'k', 900)),
    );
    expect(results.sort((a, b) => a - b)).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 1),
    );
    expect(ttls.get('k')).toBe(900);
  });

  it('claimOnce solo acepta la primera vez', async () => {
    const { client } = fakeRedis();
    const results = await Promise.all([
      claimOnce(client, 'code', 90),
      claimOnce(client, 'code', 90),
      claimOnce(client, 'code', 90),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('two-factor-secret.cipher', () => {
  const key = keyFromText('clave de prueba');
  const other = derivedKey('otro secreto del servidor');

  it('cifra y descifra; cada cifrado es distinto', () => {
    const a = encryptSecret('JBSWY3DPEHPK3PXP', key);
    const b = encryptSecret('JBSWY3DPEHPK3PXP', key);
    expect(isEncryptedSecret(a)).toBe(true);
    expect(a).not.toEqual(b);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(a, [key])).toBe('JBSWY3DPEHPK3PXP');
  });

  it('prueba las claves en orden (clave anterior)', () => {
    const stored = encryptSecret('SECRETO', other);
    expect(decryptSecret(stored, [key, other])).toBe('SECRETO');
  });

  it('falla con una clave que no es', () => {
    const stored = encryptSecret('SECRETO', other);
    expect(() => decryptSecret(stored, [key])).toThrow();
  });

  it('un secreto antiguo sin cifrar se devuelve tal cual', () => {
    expect(isEncryptedSecret('JBSWY3DPEHPK3PXP')).toBe(false);
    expect(decryptSecret('JBSWY3DPEHPK3PXP', [key])).toBe('JBSWY3DPEHPK3PXP');
  });

  it('detecta un cifrado alterado', () => {
    const stored = encryptSecret('SECRETO', key);
    const [v, iv, tag, data] = stored.split(':');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() =>
      decryptSecret([v, iv, tag, flipped.toString('base64')].join(':'), [key]),
    ).toThrow();
  });
});
