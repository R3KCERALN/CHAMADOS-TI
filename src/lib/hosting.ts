type Env = Record<string, string | undefined>;

export function isVercel(env: Env = process.env) {
  return env.APP_HOSTING === 'vercel';
}

// undefined: no per-IP throttle (non-production); null: production without a usable address.
export function loginAddress(headers: Headers, env: Env = process.env): string | null | undefined {
  if (env.APP_ENV !== 'production') return undefined;
  if (!isVercel(env)) return headers.get('x-client-ip');
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
}

// Bearer values must survive HTTP header serialization without trimming or control characters.
export function validCronSecret(secret: string | undefined): secret is string {
  return !!secret && secret.length >= 32 && /^[\x21-\x7e]+$/.test(secret);
}
