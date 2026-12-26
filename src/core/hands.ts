// "The model thinks there, the work is done here."
//
// A model on another PC may ask to use tools, and the tools are always those of the PC that ASKED: that PC's own Atlas
// reads and writes its files and runs its commands, under its own safeguards. The PC that lends the model never
// touches a file of its own for such a request: it gets the conversation and a description of the tools, and hands
// back what the model wants to use. This file holds what both sides check, because neither believes the other.
import type { ChatMessage, ToolSpec } from './brains/types.ts';
import type { ToolCall } from './tools/types.ts';
import { visible } from './tools/registry.ts';

export const MOST_TURNS = 600, MOST_TOOLS = 64, MOST_CALLS = 8;
const NAME = /^[a-z][a-z0-9_]{1,47}$/, ID = /^[\w.:-]{1,80}$/;
const MOST_ARGS = 400_000, MOST_TURN = 400_000, MOST_SPECS = 200_000;
const TYPES = new Set(['object', 'string', 'number', 'integer', 'boolean', 'array', 'null']);

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** The shape of a tool's details, built again from the few things a shape may hold. */
function shape(v: any, deep = 0): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v) || deep > 4) return { type: 'string' };
  if (typeof v.type === 'string' && TYPES.has(v.type)) o.type = v.type;
  if (typeof v.description === 'string') o.description = v.description.slice(0, 1000);
  if (Array.isArray(v.enum)) o.enum = v.enum.filter((x: unknown) => ['string', 'number', 'boolean'].includes(typeof x)).slice(0, 60).map((x: unknown) => (typeof x === 'string' ? x.slice(0, 200) : x));
  if (v.items && typeof v.items === 'object') o.items = shape(v.items, deep + 1);
  if (v.properties && typeof v.properties === 'object' && !Array.isArray(v.properties)) {
    const names = Object.keys(v.properties).filter(k => /^[\w-]{1,64}$/.test(k) && k !== '__proto__').slice(0, 40);
    o.properties = Object.fromEntries(names.map(k => [k, shape(v.properties[k], deep + 1)]));
    if (Array.isArray(v.required)) o.required = names.filter(k => v.required.includes(k));
  }
  return o;
}
/** The lending PC: the tools it was told about. It only describes them to the model; it never has or uses them. */
export function specsFrom(v: unknown): ToolSpec[] {
  const out: ToolSpec[] = []; let size = 0; const seen = new Set<string>();
  for (const t of Array.isArray(v) ? v.slice(0, MOST_TOOLS) : []) {
    if (typeof t?.name !== 'string' || !NAME.test(t.name) || seen.has(t.name)) continue;
    const parameters = shape(t.parameters); if (parameters.type !== 'object') continue;
    if (!parameters.properties) parameters.properties = {};
    const spec = { name: t.name, description: text(t.description, 2000), parameters };
    size += JSON.stringify(spec).length; if (size > MOST_SPECS) break;
    seen.add(t.name); out.push(spec);
  }
  return out;
}
/**
 * What a model asked to use. known: only these names are let through; without it any well-formed name is (the
 * asking PC looks each one up again before anything happens).
 */
export function callsFrom(v: unknown, known?: Set<string>): ToolCall[] {
  const out: ToolCall[] = [], ids = new Set<string>();
  for (const c of Array.isArray(v) ? v.slice(0, MOST_CALLS) : []) {
    if (typeof c?.name !== 'string' || !NAME.test(c.name) || (known && !known.has(c.name))) continue;
    if (typeof c.id !== 'string' || !ID.test(c.id) || ids.has(c.id)) continue;
    const args = c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : {};
    if (JSON.stringify(args).length > MOST_ARGS) continue;
    ids.add(c.id); out.push({ id: c.id, name: c.name, args });
  }
  return out;
}
/** The lending PC: the conversation, with the tools used so far. An answer of a tool must belong to the turn that asked for it. */
export function turnsFrom(v: unknown): ChatMessage[] {
  const out: ChatMessage[] = []; let open = new Map<string, string>();
  for (const m of Array.isArray(v) ? v.slice(0, MOST_TURNS) : []) {
    const content = text(m?.content, MOST_TURN);
    if (m?.role === 'tool') {
      const name = typeof m.toolCallId === 'string' ? open.get(m.toolCallId) : undefined;
      if (name === undefined) continue;
      open.delete(m.toolCallId); out.push({ role: 'tool', toolCallId: m.toolCallId, name, content });
      continue;
    }
    open = new Map();
    const role = m?.role === 'assistant' || m?.role === 'system' ? m.role : 'user';
    const toolCalls = role === 'assistant' ? callsFrom(m.toolCalls) : [];
    if (toolCalls.length) { open = new Map(toolCalls.map(c => [c.id, c.name])); out.push({ role, content, toolCalls }); }
    else if (content.trim()) out.push({ role, content });
  }
  return out;
}

/** What is left of an old tool answer when a model's memory is full. */
const GONE = '[left out here to save room; use the tool again if it is needed]';
/**
 * Makes room in a long piece of work, a step at a time: first old answers of tools go, then whole old rounds become one
 * line each. The newest rounds stay as they are. false: nothing was left to shorten.
 */
export function lighten(msgs: ChatMessage[]): boolean {
  const rounds = msgs.map((m, i) => (m.role === 'assistant' && m.toolCalls?.length ? i : -1)).filter(i => i >= 0);
  const tools = msgs.filter(m => m.role === 'tool');
  let cut = false;
  const thoughts = msgs.filter(m => m.thought); for (const m of thoughts.slice(0, -1)) { delete m.thought; cut = true; }
  if (cut) return true;
  for (const m of tools.slice(0, -2)) if (m.content.length > 400) { m.content = GONE; cut = true; }
  if (cut) return true;
  if (rounds.length > 1) {
    const from = rounds[0], to = rounds[rounds.length - 1];
    let on = from - 1; while (on >= 0 && msgs[on].role !== 'user') on--;
    if (on >= 0) {
      const short = (a: Record<string, any>) => Object.entries(a).filter(([, x]) => ['string', 'number', 'boolean'].includes(typeof x) && String(x).length <= 80).map(([k, x]) => `${k}: ${visible(String(x))}`).join(', ');
      const did = msgs.slice(from, to).flatMap(m => m.toolCalls ?? []).map(c => `- ${c.name} (${short(c.args)})`);
      const note = '\n\n[Steps you already took for this request, shortened to save room:]\n';
      const had = msgs[on].content, at = had.indexOf(note);
      const all = [...(at >= 0 ? had.slice(at + note.length).split('\n') : []), ...did].slice(-60);
      msgs[on] = { ...msgs[on], content: (at >= 0 ? had.slice(0, at) : had) + note + all.join('\n') };
      // Words the model wrote in between go too. Anything that is not part of those rounds stays.
      msgs.splice(from, to - from);
      return true;
    }
  }
  const last = tools.filter(m => m.content.length > 8000);
  for (const m of last) { m.content = m.content.slice(0, Math.max(4000, Math.floor(m.content.length / 2))) + '\n[the rest was left out to save room]'; cut = true; }
  return cut;
}
