import { DEMO_USERS } from '../db/seed.ts';
import { signDevToken } from './tokens.ts';

// Usage: AUTH_DEV_SECRET=... npm run dev-token -w @artify/api -- demo-cfo
if (process.env.NODE_ENV === 'production') {
  console.error('Development tokens are disabled in production.');
  process.exit(1);
}
const secret = process.env.AUTH_DEV_SECRET;
const subject = process.argv[2] ?? 'demo-cfo';
const user = DEMO_USERS.find(u => u.subject === subject);
if (!secret || !user) {
  console.error(`Set AUTH_DEV_SECRET and pass one of: ${DEMO_USERS.map(u => u.subject).join(', ')}`);
  process.exit(1);
}
console.log(await signDevToken(secret, { sub: user.subject, email: user.email, name: user.fullName }));
