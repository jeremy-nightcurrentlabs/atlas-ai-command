// The Home page of the owner's phone (../../ui/member/home.js). desk.ts says what the words in this list mean.
// What people in a house may do, keys, and the address of a home system are set on the PC only.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import { MOST_SOUND } from '../home/voice.ts';
import { DeskError, type Allowed, type Asked } from './desk.ts';

/** A phone sees the owner's own reminders and those that are for the owner, never what other people asked for. */
const mine = (r: { userId: string; forId?: string | null }) => r.userId === 'owner' || r.forId === 'owner';
const myReminder = (a: Asked) => {
  const r = a.core.store.get<{ userId: string; forId: string | null }>('SELECT user_id AS userId, for_id AS forId FROM reminders WHERE id = ?', a.ids[0]);
  if (!r || !mine(r)) throw new DeskError(404, 'That reminder does not exist.');
};
/** A reminder for somebody else, or one that is told in a room, is set on the PC. */
const forMe = (a: Asked) => { const b = a.body ?? {}; if ((b.userId ?? 'owner') !== 'owner' || b.forId || b.space) throw new DeskError(403, 'That can only be done on the PC'); };
/** Who else may run a routine is a right of people, so it is set on the PC. */
const notWho = (a: Asked) => { if (a.body?.who !== undefined) throw new DeskError(403, 'That can only be done on the PC'); };
/** The talk with Home without its pictures: those are fetched one by one with ?picture=<number of the line>. What the rooms, the games and the searches hold stays on the PC. */
async function talkSeen(out: any, a: Asked) {
  const no = a.query.get('picture');
  if (no !== null) {
    const l = out.talk.find((x: any) => String(x.id) === no); if (!l?.picture) throw new DeskError(404, 'That picture or video is no longer there.');
    if (l.picture.startsWith('data:image/')) return { picture: l.picture };
    const file = path.join(a.core.paths.spaces, 'dashboard', 'pictures', `${path.basename(String(l.made))}.png`);
    try { return { picture: `data:image/png;base64,${(await fs.promises.readFile(file)).toString('base64')}` }; } catch { throw new DeskError(404, 'That picture or video is no longer there.'); }
  }
  return { now: out.now, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, typing: out.typing, internet: out.internet,
    talk: out.talk.slice(-60).map((l: any) => ({ id: l.id, from: l.from, text: l.text, at: l.at, ...(l.picture ? { picture: true } : {}), files: [...(l.file ? [l.file.name] : []), ...(l.given ?? []).map((g: any) => g.name), ...(l.names ?? [])] })) };
}
/** Where the home system is stays on the PC, and so do the devices that Atlas may not see. */
const devicesSeen = (out: any) => ({ ready: out.ready, trouble: out.trouble, unit: out.unit, devices: out.devices.filter((d: any) => d.use !== 'hidden') });
/** Only these may be changed from a phone. Everything else that the same address takes is set on the PC. */
const only = (...names: string[]) => (a: Asked) => { const b = a.body; if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !names.includes(k))) throw new DeskError(403, 'That can only be done on the PC'); };
/** How much other people asked Atlas to remember is not told. */
const memorySeen = (out: any) => ({ mine: out.mine.map((m: any) => ({ id: m.id, text: m.text, all: m.all, at: m.at })), most: out.most, had: out.had });
const settingsSeen = ({ core }: Asked) => {
  const p = core.store.getSetting<{ town?: string; zip?: string }>('home.place', {});
  return { place: { town: p.town ?? '', zip: p.zip ?? '' }, calendars: core.parts.home.calendars.list().map((c: any) => c.label), mailboxes: (core.parts.email?.list() ?? []).map((b: any) => b.address) };
};
/** hears: can something on the PC write down speech? speaks: is the voice of Atlas there? */
const voiceSeen = (v: any) => ({ hears: !!v.listener, speaks: !!v.talker.installed, settings: { aloud: v.settings.aloud, reminders: v.settings.reminders, speed: v.settings.speed, who: v.settings.who }, speeds: v.speeds, speakers: v.talker.installed ? v.talker.speakers.map((x: any) => ({ id: x.id, name: x.name, accent: x.accent })) : [] });

/** A minute of speech as JSON: the same as the PC's own page may send. */
const MOST_HEARD = Math.ceil(MOST_SOUND / 3) * 4 + 200;

/** Said where a phone without a PIN would open a lock, a gate or a garage door, or turn off an alarm. */
export const OPENING = 'Set a PIN on your PC first. Without it, anybody who holds this phone could open your home.';

