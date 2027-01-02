// Chat channels: talking to Atlas from a chat network (Matrix first). This part starts and stops
// the channels, gives the screens their state, and lets other parts speak into a chat room.
//
// A channel starts only when the owner has turned it on AND has put its sign-in details in the
// data folder. Nothing here contacts any server otherwise.
import fs from '../rooms/fs.ts';
import type { Outside } from '../talks.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import type { Given } from '../home/papers.ts';
import type { Channel, Incoming, Reply } from '../channels/types.ts';
import { Conversations, type RoomReply, type RoomVoice } from '../channels/conversations.ts';
import { MatrixChannel, MatrixProblem, matrixFile } from '../channels/matrix.ts';
import { KINDS, Rooms } from '../channels/rooms.ts';
import type { Mention } from '../channels/types.ts';
import { log } from '../log.ts';

/** Another chat app beside Matrix (parts/chat-apps.ts). What is said there is never counted as encrypted, and never as private. */
export type MoreChat = Channel & { known(): { room: string; name: string; shared: boolean }[]; replyFor(room: string): RoomReply | null };
type Live = { conv: Conversations; matrix: MatrixChannel };
// One entry per running core (tests may run more than one in a process).
const live = new Map<Core, Live>();

const ROOM = /^![^\s]{1,250}$/;

