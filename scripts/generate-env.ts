import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const envPath = path.resolve(process.cwd(), '.env');

if (fs.existsSync(envPath)) {
  console.error('.env already exists. Remove or back it up manually before regenerating.');
  process.exit(1);
}

const hex = (bytes = 48) => crypto.randomBytes(bytes).toString('hex');
const pass = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');

const contents = [
  'NODE_ENV=development',
  'PORT=3000',
  'APP_URL=http://localhost:3000',
  'CORS_ORIGINS=http://localhost:3000,http://localhost:5173',
  `MONGO_ROOT_USER=root_admin`,
  `MONGO_ROOT_PASSWORD=${pass(24)}`,
  `MONGO_APP_USER=peerprep_app`,
  `MONGO_APP_PASSWORD=${pass(24)}`,
  'MONGODB_URI=',
  `JWT_ACCESS_SECRET=${hex(48)}`,
  `JWT_REFRESH_SECRET=${hex(48)}`,
  'JWT_ISSUER=peerprep-api',
  'JWT_AUDIENCE=peerprep-web',
  'ACCESS_TOKEN_TTL_MIN=15',
  'REFRESH_TOKEN_TTL_DAYS=7',
  'SMTP_HOST=',
  'SMTP_PORT=1025',
  'SMTP_FROM=PeerPrep <no-reply@peerprep.local>',
  'ADMIN_NAME=Platform Admin',
  'ADMIN_EMAIL=admin@peerprep.local',
  `ADMIN_PASSWORD=Aa1!${pass(18)}`,
  'VITE_API_BASE_URL=/api',
  '',
].join('\n');

fs.writeFileSync(envPath, contents, { mode: 0o600 });
console.log('Generated strong development secrets in .env (mode 0600). Do not commit this file.');
