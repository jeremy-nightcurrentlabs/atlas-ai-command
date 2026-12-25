// The sealed line: everything two PCs in a pool say to each other is encrypted by Atlas itself,
// whatever network is underneath (Tailscale, a VPN, plain home Wi-Fi).
//
//   - It is ordinary TLS 1.2 as built into Node.js, with a shared secret in place of certificates
//     (TLS-PSK). Nothing here is home-made, and no package is added.
//   - The secret is one both sides already hold and never send: the invitation code while joining,
//     the sign-in key afterwards. The door keeps only a fingerprint of each, so the secret of a line
//     is made from that fingerprint, and the joining PC makes the same fingerprint from what it holds.
//   - Whoever does not hold the code or the key can neither read the line nor stand in for the other
//     PC: the handshake fails for them. A fresh key agreement is made for every connection
//     (ECDHE), so a secret that leaks later does not open what was said earlier.
//   - The door takes sealed and plain connections on the same port. A browser cannot hold such a secret.
//     It speaks plain http, or https with the certificate Atlas made for it (door-cert.ts) where the owner
//     turned that on. Such a line is encrypted, but it proves nothing about who calls: it never counts as sealed.
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';

/** Only ciphers that agree a fresh key for each connection and check every piece. */
const CIPHERS = 'ECDHE-PSK-CHACHA20-POLY1305:ECDHE-PSK-AES256-GCM-SHA384';
const TLS = { ciphers: CIPHERS, minVersion: 'TLSv1.2' as const, maxVersion: 'TLSv1.2' as const };
/** For browsers, where there is a certificate. The ciphers of linked PCs stay first. */
const WITH_CERT = { ciphers: `${CIPHERS}:TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-ECDSA-AES128-GCM-SHA256`, minVersion: 'TLSv1.2' as const, maxVersion: 'TLSv1.3' as const };
const FIRST_MS = 15_000;          // how long a new connection may take to say anything, and a handshake to finish

export type Seal = { identity: string; psk: Buffer };
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const mac = (print: string, what: string) => crypto.createHmac('sha256', Buffer.from(print, 'hex')).update(what).digest();

/** An invitation code as the door reads it: capitals and digits in groups of four. */
export const tidyCode = (v: unknown) => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-') : '');
/** The secret of a line, from the fingerprint the door keeps of a code or a key. The name tells the door which one; it gives nothing away. */
export function sealOf(print: string): Seal { return { identity: mac(print, 'atlas sealed line: name').toString('hex').slice(0, 32), psk: mac(print, 'atlas sealed line: secret') }; }
/** The same, made by the side that holds the code or the key itself. */
export const sealFromKey = (key: string) => sealOf(sha(key));
export const sealFromCode = (code: string) => sealOf(sha(tidyCode(code)));
/** Lines whose caller proved to hold the secret. Written down once the handshake is done, before anything is read from it. */
const proven = new WeakSet<object>();
/** Did this request arrive over a sealed line? A browser on https did not. */
export const isSealed = (req: http.IncomingMessage) => proven.has(req.socket);
/** Did this request arrive encrypted, as a browser on https or over a sealed line? */
export const isEncrypted = (req: http.IncomingMessage) => (req.socket as tls.TLSSocket).encrypted === true;

/**
 * Makes an http server take sealed connections as well as plain ones, on the same port. `secret` finds the
 * secret for the name a caller gives, or null. `cert` gives the certificate for browsers, where https is offered. Returns what ends the connections that have not said anything yet.
 */
export function takeSealed(server: http.Server, secret: (identity: string) => Buffer | null, cert: () => { key: string; cert: string } | null = () => null): () => void {
  const plain = server.listeners('connection') as ((s: net.Socket) => void)[];
  server.removeAllListeners('connection');
  const waiting = new Set<net.Socket>();
  server.on('connection', (sock: net.Socket) => {
    waiting.add(sock);
    const gone = () => { waiting.delete(sock); };
    sock.setTimeout(FIRST_MS, () => sock.destroy());
    sock.once('close', gone); sock.on('error', () => { /* it closes by itself */ });
    sock.once('readable', () => {
      const first = sock.read(1) as Buffer | null;
      gone(); sock.setTimeout(0);
      if (!first) return void sock.destroy();
      sock.unshift(first);
      // A TLS connection begins with the byte 22; a plain http request begins with a letter.
      if (first[0] !== 0x16) { for (const l of plain) l.call(server, sock); return; }
      const own = cert();
      const sealed = new tls.TLSSocket(sock, { isServer: true, ...(own ? { ...WITH_CERT, key: own.key, cert: own.cert } : TLS), pskCallback: (_s: unknown, identity: string) => (typeof identity === 'string' && /^[0-9a-f]{32}$/.test(identity) ? secret(identity) : null) } as tls.TLSSocketOptions);
      const slow = setTimeout(() => sealed.destroy(), FIRST_MS);
      sealed.once('secure', () => { clearTimeout(slow); if (/-PSK-/.test(sealed.getCipher()?.name ?? '')) proven.add(sealed); }); sealed.once('close', () => clearTimeout(slow));
      sealed.on('error', () => { clearTimeout(slow); sealed.destroy(); });      // a wrong secret: the line simply ends
      for (const l of plain) l.call(server, sealed as unknown as net.Socket);
    });
  });
  return () => { for (const s of waiting) s.destroy(); waiting.clear(); };
}

