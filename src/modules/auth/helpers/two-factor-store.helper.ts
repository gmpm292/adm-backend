/**
 * Operaciones atómicas en Redis para el segundo factor. Van directas al
 * cliente porque `cache-manager` solo ofrece get/set, y leer y luego escribir
 * deja pasar varias comprobaciones a la vez (p. ej. varios alias en una sola
 * consulta GraphQL) contando como un único intento.
 */

/** Lo que se usa del cliente "redis"@3 de `cache-manager-redis-store`. */
export interface TwoFactorRedisClient {
  incr(key: string, cb: (err: Error | null, value: number) => void): unknown;
  expire(
    key: string,
    seconds: number,
    cb: (err: Error | null, value: number) => void,
  ): unknown;
  set(
    key: string,
    value: string,
    mode: 'EX',
    seconds: number,
    flag: 'NX',
    cb: (err: Error | null, value: 'OK' | null) => void,
  ): unknown;
}

const call = <T>(
  run: (cb: (err: Error | null, value: T) => void) => unknown,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    run((err, value) => (err ? reject(err) : resolve(value)));
  });

/**
 * Suma un intento y devuelve cuántos lleva. El primero fija la caducidad: el
 * contador dura `ttlSeconds` desde el primer intento fallido.
 */
export async function countAttempt(
  client: TwoFactorRedisClient,
  key: string,
  ttlSeconds: number,
): Promise<number> {
  const attempts = await call<number>((cb) => client.incr(key, cb));
  if (attempts === 1) {
    await call<number>((cb) => client.expire(key, ttlSeconds, cb));
  }
  return attempts;
}

/**
 * Marca la clave si no existía. Devuelve false si ya estaba: sirve para que
 * un código ya usado no valga una segunda vez.
 */
export async function claimOnce(
  client: TwoFactorRedisClient,
  key: string,
  ttlSeconds: number,
): Promise<boolean> {
  const result = await call<'OK' | null>((cb) =>
    client.set(key, '1', 'EX', ttlSeconds, 'NX', cb),
  );
  return result === 'OK';
}
