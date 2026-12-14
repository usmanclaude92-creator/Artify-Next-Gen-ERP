import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform(v => v === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    /** postgres://user:pass@host:5432/db for PostgreSQL, or pglite://memory | pglite://./.data/dev for the embedded database. */
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    AUTO_MIGRATE: bool.default(false),
    /** OIDC identity provider (any standards-compliant one: Keycloak, Auth0, Supabase Auth, Entra ID...). */
    OIDC_ISSUER: z.string().optional(),
    OIDC_AUDIENCE: z.string().optional(),
    OIDC_JWKS_URI: z.url().optional(),
    /** Local development and tests only: sign and verify HS256 tokens with this shared secret. Refused in production. */
    AUTH_DEV_SECRET: z.string().min(16).optional(),
    /** Require a multi-factor sign-in (aal2, or an amr entry such as totp or mfa). Defaults to true in production. */
    REQUIRE_MFA: bool.optional(),
    /** Tenant used when the token carries no `tenant` claim (single-tenant deployments). */
    TENANT_CODE: z.string().min(1).default('demo'),
    CORS_ORIGINS: z.string().default('').transform(v => v.split(',').map(s => s.trim()).filter(Boolean))
  })
  .superRefine((env, ctx) => {
    const oidc = env.OIDC_ISSUER && env.OIDC_AUDIENCE && env.OIDC_JWKS_URI;
    if (env.NODE_ENV === 'production') {
      if (!oidc) ctx.addIssue({ code: 'custom', message: 'Production needs OIDC_ISSUER, OIDC_AUDIENCE and OIDC_JWKS_URI.' });
      if (env.AUTH_DEV_SECRET) ctx.addIssue({ code: 'custom', message: 'AUTH_DEV_SECRET must not be set in production.' });
    } else if (!oidc && !env.AUTH_DEV_SECRET) {
      ctx.addIssue({ code: 'custom', message: 'Set the OIDC_* variables or AUTH_DEV_SECRET (development only).' });
    }
  });

export type Config = Omit<z.output<typeof schema>, 'REQUIRE_MFA'> & { REQUIRE_MFA: boolean };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map(i => `  - ${i.path.join('.') || 'config'}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${detail}`);
  }
  return { ...parsed.data, REQUIRE_MFA: parsed.data.REQUIRE_MFA ?? parsed.data.NODE_ENV === 'production' };
}
