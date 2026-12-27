import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from 'crypto';

/**
 * Cifrado del secreto TOTP en la base de datos (AES-256-GCM). Formato:
 * `v1:<iv>:<tag>:<cifrado>`, en base64. Un valor sin el prefijo es un secreto
 * antiguo sin cifrar y se devuelve tal cual.
 */
const PREFIX = 'v1:';

export function isEncryptedSecret(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

/** Clave de 32 bytes a partir de cualquier texto (`TWO_FACTOR_SECRET_KEY`). */
export function keyFromText(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

/**
 * Clave de respaldo cuando no hay `TWO_FACTOR_SECRET_KEY`: derivada de otro
 * secreto del servidor, con un contexto propio.
 */
export function derivedKey(serverSecret: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', serverSecret, '', 'adm-two-factor-secret', 32),
  );
}

export function encryptSecret(secret: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    data.toString('base64'),
  ].join(':');
}

/**
 * Descifra con la primera clave que valga (la actual y las anteriores).
 * Lanza un error si ninguna vale.
 */
export function decryptSecret(stored: string, keys: Buffer[]): string {
  if (!isEncryptedSecret(stored)) return stored;
  const [, iv, tag, data] = stored.split(':');
  for (const key of keys) {
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([
        decipher.update(Buffer.from(data, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      // Se prueba con la siguiente clave
    }
  }
  throw new Error('No se pudo descifrar el secreto del segundo factor');
}
