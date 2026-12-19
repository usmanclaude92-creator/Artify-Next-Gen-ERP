// Neon infrastructure for the dev branch (docs/operations/neon-function.md). Build first: npm run build:function -w @artify/api (writes deploy/neon-fn/index.mjs, committed so it can be deployed without a build)
// Deploy with: neon deploy --env <file with AFE_DATABASE_URL, OIDC_*, CORS_ORIGINS>
import { defineConfig } from '@neon/config/v1';

export default defineConfig({
  functions: {
    afeapi: {
      name: 'AFE API',
      source: './deploy/neon-fn',
      bundler: 'none',
      env: {
        AFE_DATABASE_URL: { value: process.env.AFE_DATABASE_URL, required: true },
        OIDC_ISSUER: { value: process.env.OIDC_ISSUER, required: true },
        OIDC_AUDIENCE: { value: process.env.OIDC_AUDIENCE, required: true },
        OIDC_JWKS_URI: { value: process.env.OIDC_JWKS_URI, required: true },
        CORS_ORIGINS: { value: process.env.CORS_ORIGINS, required: true },
        NODE_ENV: 'production',
        REQUIRE_MFA: 'false',
        TENANT_CODE: 'demo',
        TRUST_PROXY: '1'
      }
    }
  }
});
