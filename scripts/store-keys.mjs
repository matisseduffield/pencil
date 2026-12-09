// Puts the App Store Connect and Google Play keys into the Worker as secrets, for the dashboard's download numbers.
// Run it yourself, from the pencil folder, in a terminal where wrangler is signed in:
//   node scripts/store-keys.mjs
// It asks for each value and for where the two key files are, reads them, and hands them straight to
// `wrangler secret put`. Nothing is printed, saved or sent anywhere else. Press Enter to skip a store.
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = async q => (await rl.question(q)).trim().replace(/^"(.*)"$/, '$1');
const put = (name, value) => {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const r = spawnSync(npx, ['--yes', 'wrangler@4', 'secret', 'put', name, '--config', 'worker/wrangler.toml'], { input: value, stdio: ['pipe', 'inherit', 'inherit'], shell: process.platform === 'win32' });
  if (r.status !== 0) { console.log(`Could not set ${name}.`); process.exit(1); }
};

console.log('App Store Connect (Users and Access > Integrations > Team Keys, a key with the Sales role).');
const p8 = await ask('  Path to the downloaded AuthKey_XXXX.p8 file (Enter to skip): ');
if (p8) {
  const key = fs.readFileSync(p8, 'utf8');
  if (!key.includes('PRIVATE KEY')) { console.log('That file is not a .p8 key.'); process.exit(1); }
  const keyId = await ask('  Key ID: ');
  const issuer = await ask('  Issuer ID: ');
  const vendor = await ask('  Vendor number (Payments and Financial Reports, top left): ');
  put('ASC_KEY', key); put('ASC_KEY_ID', keyId); put('ASC_ISSUER', issuer); put('ASC_VENDOR', vendor);
}
console.log('Google Play (a Google Cloud service account added in Play Console > Users and permissions).');
const json = await ask('  Path to the service account .json key file (Enter to skip): ');
if (json) {
  const sa = fs.readFileSync(json, 'utf8');
  if (!JSON.parse(sa).private_key) { console.log('That file is not a service account key.'); process.exit(1); }
  const bucket = await ask('  Cloud Storage URI from Play Console > Download reports > Statistics (gs://pubsite_prod_rev_...): ');
  put('PLAY_KEY', sa); put('PLAY_BUCKET', bucket);
}
rl.close();
console.log('Done. Open icant.golf/admin and press Refresh. You can now delete the downloaded key files.');
