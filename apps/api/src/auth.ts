import { createRemoteJWKSet, jwtVerify, errors as joseErrors, type JWTPayload } from 'jose';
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
}

export type TokenVerifier = (token: string) => Promise<Identity>;

export const DEV_ISSUER = 'artify-dev';
export const DEV_AUDIENCE = 'artify-api';

export function createTokenVerifier(config: Config): TokenVerifier {
  const jwks = config.OIDC_JWKS_URI ? createRemoteJWKSet(new URL(config.OIDC_JWKS_URI)) : null;
  const devKey = config.AUTH_DEV_SECRET ? new TextEncoder().encode(config.AUTH_DEV_SECRET) : null;

  const verify = async (token: string): Promise<JWTPayload> => {
    if (jwks && config.OIDC_ISSUER && config.OIDC_AUDIENCE) {
      const { payload } = await jwtVerify(token, jwks, { issuer: config.OIDC_ISSUER, audience: config.OIDC_AUDIENCE });
      return payload;
    }
    if (devKey) {
      const { payload } = await jwtVerify(token, devKey, { algorithms: ['HS256'], issuer: DEV_ISSUER, audience: DEV_AUDIENCE });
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
    if (!payload.sub) throw unauthorized('invalid_token', 'The access token has no subject');
    const amr = Array.isArray(payload.amr) ? (payload.amr as unknown[]) : [];
    const mfa = amr.includes('mfa');
    if (config.REQUIRE_MFA && !mfa) throw unauthorized('mfa_required', 'Multi-factor sign-in is required');
    return {
      subject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      name: typeof payload.name === 'string' ? payload.name : undefined,
      tenant: typeof payload.tenant === 'string' ? payload.tenant : undefined,
      mfa
    };
  };
}
