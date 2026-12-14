import { createRemoteJWKSet, jwtVerify, errors as joseErrors, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { Config } from './config.ts';
import { unauthorized } from './errors.ts';

/** What we take from a verified token. Everything else (roles, limits, companies) comes from our own database. */
export interface Identity {
  subject: string;
  email?: string;
  name?: string;
  /** Tenant code from the `tenant` claim, if the identity provider sets one. */
  tenant?: string;
  mfa: boolean;
  /** When the access token expires (seconds since the epoch). Every accepted token has one. */
  expiresAt: number;
}

export type TokenVerifier = (token: string) => Promise<Identity>;

export const DEV_ISSUER = 'artify-dev';
export const DEV_AUDIENCE = 'artify-api';

/** Signature algorithms accepted from the identity provider. Never `none` and never HS256, so a token cannot be forged with a public key. */
export const OIDC_ALGORITHMS = ['ES256', 'RS256', 'EdDSA'];

/** Authentication methods that count as a second factor in Supabase's `amr` list (password and magic link do not). */
const SECOND_FACTOR_METHODS = new Set(['totp', 'webauthn', 'mfa']);

/**
 * Whether the sign-in used a second factor. Accepts the plain `mfa` marker, Supabase's `aal2` assurance level and
 * Supabase's `amr` entries, which are objects such as `{ method: 'totp', timestamp }`.
 */
export function hasSecondFactor(payload: JWTPayload): boolean {
  if (payload.aal === 'aal2') return true;
  const amr = Array.isArray(payload.amr) ? (payload.amr as unknown[]) : [];
  return amr.some(entry => {
    const method = typeof entry === 'string' ? entry : (entry as { method?: unknown } | null)?.method;
    return typeof method === 'string' && SECOND_FACTOR_METHODS.has(method);
  });
}

/**
 * `keys` replaces the remote key set; tests use it to verify provider-shaped tokens without a network.
 */
export function createTokenVerifier(config: Config, options: { keys?: JWTVerifyGetKey } = {}): TokenVerifier {
  const jwks = options.keys ?? (config.OIDC_JWKS_URI ? createRemoteJWKSet(new URL(config.OIDC_JWKS_URI)) : null);
  const devKey = config.AUTH_DEV_SECRET ? new TextEncoder().encode(config.AUTH_DEV_SECRET) : null;

  const verify = async (token: string): Promise<JWTPayload> => {
    if (jwks && config.OIDC_ISSUER && config.OIDC_AUDIENCE) {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: config.OIDC_ISSUER,
        audience: config.OIDC_AUDIENCE,
        algorithms: OIDC_ALGORITHMS,
        requiredClaims: ['exp', 'sub'],
        clockTolerance: 5
      });
      return payload;
    }
    if (devKey) {
      const { payload } = await jwtVerify(token, devKey, { algorithms: ['HS256'], issuer: DEV_ISSUER, audience: DEV_AUDIENCE, requiredClaims: ['exp', 'sub'] });
      return payload;
    }
    throw new Error('No token verifier configured');
  };

  return async token => {
    let payload: JWTPayload;
    try {
      payload = await verify(token);
    } catch (error) {
      const expired = error instanceof joseErrors.JWTExpired;
      throw unauthorized(expired ? 'token_expired' : 'invalid_token', expired ? 'The access token has expired' : 'The access token is not valid');
    }
    if (!payload.sub || typeof payload.exp !== 'number') throw unauthorized('invalid_token', 'The access token has no subject or expiry');
    // Supabase also issues `anon` and `service_role` tokens; only a signed-in user's token may reach the API.
    if (payload.role !== undefined && payload.role !== 'authenticated') throw unauthorized('invalid_token', 'The access token is not a user token');
    const mfa = hasSecondFactor(payload);
    if (config.REQUIRE_MFA && !mfa) throw unauthorized('mfa_required', 'Multi-factor sign-in is required');
    // `app_metadata` is writable only by the provider's administrators; `user_metadata` is editable by the user and is never trusted.
    const appMetadata = payload.app_metadata as { tenant?: unknown } | undefined;
    const tenant = typeof payload.tenant === 'string' ? payload.tenant : typeof appMetadata?.tenant === 'string' ? appMetadata.tenant : undefined;
    return {
      subject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      name: typeof payload.name === 'string' ? payload.name : undefined,
      tenant,
      mfa,
      expiresAt: payload.exp
    };
  };
}
