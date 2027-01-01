// Tools: things a brain can ask Atlas to do for it while answering (read a file, set a reminder,
// run a command). Every tool is described the same way, so the rules about who may use it and
// whether the owner is asked first are kept in one place (registry.ts), not in each tool.

/** How much a tool can affect:
 *  look    = only reads something on this PC
 *  change  = changes something on this PC (a file, a reminder, a setting)
 *  outside = sends something to, or fetches something from, outside this PC
 *  run     = runs a program or command */
export type ToolRisk = 'look' | 'change' | 'outside' | 'run';

export type ToolCtx = {
  userId: string;               // who the brain is working for
  isOwner: boolean;
  jobId?: string;
  space: string;                // where the request came from: 'dashboard', 'workspace', a chat room...
  signal: AbortSignal;          // aborted when the job is paused or stopped: stop work promptly
  workspaceId?: string;         // the workspace the request is about, when there is one
  later?: boolean;              // a request the owner planned for later: nobody is at the screen, so nothing that is lifted counts for it
  root?: string;                // a helper: the answer it works for. A yes "to every file change in this answer" counts for its helpers too
  mayChange?: string[];         // a helper: the only files it may change, so that two of them never write the same one
  /** Gives this answer's turn on the model away while fn runs, so that a helper can use the same model, and takes it back afterwards. */
  aside?<T>(fn: () => Promise<T>): Promise<T>;
  /** There when the model can see: pictures (JPEG, base64) it gets to look at once, together with this tool's answer. They are not kept. */
  show?(pictures: { of: string; data: string }[]): void;
  small?: true;                 // a small model works in a workspace (strength.ts): it is told and shown things in an easier way (small.ts)
  remote?: string;              // the PC in the pool whose model asked for this, or helped decide it: stricter rules hold (see guards.ts)
};

export type ToolDef = {
  name: string;                 // what the brain calls it: lower case, digits and underscores, 2 to 48 long
  title: string;                // plain words for screens, for example "Read a file"
  description: string;          // for the brain: what it does and when to use it
  parameters: { type: 'object'; properties: Record<string, any>; required?: string[] };   // JSON Schema
  group: string;                // for screens: 'Files', 'Reminders', 'Commands', 'Web', 'Connectors', 'Your own tools', ...
  risk: ToolRisk;
  /** The starting choice when the owner has not chosen: by default 'allow' for look, 'ask' for everything else. Set 'allow' only for small, harmless changes (such as a person's own reminder). */
  usual?: ToolPolicy;
  /** true: the owner is asked every single time; "allow without asking" cannot be chosen for this tool. */
  alwaysAsk?: boolean;
  /** true: this one use needs no question, because it only takes back something this same answer made, or the owner's yes to a website covers it (parts/browser-control.ts). Never asked for a model on another PC. */
  noAsk?(args: Record<string, any>, ctx: ToolCtx): boolean;
  /** What the path a brain gave stands for, when it can be only one: many write the whole path on the PC or a web address. Looked at before anything is asked or done. */
  tidy?(args: Record<string, any>, ctx: ToolCtx): string | undefined;
  /** Everything the tool would send or do, in full, for the owner to read when asked (up to 6,000 characters). The summary stays one short sentence. */
  detail?(args: Record<string, any>, ctx: ToolCtx): string;
  /** A plain warning the owner reads before answering, when this use is riskier than it looks. */
  warn?(args: Record<string, any>, ctx: ToolCtx): string | null;
  /**
   * For a tool that always asks: one exact thing it would do, as a short text (for a command, the workspace and the command line).
   * The owner may then say "do not ask again for exactly this". Anything that differs by one character is asked about as before.
   */
  trustKey?(args: Record<string, any>, ctx: ToolCtx): string | null;
  /** true: the owner has already said yes to this kind of use, for example with "work freely here" for a workspace. Looked at only for the owner's own requests. */
  free?(args: Record<string, any>, ctx: ToolCtx): boolean;
  /** true: asked about every single time, whatever safeguard is lifted. For what goes out in the owner's name. */
  neverFree?: boolean;
  /** true: this one use is asked about every single time, whatever is allowed otherwise. For a tool that mostly does small things, and sometimes opens a door. */
  each?(args: Record<string, any>, ctx: ToolCtx): boolean;
  /** true: after words from outside, such as a web page, it is asked about too, as it is after an email. */
  heeds?: boolean;
  /** true: it hands the brain private words that strangers wrote (email). For the rest of that answer, everything that goes out or runs is asked about, also what is allowed otherwise. */
  theirs?: boolean;
  /** true: it hands the brain words from outside, such as a web page or an issue on GitHub. For the rest of that answer, a yes for the session does not count for commands. */
  outside?: boolean;
  /** For a tool that reads a page or a file: what it gave goes along with the next questions of the same conversation (readings.ts). Returns a sign that is another one when the thing has changed since, and throws when it may not be read now. */
  reads?(args: Record<string, any>, ctx: ToolCtx): string;
  /** With `reads`, for a tool that shows something that moves on, such as the page in a browser window: what of its words is still true later, and the tool to look again with. A step that was done is never told as a step to do again. */
  later?: { as: string; words(text: string): string };
  /** true: it only reads what anybody can read, so it is not asked about again after such words. */
  onlyLooks?: boolean;
  /** true: it leaves something that speaks later, or takes that away, so after such words it is asked about like what goes out. */
  lasts?: boolean;
  /** What else makes it this tool and no other, such as the address it sends to or the program it runs. A yes for the session ends when it changes. Never shown. */
  made?: string;
  everyone?: boolean;           // true: people other than the owner may use it too (default: owner only)
  /** Not offered when this returns false. */
  available?(ctx: ToolCtx): boolean;
  /** One plain sentence saying exactly what this call would do, shown to the owner when asked to approve. */
  summary?(args: Record<string, any>, ctx: ToolCtx): string;
  /** Does the work. Returns text for the brain to read. Throw an Error with a plain message when it cannot be done. */
  run(args: Record<string, any>, ctx: ToolCtx): Promise<string>;
};

export type ToolCall = { id: string; name: string; args: Record<string, any>;
  bad?: 'cut' | 'unreadable' };   // it did not arrive whole (the model ran out of room while writing it), or made no sense: it is never carried out
/** What the owner has chosen for a tool: always ask, allow without asking, or never. */
export type ToolPolicy = 'ask' | 'allow' | 'off';