async function install(d: PartDeps) {
  const { core } = d;
  const store = core.store;
  const settings = new Rooms(store);
  core.parts.rooms = settings;                     // before the conversations and the Home part: both ask it
  core.tools.barred = (tool, space) => !!space && settings.toolOff(tool, space);      // not every request comes from a room
  settings.onOff = (space, kinds) => { core.parts.home?.turnedOff(space, kinds); };
  const conv = new Conversations(core);
  const rooms = () => { const r = store.getSetting<string[]>('channels.rooms', []); return Array.isArray(r) ? r.filter(x => typeof x === 'string') : []; };
  const matrix = new MatrixChannel({ dataDir: core.paths.root, knows: id => !!core.people.byHandle('matrix', id), rooms });
  live.set(core, { conv, matrix });
  const file = matrixFile(core.paths.root);
  const wanted = () => store.getSetting('channels.matrix.on', false) === true;

  const startMatrix = async () => {
    conv.addChannel('matrix', room => matrix.replyFor(room));
    try { await matrix.start((msg, reply) => { conv.handle(msg, reply).catch(() => {}); }); }
    catch (e) { if (!(e instanceof MatrixProblem)) log('channels', 'the chat channel could not start: ' + (e as Error).message.slice(0, 160)); }
    d.changed();
  };
  const stopMatrix = async () => { await matrix.stop(); conv.removeChannel('matrix'); d.changed(); };

  const more: MoreChat[] = [], others = () => more.flatMap(m => m.known().map(r => ({ space: `${m.kind}:${r.room}`, name: r.name, shared: r.shared, open: true as const })));
  const stateOf = (s: { name: string; state: string; detail: string; rooms?: number }) => (s.state === 'on' ? `${s.name} is on, ${s.rooms} ${s.rooms === 1 ? 'room' : 'rooms'}.` : s.state === 'problem' ? `${s.name} has a problem: ${s.detail}` : s.state === 'starting' ? `${s.name} is signing in.` : '');
  const view = () => ({
    channels: [matrix.status()],
    settings: { defaultBrain: store.getSetting<string>('channels.defaultBrain', ''), rooms: rooms() },
    voice: settings.general,
    kinds: Object.entries(KINDS).map(([id, k]) => ({ id, name: k.name })),
    roomList: [...matrix.known().map(r => ({ ...r, space: `matrix:${r.room}` })), ...others()].map(r => { const space = r.space.slice(0, 80); return { space, name: r.name, shared: r.shared, ...settings.get(space) }; }),
    matrix: { on: wanted(), fileExists: fs.existsSync(file), filePath: file },
  });

  Object.assign(d.routes, {
    'GET /api/channels': () => view(),
    'POST /api/channels/matrix': async (req: any) => {
      d.pin(req);
      const b = await d.readJson(req);
      if (typeof b?.on !== 'boolean') throw d.fail(400, 'Yes or no is needed');
      if (b.on && !fs.existsSync(file)) throw d.fail(400, 'Put the sign-in details for Atlas\'s chat account in the file matrix.json in the data folder first. The instructions say how.');
      store.setSetting('channels.matrix.on', b.on);
      await stopMatrix();
      if (b.on) await startMatrix();
      return view();
    },
    'POST /api/channels/settings': async (req: any) => {
      d.pin(req);
      const b = await d.readJson(req);
      if (b?.defaultBrain !== undefined) {
        const brain = typeof b.defaultBrain === 'string' && b.defaultBrain ? core.brains.get(b.defaultBrain) : undefined;
        if (b.defaultBrain !== '' && !brain?.caps.text) throw d.fail(400, 'Choose a brain that writes answers, or none');
        store.setSetting('channels.defaultBrain', b.defaultBrain);
      }
      if (b?.rooms !== undefined) {
        if (!Array.isArray(b.rooms) || b.rooms.length > 50 || !b.rooms.every((x: unknown) => typeof x === 'string' && ROOM.test(x))) throw d.fail(400, 'Rooms are given as a list of up to 50 room ids, each starting with an exclamation mark');
        store.setSetting('channels.rooms', [...new Set(b.rooms as string[])]);
      }
      if (b?.voice !== undefined) settings.setGeneral(b.voice);
      d.changed();
      return view();
    },
    /** What one room is like: answers everything or only when called, what is off there, and how Atlas sounds. */
    'POST /api/channels/room': async (req: any) => {
      d.pin(req);
      const b = await d.readJson(req);
      if (typeof b?.space !== 'string' || ![...matrix.known().map(r => `matrix:${r.room}`), ...others().map(r => r.space)].some(s => s.slice(0, 80) === b.space)) throw d.fail(400, 'Atlas is not in that room.');
      settings.set(b.space, b);
      d.changed();
      return view();
    },
  });

  /** For other parts: say something in a chat room ("matrix:!room..."). Resolves false when that room cannot be reached. */
  core.parts.channels = {
    speak: (space: string, text: string, mention?: Mention) => conv.speak(space, text, mention).catch(() => false),
    /** Who Atlas knows of the people in a room, or null when that is not known. */
    present: (space: string) => conv.present(space),
    /** The owner writes on a screen of this PC. The same conversation as in a chat room. */
    here: (space: string, text: string, reply: RoomReply, given?: Given[]) => conv.here(space, text, reply, given),
    afresh: (space: string) => conv.afresh(space),
    resume: (space: string, exchanges: { q: string; a: string }[], outside: Outside) => conv.resume(space, exchanges, outside), outside: (space: string) => conv.outside(space),
    writer: (space: string) => conv.writer(space),
    shorten: (space: string, turn: string, k: { text: string; all: boolean }) => conv.shorten(space, turn, k),
    given: (space: string) => conv.given(space), chosenHere: (space: string) => conv.chosenHere(space),
    voice: (kind: string, voice: RoomVoice) => conv.addChannel(kind, voice),
    /** Is this a chat, in a room or on the Home screen? */
    isRoom: (space: string) => typeof space === 'string' && conv.mine(space),
    /** For the owner's .status: is the chat signed in, without names or addresses. */
    state: () => { const s = matrix.status(), rest = more.map(m => stateOf(m.status())).filter(Boolean).map(x => ' ' + x).join(''); return (s.state === 'on' ? `Matrix is on, ${s.rooms} ${s.rooms === 1 ? 'room' : 'rooms'}.` : s.state === 'problem' ? `Matrix has a problem: ${s.detail}` : s.state === 'starting' ? 'Matrix is signing in.' : 'Matrix is off.') + rest; },
    /** Is this an encrypted chat room with nobody but the owner and Atlas in it? Asked right before something private is said there. */
    private: async (space: string): Promise<boolean> => space.startsWith('matrix:') && matrix.private(space.slice(7), id => core.people.byHandle('matrix', id)?.role === 'owner'),
    /** The chat rooms something can be sent to. */
    rooms: () => [...matrix.known().map(r => ({ space: `matrix:${r.room}`, name: r.name, shared: r.shared })), ...others()],
    /** Is this a room of an app whose company can read what is said there? */
    open: (space: string): boolean => typeof space === 'string' && more.some(m => space.startsWith(m.kind + ':')),
    /** Is this a chat room where somebody else may read along, or write in a person's name? later: nobody just wrote there, so that is not known. */
    shared: (space: string, later = false): boolean => typeof space === 'string' && (space.startsWith('matrix:') || more.some(m => space.startsWith(m.kind + ':'))) && (later || !conv.alone(space)),
    /** Another chat app joins in: the same conversation, commands and rules as Matrix. */
    attach: (m: MoreChat) => { more.push(m); return {
      on: () => conv.addChannel(m.kind, room => m.replyFor(room)), off: () => conv.removeChannel(m.kind),
      hear: (msg: Incoming, reply: Reply) => { conv.handle({ ...msg, encrypted: false }, reply).catch(() => {}); } }; },
  };

  // Not awaited: signing in takes network time, and the core must not wait for it.
  if (wanted() && fs.existsSync(file)) startMatrix().catch(() => {});
}

export const part: Part = {
  name: 'channels',
  install,
  state() { return { matrix: [...live.values()].pop()?.matrix.status().state ?? 'off' }; },
  async stop() {
    // The core that is closing has already said so: stop that one's channels and leave any other alone.
    for (const [core, l] of [...live]) {
      if (!core.jobs.closing) continue;
      live.delete(core);
      await l.matrix.stop().catch(() => {});
      l.conv.stop();
    }
  },
};
