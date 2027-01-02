// End-to-end encryption for the Matrix channel.
//
// THE LIBRARY, AND WHY THIS ONE
// The Matrix project publishes its Rust encryption library ("matrix-sdk-crypto") for JavaScript in
// two packagings. Both were read on the npm registry before choosing:
//
//   @matrix-org/matrix-sdk-crypto-nodejs  0.8.0  (chosen, pinned exactly in package.json)
//     - A native add-on for Node.js. Its store is a database file in a folder we name, so the
//       encryption keys persist in the data folder across restarts. This was the deciding point.
//     - Needs Node.js 24 or newer (the same as Atlas). Prebuilt for Windows, Linux and macOS
//       (Intel and ARM); the build for the computer is fetched by the package's own install step
//       from the Matrix project's release page.
//     - Licence: Apache-2.0, which may be distributed with an MIT program (keep its notice).
//
//   @matrix-org/matrix-sdk-crypto-wasm  (not chosen)
//     - WebAssembly, runs anywhere, same licence. But its only stores are "in memory" and the
//       browser's IndexedDB. Node.js has no IndexedDB, so under Node.js the keys would be lost at
//       every restart (every restart would be a new, unreadable device), or a second package
//       imitating a browser database would be needed. It cannot meet the persistence requirement.
//
// The library does no network work itself: it is a state machine. It hands us requests to send
// (upload keys, ask for other people's device keys, send keys to devices) and we hand back the
// server's answers. All of that plumbing is in this file; matrix.ts only calls the few methods below.
//
// The library is loaded only when the Matrix channel starts, so Atlas runs without it when the
// channel is off or when the add-on is missing for this kind of computer.
import fs from '../rooms/fs.ts';
import { APP_VERSION } from '../app.ts';
import { kindOf } from '../updates.ts';

/** Sends one request to the homeserver's client API (path starts after "/_matrix/client/v3") and returns the parsed answer. */
export type MatrixHttp = (method: string, path: string, body?: unknown) => Promise<any>;

type Lib = typeof import('@matrix-org/matrix-sdk-crypto-nodejs');
let lib: Lib | null = null;
async function load(): Promise<Lib> {
  if (lib) return lib;
  try { const m: any = await import('@matrix-org/matrix-sdk-crypto-nodejs'); lib = (m.default ?? m) as Lib; }
  catch (e) {
    // Windows says this when the file is there but the Microsoft runtime it is built on is not.
    if (process.platform === 'win32' && /specified module could not be found/i.test((e as Error).message)) throw new Error('Encrypted chat needs the Microsoft Visual C++ runtime, which is missing on this computer. Install it from https://aka.ms/vc14/vc_redist.x64.exe, start Atlas again, then turn chat on.');
    // Newer versions of npm do not let a package fetch its own program unless they are told to.
    if (kindOf() === 'npm') throw new Error(`The encryption part for chat is missing on this computer, because npm did not fetch it. Close Atlas, type this line in a terminal and start Atlas again with atlas-ai-command: npm install -g atlas-ai-command@${APP_VERSION} --allow-scripts=@matrix-org/matrix-sdk-crypto-nodejs`);
    throw new Error('The encryption part for chat is missing on this computer. Install Atlas again, then turn chat on.');
  }
  return lib;
}

// Request kinds, as the library numbers them.
const KEYS_UPLOAD = 0, KEYS_QUERY = 1, KEYS_CLAIM = 2, TO_DEVICE = 3, SIGNATURE_UPLOAD = 4, ROOM_MESSAGE = 5;
const enc = encodeURIComponent;

export class MatrixCrypto {
  private m: any;
  private L: Lib;
  private http: MatrixHttp;
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;

  private constructor(L: Lib, machine: any, http: MatrixHttp) { this.L = L; this.m = machine; this.http = http; }

  /** Opens (or creates) the encryption store for one device in `dir`. */
  static async open(a: { userId: string; deviceId: string; dir: string; http: MatrixHttp }): Promise<MatrixCrypto> {
    const L = await load();
    fs.mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    // No passphrase on the store: it sits in the data folder beside the sign-in it belongs to, and
    // that folder is already private to the owner's account.
    const machine = await L.OlmMachine.initialize(new L.UserId(a.userId), new L.DeviceId(a.deviceId), a.dir, undefined, 0 /* a database file */);
    return new MatrixCrypto(L, machine, a.http);
  }

