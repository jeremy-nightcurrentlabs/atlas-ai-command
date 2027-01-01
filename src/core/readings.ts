// What an answer read from pages and files, kept for the next questions of the same conversation. Without it only the words of question and
// answer went along, and a model that was asked for more had nothing to tell but its first answer again.
//
//   - It is held in memory only. A conversation that is kept on disk, and the saved request of an answer, carry at most the number of the
//     answer that read it. After a restart the model reads the page again.
//   - A model gets it in the place and the form in which the first answer got it: as what a tool said. So the marks around words of strangers
//     stay, and the new answer counts as one that has read such words, with every question to the owner that follows from it.
//   - It is for the owner's own conversations. It goes to a model on this PC, and to any other only when that same one read it before.
//   - The newest comes first and the room is small: what the new answer reads itself always goes before it.
import type { Brain, ChatMessage } from './brains/types.ts';
import { tokens, weightAll } from './toolbox.ts';
import type { ToolCall } from './tools/types.ts';

/** wary, outside: what the registry knew about the answer once this was read. mark: how the file was then. */
type Reading = { call: ToolCall; text: string; brain: string; mark: string; moves?: boolean };      // moves: the same call shows something else each time, such as the page in a window
type Read = { userId: string; space: string; workspaceId?: string; list: Reading[]; wary: boolean; outside: boolean; at: number };
type From = { id: string; userId: string; space: string; workspaceId?: string; messages?: ChatMessage[] };
export type Carried = { turns: Map<string, ChatMessage[]>; size: number };

const KEEP_MS = 2 * 60 * 60_000, ANSWERS = 40, EACH = 8, LETTERS = 24_000;
/** In tokens. Of a model's memory at most this share goes to what was read before, and never more than MOST. */
const SHARE = 0.3, MOST = 10_000, LEAST = 200, STEPS = [1, 0.5, 0.25, 0.125];
const END = '==========', CUT = '[The rest was left out here to save room. Use the tool again if you need it.]';
const AGAIN = '\n\n[Atlas] You read this for an earlier answer. When the person wants more about it, say what you have not said yet. If you need more than stands here, read it again with the tool.';
/** What Atlas itself said under it was about that one answer, such as how long it should be. */
const bare = (text: string) => text.replace(/\n\n\[Atlas\] [^\n]*$/, '');
/** The beginning. Words of strangers that are cut in the middle still end at their line. */
function begin(text: string, letters: number): string {
  if (text.length <= letters) return text;
  const s = text.slice(0, Math.max(0, letters)).replace(/\n=*$/, ''), open = s.split('\n').filter(l => l === END).length % 2 === 1;
  return `${s}${open ? `\n${END}` : ''}\n${CUT}`;
}

export class Readings {
  private held = new Map<string, Read>(); private share = new Map<string, number>();

