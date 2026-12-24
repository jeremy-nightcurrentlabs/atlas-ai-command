// A "part" is a self-contained piece of the core (reminders, the terminal, chat channels...).
// Each part lives in its own file under parts/, registers its own routes and tools, and is
// listed once in parts/index.ts. This keeps the pieces from reaching into each other.
import type http from 'node:http';
import type { Core } from './core.ts';

export type RouteFn = (req: http.IncomingMessage, res: http.ServerResponse, url: URL, m: RegExpMatchArray) => Promise<unknown> | unknown;

export type PartDeps = {
  core: Core;
  /** Add routes: the key is "METHOD /path" where the path is a regular expression, for example 'GET /api/reminders/(\\w+)'. */
  routes: Record<string, RouteFn>;
  /** Reads a JSON request body (refuses anything too large or not JSON). */
  readJson(req: http.IncomingMessage): Promise<any>;
  /** Call first in any route that changes settings: throws (423) if the owner has set a PIN and it has not been entered. */
  pin(req: http.IncomingMessage): void;
  /** Who is asking: answers whether the session (or key) this request came with still works, also later on. */
  session(req: http.IncomingMessage): () => boolean;
  /** Throw this for a plain-worded refusal with an HTTP status. */
  fail(status: number, message: string): Error;
  /** Tell every open screen that something changed (they re-read the state). */
  changed(): void;
  /** Send a named event to every open screen. */
  send(event: string, data: unknown): void;
};

export type Part = {
  name: string;
  /** Called once when the core starts, after everything else exists. Register routes and tools here. */
  install(d: PartDeps): void | Promise<void>;
  /** A small summary merged into the state the screens receive, under this part's name. Keep it tiny and free of content. */
  state?(): unknown;
  /** Called when the core stops: end timers and processes this part started. */
  stop?(): void | Promise<void>;
};