  /** One thing at a time: the library's state must not be changed by two callers at once. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(() => { if (this.closed) throw new Error('Encryption has been closed'); return fn(); });
    this.chain = p.catch(() => {});
    return p;
  }

  get deviceKeys(): { ed25519: string; curve25519: string } {
    const k = this.m.identityKeys;
    return { ed25519: k.ed25519.toBase64(), curve25519: k.curve25519.toBase64() };
  }

  private async sendOne(r: any) {
    const type: number = r.type;
    let answer: any;
    if (type === KEYS_UPLOAD) answer = await this.http('POST', '/keys/upload', JSON.parse(r.body));
    else if (type === KEYS_QUERY) answer = await this.http('POST', '/keys/query', JSON.parse(r.body));
    else if (type === KEYS_CLAIM) answer = await this.http('POST', '/keys/claim', JSON.parse(r.body));
    else if (type === TO_DEVICE) answer = await this.http('PUT', `/sendToDevice/${enc(r.eventType)}/${enc(r.txnId)}`, JSON.parse(r.body));
    else if (type === SIGNATURE_UPLOAD) answer = await this.http('POST', '/keys/signatures/upload', JSON.parse(r.body));
    else if (type === ROOM_MESSAGE) answer = await this.http('PUT', `/rooms/${enc(r.roomId)}/send/${enc(r.eventType)}/${enc(r.txnId)}`, JSON.parse(r.body));
    else return;                                 // key backup: Atlas keeps no backup on the server
    await this.m.markRequestAsSent(r.id, type, JSON.stringify(answer ?? {}));
  }
  private async flushInner() {
    // Sending one batch can produce the next (a key query leads to key claims), so go round a few times.
    for (let round = 0; round < 4; round++) {
      const out: any[] = await this.m.outgoingRequests();
      if (!out.length) return;
      for (const r of out) await this.sendOne(r);
    }
  }
  /** Sends whatever the library wants sent: our keys, questions about other people's devices, answers to key requests. */
  flush(): Promise<void> { return this.serial(() => this.flushInner()); }

  /** Give the library what a sync brought: messages for this device, whose devices changed, and how many one-time keys are left. */
  afterSync(a: { toDevice: unknown[]; changed: string[]; left: string[]; oneTimeKeyCounts: Record<string, number>; fallbackKeyTypes: string[] | undefined }): Promise<void> {
    return this.serial(async () => {
      const ids = (xs: string[]) => xs.flatMap(u => { try { return [new this.L.UserId(u)]; } catch { return []; } });
      await this.m.receiveSyncChanges(JSON.stringify(a.toDevice ?? []), new this.L.DeviceLists(ids(a.changed), ids(a.left)), a.oneTimeKeyCounts ?? {}, a.fallbackKeyTypes ?? []);
    });
  }

  /** The people whose devices must be known because they share an encrypted room with Atlas. */
  track(users: string[]): Promise<void> {
    return this.serial(async () => {
      const ids = users.flatMap(u => { try { return [new this.L.UserId(u)]; } catch { return []; } });
      if (ids.length) await this.m.updateTrackedUsers(ids);
    });
  }

  /** Encrypts one message for a room, first making sure every member's devices have the room key. */
  encrypt(roomId: string, type: string, content: Record<string, unknown>, members: string[]): Promise<Record<string, unknown>> {
    return this.serial(async () => {
      const L = this.L, room = new L.RoomId(roomId);
      const users = members.flatMap(u => { try { return [new L.UserId(u)]; } catch { return []; } });
      await this.m.updateTrackedUsers(users);
      await this.flushInner();                                         // learn their devices
      const claim = await this.m.getMissingSessions(users);            // open a private line to each device we have none with
      if (claim) await this.sendOne(claim);
      const settings = new L.EncryptionSettings();
      // A home setup: every device of every member gets the key, verified or not.
      settings.sharingStrategy = 0;
      for (const r of await this.m.shareRoomKey(room, users, settings)) await this.sendOne(r);
      const out = JSON.parse(await this.m.encryptRoomEvent(room, type, JSON.stringify(content)));
      // What a message relates to (an edit, for example) stays readable outside the encryption, as the specification says.
      if (content['m.relates_to'] && !out['m.relates_to']) out['m.relates_to'] = content['m.relates_to'];
      return out;
    });
  }

  /** Decrypts one room event. null when it cannot be read (yet): the key may still be on its way. */
  decrypt(event: unknown, roomId: string): Promise<{ type: string; content: any } | null> {
    return this.serial(async () => {
      try {
        const d = await this.m.decryptRoomEvent(JSON.stringify(event), new this.L.RoomId(roomId));
        // The library knows which device made the key. A message that claims another sender than that device's owner is refused.
        try { if (d.shieldState(false)?.code === 4 /* the sender does not match the key's owner */) return null; } catch { /* no verdict: the checks below still apply */ }
        const e = JSON.parse(d.event);
        return e && typeof e.type === 'string' && e.content && typeof e.content === 'object' ? { type: e.type, content: e.content } : null;
      } catch { return null; }
    });
  }

  /** Encrypts a file for an encrypted room. `file` is what the message carries so the others can decrypt it (the address is added after upload). */
  encryptFile(data: Buffer): { data: Buffer; file: Record<string, unknown> } {
    const a = this.L.Attachment.encrypt(data);
    const info = JSON.parse(a.mediaEncryptionInfo!);
    return { data: Buffer.from(a.encryptedData), file: info };
  }
  decryptFile(data: Buffer, file: Record<string, unknown>): Buffer {
    return Buffer.from(this.L.Attachment.decrypt(new this.L.EncryptedAttachment(data, JSON.stringify(file))));
  }

  /** Closes the store. Waits for whatever is under way first. */
  async close() {
    if (this.closed) return;
    const last = this.chain;
    this.closed = true;
    await last.catch(() => {});
    try { this.m.close(); } catch { /* already closed */ }
  }
}