  private tidy() {
    for (const [k, r] of this.held) if (Date.now() - r.at > KEEP_MS) this.held.delete(k);
    while (this.held.size > ANSWERS) this.held.delete(this.held.keys().next().value!);
  }
  /** A tool has read something for an answer. */
  note(job: From, brain: string, call: ToolCall, text: string, mark: string, marks: { wary: boolean; outside: boolean }, moves = false) {
    if (job.userId !== 'owner') return;
    const r = this.held.get(job.id) ?? { userId: job.userId, space: job.space, workspaceId: job.workspaceId, list: [], wary: false, outside: false, at: 0 };
    r.list = [...r.list, { call: { id: call.id, name: call.name, args: call.args }, text: begin(bare(text), LETTERS), brain, mark, ...(moves ? { moves } : {}) }].slice(-EACH);
    r.wary = marks.wary; r.outside = marks.outside; r.at = Date.now(); this.held.delete(job.id); this.held.set(job.id, r); this.tidy();
  }
  /** Work in steps: what the step before read counts as read by this one too, so that the next question finds all of it. */
  hand(from: string, to: string) {
    const was = this.held.get(from), now = this.held.get(to); if (!was || from === to) return;
    this.held.delete(to); this.held.set(to, { ...was, list: [...was.list, ...now?.list ?? []].slice(-EACH), wary: was.wary || !!now?.wary, outside: was.outside || !!now?.outside, at: Date.now() }); this.tidy();
  }
  /** Did this answer read something that is still held? */
  knows(id: string): boolean { return this.held.has(id); }
  /** A new question comes in. Turns keep the number of the answer that read something only when that was this person's, in this very place. Gives what the new answer counts as having read. */
  takeIn(job: From, mine: boolean): { wary: boolean; outside: boolean } {
    const out = { wary: false, outside: false }; this.tidy();
    for (const m of job.messages ?? []) {
      if (m.read === undefined) continue;
      const r = mine && m.role === 'assistant' ? this.held.get(m.read) : undefined;
      if (r?.userId !== job.userId || r.space !== job.space || r.workspaceId !== job.workspaceId) { delete m.read; continue; }
      r.at = Date.now(); out.wary ||= r.wary; out.outside ||= r.outside;
    }
    return out;
  }
  /** Do turns of this question have something that was read before? */
  has(job: { messages?: ChatMessage[] }): boolean { return !!job.messages?.some(m => m.read && this.held.has(m.read)); }
  /** The names of the tools it was read with: they are described too, so that the model can read it again. */
  tools(job: { messages?: ChatMessage[] }): string[] { return [...new Set((job.messages ?? []).flatMap(m => (m.read ? this.held.get(m.read)?.list ?? [] : [])).map(r => r.call.name))]; }
  /** The model said it was too much: half of it the next time. false: nothing is left to take away. */
  less(job: string, now: Carried | null): boolean { if (!now?.size) return false; const n = (this.share.get(job) ?? 1) / 2; this.share.set(job, n < 0.1 ? 0 : n); return true; }
  end(job: string) { this.share.delete(job); }
  /** Conversations were deleted. */
  clear() { this.held.clear(); }

  /**
   * What goes along with these turns, the newest first. limit: how many tokens the whole conversation may take, null when that is not known.
   * may: whether the tool could read it now as well, and would find the same.
   */
  pick(job: { id: string; messages?: ChatMessage[] }, brain: Brain, memory: number, limit: number | null, may: (c: ToolCall, mark: string) => boolean): Carried | null {
    const msgs = job.messages ?? []; if (!msgs.some(m => m.read && this.held.has(m.read))) return null;
    const all = Math.min(MOST, Math.floor(memory * SHARE)) * (this.share.get(job.id) ?? 1), free = limit === null ? all : limit - weightAll(msgs);
    // In steps, so that the beginning of the conversation stays the same for most rounds and is not read anew each time.
    let left = STEPS.map(s => Math.floor(all * s)).find(n => n <= free) ?? 0; const room = left;
    const turns = new Map<string, ChatMessage[]>(), had = new Set<string>(), home = brain.place === 'this-pc' && !brain.pool; let first = true;
    for (const key of msgs.map(m => m.read).filter(k => k !== undefined).reverse()) {
      const back: { call: ToolCall; text: string }[] = [];
      for (const { call, text, brain: by, mark, moves } of [...this.held.get(key)?.list ?? []].reverse()) {
        const same = call.name + JSON.stringify(call.args) + (moves ? text : ''), own = tokens(JSON.stringify(call)) + 24 + (first ? tokens(AGAIN) : 0), n = tokens(text);
        if (had.has(same) || left < own + Math.min(n, LEAST) || !(home || by === brain.row.id) || !may(call, mark)) continue;
        const words = n + own <= left ? text : begin(text, Math.floor(text.length * (left - own - 40) / n)); had.add(same);
        back.unshift({ call, text: first ? words + AGAIN : words }); left -= own + tokens(words); first = false;
      }
      if (back.length) turns.set(key, [{ role: 'assistant', content: '', toolCalls: back.map(b => b.call) }, ...back.map(b => ({ role: 'tool' as const, toolCallId: b.call.id, name: b.call.name, content: b.text }))]);
    }
    return turns.size ? { turns, size: room - left } : null;
  }
  /** The turns as the model gets them: what an answer read stands right before it. The list handed in is never changed. */
  into(msgs: ChatMessage[], now: Carried | null): ChatMessage[] {
    return msgs.some(m => m.read) ? msgs.flatMap(({ read, ...m }) => [...(read && now?.turns.get(read) || []), m]) : msgs;
  }
}
