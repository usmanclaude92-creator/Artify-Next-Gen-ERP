import { SignJWT } from 'jose';
import { DEV_AUDIENCE, DEV_ISSUER } from '../auth.ts';

export interface DevTokenClaims {
  sub: string;
  email?: string;
  name?: string;
  tenant?: string;
  /** Include the multi-factor claim (default true). */
  mfa?: boolean;
  expiresIn?: string;
}

/** Signs an HS256 token the API accepts when AUTH_DEV_SECRET is set. Development and tests only. */
export async function signDevToken(secret: string, claims: DevTokenClaims): Promise<string> {
  return new SignJWT({ email: claims.email, name: claims.name, tenant: claims.tenant, amr: claims.mfa === false ? ['pwd'] : ['pwd', 'mfa'] })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuer(DEV_ISSUER)
    .setAudience(DEV_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(claims.expiresIn ?? '8h')
    .sign(new TextEncoder().encode(secret));
}
