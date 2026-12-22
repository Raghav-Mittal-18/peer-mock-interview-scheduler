// Initializes a dedicated least-privilege application user for PeerPrep.
const appUser = process.env.MONGO_APP_USER || 'peerprep_app';
const appPassword = process.env.MONGO_APP_PASSWORD;

if (!appPassword) {
  throw new Error('MONGO_APP_PASSWORD is required to initialize MongoDB app user');
}

const targetDb = db.getSiblingDB('peerprep');
targetDb.createUser({
  user: appUser,
  pwd: appPassword,
  roles: [{ role: 'readWrite', db: 'peerprep' }],
});
