// Generates the VAPID key pair used to send push notifications.
// Run once:  node scripts/generate-vapid-keys.mjs
// - VAPID_PUBLIC_KEY  -> paste into wrangler.toml [vars]
// - VAPID_PRIVATE_KEY -> store as a secret:  npx wrangler secret put VAPID_PRIVATE_KEY
// Never commit the private key. If you regenerate keys, everyone must turn notifications on again.

const b64u = (buf) => Buffer.from(buf).toString('base64url');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));

console.log('VAPID_PUBLIC_KEY=' + b64u(rawPublic));
console.log('VAPID_PRIVATE_KEY=' + jwk.d);
