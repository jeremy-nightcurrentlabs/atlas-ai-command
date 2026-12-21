# How Atlas AI Command is built

A short map for people who want to read or change the code. Security rules are in
[SECURITY.md](../SECURITY.md); the plan for an engine of our own is in [OWN-ENGINE.md](OWN-ENGINE.md).

## The shape

One application, three layers:

| Layer | Where | What it does |
|---|---|---|
| Core | `src/core/` | Everything that matters: brains, the Governor, jobs, safety, the model catalogue, workspaces, connectors, and the local web address the screens talk to. TypeScript run directly by Node.js, with one runtime package (for chat encryption) and otherwise only what Node.js has built in. |
| Screens | `src/ui/` | Plain HTML, CSS and JavaScript served by the core. No build step, nothing loaded from the internet. |
| Desktop shell | `src/desktop/` | A window and a tray icon (Electron). It starts the core and shows the screens. The core also runs without it. |

The core listens on `127.0.0.1` only, on a port chosen at start. Screens sign in with a key kept
in the data folder; other websites and other computers are refused.

## The main parts of the core

- **Brains** (`brains/`): anything that can answer or draw. A model file run by a built-in engine,
  or a model server at an address. Each kind has an adapter with the same small set of functions.
- **Engines** (`engines/`): the programs that run model files. They ship inside the app's `engines/`
  folder, each file checked against a fingerprint recorded in the source. One engine process per
  loaded model; stopping the process frees the graphics card.
- **Governor** (`governor.ts`): the single authority over the graphics card. It measures memory,
  decides what may load, unloads the least recently used model when room is needed, and never
  promises memory twice.
- **Jobs** (`jobs.ts`): every request is a job in a queue. Jobs can be paused, resumed and stopped,
  and unfinished work survives a restart.
- **Owner switch** (`switch.ts`): open, paused, finishing up, or held. The owner's game or other
  work always wins over Atlas.
- **Safety** (`safety.ts`): where work may be sent (this PC, the home network, the internet), the
  optional PIN, sign-in, how long pictures are kept, and the checks shown on the Safety screen.
- **Model catalogue** (`catalog.ts`): profiles the computer, lists models from well-known
  publishers, says which will run well here, and downloads them with a fingerprint check.
- **Workspaces** (`workspace.ts`): folders the owner has chosen. Files are read and changed only
  inside them; earlier versions are kept; version history uses the git program on the computer.
- **Connectors** (`connectors.ts`): links to other services and tools through the open Model
  Context Protocol. A trusted list ships with Atlas; nothing connects until the owner adds it.
- **People and the door** (`people.ts`, `door.ts`): who was invited, what their group may use, and the small second
  address they reach this PC through. See [SHARING.md](SHARING.md).
- **Pool** (`pool.ts`): several PCs sharing work with no server in the middle. This PC joins another PC's door as a
  guest and keeps the key. Brains the other PC lends are offered here as brains that take no room on this
  card; a job that would wait here can go to the same model on a free PC. Each PC stays the only authority over
  its own queue and card, a request takes one hop at most, and requests that use tools never leave.
- **Local address** (`api.ts`): the routes the screens use, with the sign-in and request checks.
- **Store** (`store.ts`): one SQLite file in the data folder for settings, jobs, usage and the
  record of changes.

## Rules the code keeps

- Nothing leaves the computer unless the owner has allowed it, and each kind of leaving has its own
  switch on the Safety screen.
- Programs are started with fixed argument lists, never through a command shell, and with an
  environment stripped of the owner's secrets.
- Every file path from a screen is checked to be inside the folder it claims to be in.
- Messages to the owner are plain sentences. Engine and project names stay out of the screens.
- Every behaviour has a test in `test/`, using stand-ins so tests need no graphics card and no internet.

## Where things are kept

| What | Where |
|---|---|
| Settings, jobs, records | the data folder (`atlas.db`) |
| Sign-in key, engine key, connector keys, pool keys | the data folder, readable by the owner's account only |
| Downloaded models | the data folder, `models/` |
| Kept earlier versions of workspace files | the data folder, `workspace-kept/` |
| Engines | the app's `engines/` folder |