export const homeDesk: Allowed[] = [
  { ask: 'GET /home', seen: talkSeen },
  // "New conversation" in the owner's own talk, and its way back.
  { ask: 'POST /home/clear' },
  { ask: 'POST /home/clear/undo' },
  // Only words, and whether they were spoken: then they can be less, never a command and never a yes. How the PC speaks or listens while it answers is not for a phone.
  { ask: 'POST /home/say', check(a) {
    only('text', 'voice')(a);
    // The second yes to a lock or a gate (parts/devices.ts). Without a PIN it is said on the PC.
    if (/^\s*(?:\.ask\s+)*\.devices?\s+yes\b/i.test(String(a.body.text)) && !a.core.safety.pinSet()) throw new DeskError(403, OPENING);
  } },
  { ask: 'GET /home-setup' },
  { ask: 'POST /home-setup/answer' },
  { ask: 'POST /home-setup/at' },
  { ask: 'POST /home-setup/item' },
  { ask: 'POST /home-setup/town' },
  // This lets Atlas reach the internet: a setting of the whole PC. A phone may do that only where a PIN guards it.
  { ask: 'POST /home-setup/internet', pin: true, check(a) { if (!a.core.safety.pinSet()) throw new DeskError(403, 'Do this on the PC, or set a PIN there first. Then it can be done from this phone too.'); } },
  { ask: 'POST /home-setup/go' },
  { ask: 'POST /home-setup/undo' },
  { ask: 'DELETE /home-setup' },
  { ask: 'GET /home-checkins' },
  { ask: 'POST /home-checkins/brief' },
  // A model that runs elsewhere would be sent what Atlas sees in the calendar and the mail. Choosing one is done on the PC.
  { ask: 'POST /home-checkins/eye', check(a) { if (a.body?.sent !== undefined) throw new DeskError(403, 'That can only be done on the PC'); } },
  // Where the summary is said too. The PC takes only a chat that is encrypted, with nobody in it but the owner and Atlas.
  { ask: 'POST /home-checkins/chat' },
  // The quiet hours: when the phones are told, and when the PC reads nothing aloud.
  { ask: 'POST /home-checkins/quiet' },
  { ask: 'POST /home-checkins/list' },
  { ask: 'DELETE /home-checkins/list/<id>' },
  { ask: 'POST /home-checkins/brief/now' },
  { ask: 'POST /home-checkins/eye/now' },
  { ask: 'GET /home-devices', seen: devicesSeen },
  // What opens a home is opened from a phone only where a PIN guards it. Closing and locking is always possible.
  { ask: 'POST /home-devices/set', check(a) { if (a.body?.sure === true && !['close', 'lock', 'arm'].includes(a.body.op) && !a.core.safety.pinSet()) throw new DeskError(403, OPENING); }, seen: devicesSeen },
  { ask: 'GET /home-lists' },
  { ask: 'POST /home-lists' },
  { ask: 'PATCH /home-lists/<id>' },
  { ask: 'DELETE /home-lists/<id>' },
  { ask: 'POST /home-lists/<id>/items' },
  { ask: 'POST /home-lists/<id>/clear' },
  { ask: 'PATCH /home-list-items/<id>' },
  { ask: 'DELETE /home-list-items/<id>' },
  { ask: 'POST /home-lists/undo/<id>' },
  { ask: 'GET /reminders', seen: (out: any) => { const l = out.reminders.filter(mine); return { now: out.now, reminders: [...l.filter((r: any) => !r.done), ...l.filter((r: any) => r.done).slice(0, 20)], delivered: out.delivered.filter(mine).slice(0, 20) }; } },
  { ask: 'POST /reminders', check: forMe },
  { ask: 'PATCH /reminders/<id>', check: myReminder },
  { ask: 'POST /reminders/<id>/done', check: myReminder },
  { ask: 'POST /reminders/<id>/undo', check: myReminder },
  { ask: 'DELETE /reminders/<id>', check: myReminder },
  { ask: 'GET /home-calendar' },
  { ask: 'GET /home-routines' },
  // A new routine: words of the owner that do nothing until the owner runs them. In the talk ".routine new" does the same.
  { ask: 'POST /home-routines', check: notWho },
  { ask: 'POST /home-routines/example' },
  { ask: 'PATCH /home-routines/<id>', check: notWho },
  { ask: 'DELETE /home-routines/<id>' },
  { ask: 'POST /home-routines/<id>/schedule' },
  { ask: 'GET /home-memory', seen: memorySeen },
  { ask: 'POST /home-memory', seen: memorySeen },
  { ask: 'PATCH /home-memory/<id>', seen: memorySeen },
  { ask: 'DELETE /home-memory/<id>', seen: memorySeen },
  // The settings of Home. Of calendars and mailboxes only their names: the address of a calendar, or a key, is never told.
  { ask: 'GET /home/settings', own: settingsSeen },
  // Keys, and how much a search service may cost, stay on the PC: nothing but the town and the ZIP code gets through.
  { ask: 'POST /home/settings', check: only('town', 'zip'), seen: (_out, a) => settingsSeen(a) },
  // How Atlas speaks on the PC. Which model listens there, and what is downloaded for it, is not for a phone.
  { ask: 'GET /home-voice', seen: voiceSeen },
  { ask: 'POST /home-voice/settings', check: only('aloud', 'reminders', 'speed', 'who'), seen: voiceSeen },
  // Speaking to Atlas from the phone. The recording goes to the model on the PC that writes down speech, by the PC's own rules: a minute at most, one
  // at a time, never kept. What comes back is words, which do nothing by themselves. "warm" only loads that model while somebody is still talking.
  { ask: 'POST /home-voice/warm', check: only('live'), seen: voiceSeen },
  { ask: 'POST /home-voice/hear', takes: MOST_HEARD, check: only('sound'), seen: (out: any) => ({ text: out.text, silent: out.silent }) },
  // The other way: words of an answer as speech, made on the PC and played on the phone. It changes nothing on the PC.
  { ask: 'POST /home-voice/say', check: only('text', 'lang'), sound: true },
];
