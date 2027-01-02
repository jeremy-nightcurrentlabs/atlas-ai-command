// The certificate the door shows to browsers, so that people on a plain home network are encrypted too.
//
//   - Atlas makes it itself and signs it itself. No company vouches for it, because none can vouch for an address
//     such as 192.168.0.20. A browser therefore asks each person once whether to go on. After that the line is
//     encrypted like any https page.
//   - The key is made on this PC, stays in one private file in the data folder and is never sent anywhere.
//   - A certificate is for one address. The same one is used until it nears its end, so that browsers do not ask again.
//
// Node.js makes keys and signatures but has no way to write a certificate, so the few fields one needs are written here
// in their fixed form (X.509 in DER, RFC 5280). What encrypts the line is the TLS built into Node.js.
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import { APP_NAME } from './app.ts';
import { writeFileAtomic } from './paths.ts';

const DAY = 86_400_000;
const DAYS = 800;                 // Apple's devices refuse certificates that are good for more than 825 days
const RENEW = 30 * DAY;
const KEPT = 8;                   // addresses change now and then, and may come back

export type DoorCert = { key: string; cert: string; fingerprint: string };
type Kept = { key: string; certs: Record<string, string> };

// ---------- the parts of a certificate
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts), n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const list = (...parts: Buffer[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const bytes = (b: Buffer) => der(0x04, b);
const TRUE = der(0x01, Buffer.from([0xff]));
const time = (ms: number) => der(0x17, Buffer.from(new Date(ms).toISOString().replace(/^\d\d|[-:T]|\.\d+/g, '')));
const ECDSA_SHA256 = list(oid('2a8648ce3d040302'));

/** A certificate for one IPv4 address, signed with its own key. */
export function makeCert(key: crypto.KeyObject, address: string, now = Date.now()): string {
  const ip = Buffer.from(address.split('.').map(Number));
  const serial = crypto.randomBytes(16); serial[0] = (serial[0] & 0x7f) | 0x40;      // positive, and never shorter than it looks
  const name = list(der(0x31, list(oid('550403'), der(0x0c, Buffer.from(APP_NAME)))));
  const more = list(
    list(oid('551d13'), TRUE, bytes(list())),                                        // it can not vouch for others
    list(oid('551d0f'), TRUE, bytes(der(0x03, Buffer.from([7, 0x80])))),             // for signing
    list(oid('551d25'), bytes(list(oid('2b06010505070301')))),                       // for a server
    list(oid('551d11'), bytes(list(der(0x87, ip)))),                                 // for this address
  );
  const said = list(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ECDSA_SHA256, name, list(time(now - DAY), time(now + DAYS * DAY)), name,
    crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }), der(0xa3, more));
  const whole = list(said, ECDSA_SHA256, der(0x03, Buffer.from([0]), crypto.sign('sha256', said, key)));
  return `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').replace(/.{64}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----\n`;
}

/** Is this one for that address and that key, and good for a while longer? */
function fits(pem: unknown, key: crypto.KeyObject, address: string): boolean {
  try {
    const c = new crypto.X509Certificate(pem as string);
    return c.checkIP(address) === address && c.checkPrivateKey(key) && c.validFromDate.getTime() <= Date.now() && c.validToDate.getTime() - Date.now() > RENEW;
  } catch { return false; }
}

/** The certificate for an address: the one kept in `file`, or a new one. Throws when it can not be kept. */
export function doorCert(file: string, address: string): DoorCert {
  let kept: Kept | null = null, key: crypto.KeyObject | null = null;
  try { kept = JSON.parse(fs.readFileSync(file, 'utf8')); key = crypto.createPrivateKey(kept!.key); if (key.asymmetricKeyType !== 'ec') key = null; } catch { /* none yet, or not readable: made new */ }
  if (!kept || !key) { key = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey; kept = { key: key.export({ type: 'pkcs8', format: 'pem' }) as string, certs: {} }; }
  if (!kept.certs || typeof kept.certs !== 'object') kept.certs = {};
  if (!fits(kept.certs[address], key, address)) {
    const others = Object.entries(kept.certs).filter(([a]) => a !== address).slice(-(KEPT - 1));
    kept.certs = { ...Object.fromEntries(others), [address]: makeCert(key, address) };
    writeFileAtomic(file, JSON.stringify(kept));
  }
  const cert = kept.certs[address];
  return { key: kept.key, cert, fingerprint: new crypto.X509Certificate(cert).fingerprint256 };
}
