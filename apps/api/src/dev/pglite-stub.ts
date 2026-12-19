// Stands in for the embedded database in the Neon Function bundle, which only ever talks to hosted PostgreSQL.
const unavailable = () => {
  throw new Error('The embedded database is not available in this build; use a postgres:// DATABASE_URL.');
};
export const PGlite = unavailable;
export const drizzle = unavailable;
export const migrate = unavailable;
