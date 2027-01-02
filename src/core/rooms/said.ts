// What the core and the helpers of the folders say to each other (see fs.ts).
export type Ask = { id: number; op: string; args: unknown[] };
export type Fault = { message: string; code?: string; errno?: number; syscall?: string; path?: string };
export type Answer = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: Fault };
/** To the thread that keeps the helpers. wait: the core stands still until the answer is there. */
export type Order = { room: string; ask: Ask; wait: boolean } | { open: string; flags: string[]; kind: 'room' | 'look'; root: string } | { close: string };