/**
 * A sealed line that stays open and carries whatever both ends say, for work that is not a question and an answer.
 * It begins as a request that asks the door for it, so it goes through the same sign-in as everything else.
 */
export function sealedLine(url: string, o: { headers?: Record<string, string>; kind: string; signal?: AbortSignal; seal: Seal; ms?: number }): Promise<tls.TLSSocket> {
  const u = new URL(url);
  lineTest.sent?.(url);
  return new Promise((ok, no) => {
    const connect = () => tls.connect({ host: u.hostname, port: Number(u.port) || 80, ...TLS, pskCallback: () => o.seal, checkServerIdentity: () => undefined });
    const rq = http.request({ host: u.hostname, port: Number(u.port) || 80, path: u.pathname + u.search, method: 'GET', headers: { ...o.headers, Connection: 'Upgrade', Upgrade: o.kind }, signal: o.signal, createConnection: connect as any });
    const slow = setTimeout(() => rq.destroy(new Error('no answer')), o.ms ?? 10_000);
    rq.on('socket', s => { if ((s as tls.TLSSocket).encrypted !== true) rq.destroy(new Error('the line is not sealed')); });
    rq.on('upgrade', (rs, sock, head) => {
      clearTimeout(slow);
      if (rs.headers.upgrade !== o.kind) { sock.destroy(); return no(new Error('not the line that was asked for')); }
      if (head.length) sock.unshift(head);
      ok(sock as tls.TLSSocket);
    });
    rq.on('response', rs => { clearTimeout(slow); rs.destroy(); no(new Error('the line was refused')); });
    rq.on('error', e => { clearTimeout(slow); no(e); });
    rq.end();
  });
}

/** For tests: told each address a request is sent to over a sealed line. */
export const lineTest: { sent: ((url: string) => void) | null } = { sent: null };

/**
 * One request over a sealed line, with an answer like fetch gives. Redirects are never followed. The answer's
 * body ends with an error when the signal fires. A door that does not hold the same secret is never spoken to in plain.
 */
export function sealedFetch(url: string, o: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; seal: Seal }): Promise<Response> {
  const u = new URL(url);
  lineTest.sent?.(url);
  const port = Number(u.port) || 80;
  return new Promise((ok, no) => {
    // No agent is named: Node.js then uses this connection and no other. Should that ever change, the check below stops
    // the request before a single byte of it is written to a line that is not sealed.
    const connect = () => tls.connect({ host: u.hostname, port, ...TLS, pskCallback: () => o.seal, checkServerIdentity: () => undefined });
    const rq = http.request({ host: u.hostname, port, path: u.pathname + u.search, method: o.method ?? 'GET', headers: o.headers, signal: o.signal, createConnection: connect as any }, rs => {
      const status = rs.statusCode ?? 502;
      if (status >= 300 && status < 400) { rs.destroy(); return no(new Error('redirects are not followed')); }
      const headers = new Headers();
      for (const [k, v] of Object.entries(rs.headers)) for (const one of Array.isArray(v) ? v : [v]) if (one !== undefined) headers.append(k, one);
      rs.on('error', () => { /* told to whoever reads the body */ });
      ok(new Response([204, 205, 304].includes(status) ? null : Readable.toWeb(rs) as any, { status, headers }));
    });
    // refused: something answered, but not a door that holds the same secret (a wrong code, a key taken away, or no Atlas door at all).
    rq.on('socket', s => { if ((s as tls.TLSSocket).encrypted !== true) rq.destroy(new Error('the line is not sealed')); });
    rq.on('error', (e: NodeJS.ErrnoException) => no(Object.assign(e, { refused: e.code === 'EPROTO' || /^ERR_SSL_|^ERR_TLS_/.test(e.code ?? '') })));
    rq.end(o.body);
  });
}
