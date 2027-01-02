# How Atlas AI Command is built

A short map for people who want to read or change the code. Security rules are in
[SECURITY.md](../SECURITY.md); the plan for an engine of our own is in [OWN-ENGINE.md](OWN-ENGINE.md).

## The shape

One application, three layers:

| Layer | Where | What it does |
|---|---|---|
| Core | `src/core/` | Everything that matters: brains, the Governor, jobs, safety, the model catalogue, workspaces, connectors, and the local web address the screens talk to. TypeScript run directly by Node.js, with one runtime package (for chat encryption) and otherwise only what Node.js has built in. |
| Screens | `src/ui/` | Plain HTML, CSS and JavaScript served by the core. No build step, nothing loaded from the internet. |
| Desktop shell | `src/desktop/` | A window and a tray icon (Electron). It starts the core and shows the screens. The core also runs without it. The test room of Proof (`src/marker/`) is a second Electron program that the core starts itself. |

The core listens on `127.0.0.1` only, on a port chosen at start. Screens sign in with a key kept
in the data folder; other websites and other computers are refused. The door (`door.ts`) is the one exception: it answers
on private network addresses, and only once the owner opened it for people, linked a PC, or pressed "Link another PC".

## The main parts of the core

- **Brains** (`brains/`): anything that can answer or draw. A model file run by a built-in engine,
  or a model server at an address. Each kind has an adapter with the same small set of functions.
- **Engines** (`engines/`): the programs that run model files. They ship inside the app's `engines/`
  folder, each file checked against a fingerprint recorded in the source. One engine process per
  loaded model; stopping the process frees the graphics card.
- **Governor** (`governor.ts`): the single authority over the graphics card. It measures memory,
  decides what may load, unloads the least recently used model when room is needed, and never
  promises memory twice.
- **Models that stay loaded** (`parts/together.ts`): the owner can choose several. The Governor loads them when nothing else needs
  the card, never unloads them for being idle, and lets them make way last. `parts/tuning.ts` gives each an equal part of what is
  left after their smallest needs, so that one does not take the room of the others for a longer memory. Where memory is not
  measured exactly, they stand side by side only if their estimates leave a wide margin.
- **Models of experts** (`experts.ts`): a mixture-of-experts model uses a small part of itself for each word, so one
  bigger than the card can still be quick. Atlas reads from the model file how much of it is experts. When it does not
  fit and the owner allows "graphics card and the PC's memory", the Governor first unloads idle models, then the engine
  measures the free memory and keeps what every word needs, plus the experts used most, on the card. This is planned
  anew at every load. A load that fails is tried twice more, each time with less on the card. Where
  graphics memory cannot be measured (graphics built into the processor, and Intel and other cards on Linux) it starts with the second, more careful way.
- **Jobs** (`jobs.ts`): every request is a job in a queue. Jobs can be paused, resumed and stopped,
  and unfinished work survives a restart. Work on the owner's files is held after a restart until the owner
  resumes, restores or leaves it (`parts/tasks.ts`), and a use of a tool that was cut off is never repeated by itself.
- **Speed** (`pace.ts`): how fast an answer is being written, in tokens a second, for the line under the chat in Try it and in
  the Workspace (`src/ui/pace.js`). Only the writing is timed: not the wait, the start of a brain, the reading of the question or
  a tool. The built-in engine and Ollama count exactly; for other servers and other PCs Atlas counts what arrives and says "about".
- **Videos** (`BuiltinVideoBrain` in `brains/adapters.ts`): made by the picture engine with the files of a video model, as a WebM
  file beside the saved pictures, so the same age limit and deleting hold. A video is made on this PC only: video brains are
  never lent to the pool, never shown to other people, and never chosen by Atlas itself. A paused video starts again with its seed.
- **Owner switch** (`switch.ts`): open, paused, finishing up, or held. The owner's game or other
  work always wins over Atlas.
- **Temperatures** (`heat.ts`): how warm the graphics card and the processor are, the levels the owner set, and the
  automatic stop. Two readings in a row at the stop level, while Atlas is working on this PC, turn the owner switch to paused.
  It stays there until the owner opens it. The card's temperature comes with every measurement of its memory (`gpu.ts`:
  from `nvidia-smi`, from the system for an AMD card on Linux (`amd.ts`), from a small helper program for any other card on Windows (`gpu-windows.ts`), and otherwise from the engine's own list of cards (`engines/devices.ts`)). A card that sleeps has none, and that is not a fault.
  The processor's comes from the system on Linux: for AMD the sensor called Tdie where there is one, because Tctl is 10 to 27
  degrees too high on some models. Windows gives ordinary programs no usable one, so there it is read from
  Libre Hardware Monitor's web server, if the owner runs it, and with it the temperature of an AMD or Intel card that told none
  itself. Ryzen processors get higher first levels (97 and 100), because they work at up to 95 by design, and graphics built into a
  processor get the levels of that processor. A reading that is missing or older than ten seconds is shown as
  missing, never as cool, and the automatic stop does not work without one.
- **Updates** (`updates.ts`): looks on GitHub for a newer version, downloads it, checks it and puts it in place, each when the owner
  presses for it. How depends on how this copy was installed; the desktop window closes and starts again.
- **Safety** (`safety.ts`): where work may be sent (this PC, the home network, the internet), the
  optional PIN, sign-in, how long pictures and videos are kept, and the checks shown on the Safety screen.
- **Model catalogue** (`catalog.ts`): profiles the computer, lists models from well-known
  publishers, says which will run well here, and downloads them with a fingerprint check. Picture models are sets of matching
  files, listed by hand in `tools/update-catalog-seed.ts`; they always come from the shipped list, not from a refreshed one.
  Video models are listed there too (`--only-video` reads only those again). Their files all wait in ordinary memory for their
  turn on the card, so a video model must fit both.
  Unfinished downloads are kept in `downloads.json`: one cut off by closing Atlas goes on at the next start, one the owner
  stopped waits. Files in the download folder that no brain uses are listed with their size and can be deleted.
  Abliterated models are fetched apart, must pass a bar (known publisher and maker, downloads, likes) and are marked.
- **Workspaces** (`workspace.ts`): folders the owner has chosen. Files are read and changed only
  inside them; earlier versions are kept; version history uses the git program on the computer.
- **Connectors** (`connectors.ts`): links to other services and tools through the open Model
  Context Protocol. A trusted list ships with Atlas; nothing connects until the owner adds it.
  Services that want an account are signed in to in the owner's own browser (`connector-signin.ts`: OAuth 2.1 with
  PKCE, as the protocol's 2026-07-28 text describes it).
- **Programs on this PC** (`parts/apps.ts`, `src/ui/apps.js`): an address on 127.0.0.1 with `GET /v1/models` and `POST /v1/chat/completions`, for programs
  that speak the OpenAI-compatible way. It listens only while a program is connected. The program's tools travel the way those of a linked PC do (`hands.ts`):
  described to the model, never used here. `here` on a request keeps it away from the pool.
- **The owner's own plans** (`brains/chatgpt.ts`, `brains/grok.ts`, `parts/plans.ts`, `src/ui/plans.js`): ChatGPT through OpenAI's sign-in for open-source programs
  (the browser, a door on 127.0.0.1, passes that are renewed once for all requests) and its Responses API. Grok through Grok Build, started as `grok agent stdio`
  with a `GROK_HOME` of its own; it gets the tools of the request over MCP on 127.0.0.1. A round ends when it asks for tools, and it waits while `jobs.ts` uses
  them. `ownSignIn` in `brains/types.ts` marks a brain that is for the owner alone. Tests use `test/openai-service.ts` and `tools/dev/fake-grok.mjs`.
- **Models on the internet with a key** (`brains/online.ts`, `brains/claude.ts`, `brains/online-shared.ts`, `parts/online.ts`, `src/ui/online.js`): kind `online`, also an
  `ownSignIn`. Anthropic through its Messages API with prompt caching, OpenAI and xAI through the Responses API, Google and OpenRouter through chat completions.
  `send` in `online-shared.ts` is the only way out: fixed addresses, the safety setting each time, no redirects, a few tries when a company is busy, and `whyNot` turns
  its errors into plain words. What a model seals for itself between tool rounds (thoughts, signatures) is kept in memory only and goes back only with the round
  it belongs to. Prices are US dollars for a million tokens. Tests use `tools/dev/fake-online.mjs`.
- **People and the door** (`people.ts`, `door.ts`): who was invited, what their group may use, and the small second
  address they reach this PC through. See [SHARING.md](SHARING.md). On a home network it can speak https to browsers, with a certificate from `door-cert.ts`. The door can answer on several addresses, each with a level:
  `full` for people, `pcs` for linked PCs over their sealed line, `ear` for the question whether two PCs may be linked.
- **Files handed over** (`handed.ts`): files a model wrote for the person it answered, held in memory for an hour and
  offered as downloads on the page for invited people and in Try it.
- **Mesh** (`mesh/`): live news between the PCs of a pool, and the automatic choice of model and PC. `pulse.ts` is the protocol
  (one line held open to each PC: a card, then only what changed, and a beat every 3 seconds; 12 seconds of silence means the line is lost).
  `tasks.ts` works out the kind of a request, `scores.ts` keeps votes, stars and measured speeds, `router.ts` is the choice itself
  (a pure function), and `mesh.ts` joins them to the queue. No PC is in charge: each chooses for its own people.
- **Linking** (`link.ts`): one PC finds another on the network, asks, and is linked after a yes there. It ends in an ordinary
  invitation for a PC. `firewall.ts` and `tailscale.ts` find out why a PC cannot be reached.
- **Pool** (`pool.ts`): several PCs sharing work with no server in the middle. This PC joins another PC's door as a
  guest and keeps the key. Brains the other PC lends are offered here as brains that take no room on this
  card; a job that would wait here can go to the same model on a free PC. Each PC stays the only authority over
  its own queue and card, and a request takes one hop at most.
- **Shared Model Split** (`split.ts`, `parts/split.ts`, `src/ui/people-split.js`): one model on the cards of several PCs. The engine speaks to a port on 127.0.0.1, Atlas carries that
  over a sealed line (`sealedLine` in `sealed.ts`) to the other PC's door, and there to `ggml-rpc-server`, which comes with the engine. Lending is a lease of the Governor under the name
  `=loan`, so it is measured, waits its turn and ends with Pause. Every message passes `split-guard.ts` first, and the program runs in the box of `split-box.ts`. Borrowing happens in `beginLoad`: `plan` says whether it could work, `shareOut` who holds how much, `wideArgs` what the engine is told.
- **Asking to share** (`asks.ts`, `parts/asks.ts`, `src/ui/asks.js`): a linked PC asks this one for its card or to take requests (`/api/share/ask`, `see` and `end` at the door, sealed lines
  only). The owner's yes turns the same switch as by hand. The PC that asked looks for the answer every few seconds, so it works when only one of the two can reach the other.
- **Hands at home** (`hands.ts`): a model on another PC working with this PC's tools. The PC that asks sends the conversation and a
  description of its tools; the PC that lends the model hands back what the model wants to use; the asking PC uses it under its own
  safeguards and sends the next round. Rounds are kept together by a thread the door hands out, so a piece of work counts once.
  Both sides rebuild what the other sent from the few fields it may hold. Long work is shortened a step at a time when it no longer
  fits the model's memory.
- **Browser** (`parts/browser.ts`, `chromium.ts`): `try_site` and `open_website` open an address in the closed room of `try-page.ts` (`site`: "here" for a server
  started for that trial, "web" for a website); `get_chromium` and `/api/chromium` install a separate Chromium that commands find through `CHROME_PATH`.
  When a page of the person's own has opened, the room also measures whether what can be clicked can be hit in its middle, and `report` names what lies under
  something else. What is outside the window, on a canvas or in doubt is left out, and one large thing over many others (a start screen) is named once.
- **Your browser** (`parts/browser-control.ts`, `browser-control/`, `src/ui/browser-control.js`): `browser_open`, `browser_read` and `browser_do` use a real browser of this PC.
  `find.ts` finds it, `line.ts` starts it with a profile in the data folder and speaks the DevTools protocol over two pipes (no port), `control.ts` opens, clicks and types with real input events,
  and `in-page.ts` reads the page from an isolated world and numbers what can be used. `ask.ts` says which steps are important; the part joins that with the owner's settings in `noAsk`.
  It works for the dashboard, the workspace and Home. `later.ts` says what a scheduled request may open; after it has read a page, `tools.alone` makes the registry ask about everything that does not only look.
- **Proof** (`parts/proof.ts`, `proof/`): a wish becomes an agreed list, a model (the same one or another) writes an exam from it that is sealed and mostly secret, and
  tries are marked in a test room of their own (`src/marker/room.cjs`) until one passes or the time is over. Models are asked through the ordinary
  queue. Everything about a proof is in `proofs/<id>` in the data folder. The method is described in [PROOF.md](PROOF.md).
- **Talking about the preview** (`parts/preview-report.ts`, `src/ui/ws-point.js`, `src/ui/point-words.js`): a helper in a previewed page reports its faults and the thing the person points at; the screen reads that strictly, as words of a stranger, and sends it with the next request marked as reported by the page.
- **Working freely** (`Workspace.free`, `ToolDef.free`, `guards.mayBeFree`): a yes the owner gave for a whole folder. The registry looks at it only for the owner's own requests on this PC.
- **Yes, for this session** (`tools/session.ts`, `sessionKind` in `tools/registry.ts`): one kind of thing in one workspace, in memory, for the PC's screens and the owner's phones. Each question says in `scopes` which longer yeses are possible and what they cover. Whether one counts is decided anew at every use, after the rules for models on other PCs, `neverFree` and words of strangers.
- **Dependable work in a workspace.** `patch.ts` finds the place of an edit when only line numbers or spaces differ, never between two
  candidates. `codecheck.ts` reads a file right after it was written (never runs it) and names the line that is broken. `parts/plan.ts` keeps
  the list of what was asked for: no tick without saying what was seen, none while a change is untried, and an answer with open lines is sent
  back twice at most. A line about a web page comes with a check (`proof.ts`: page, steps, what must be true): Atlas runs it on a freshly opened page, only its
  result ticks that line, and it runs the checks again when code changed after them. `brief.ts` tells a model on this PC the project's notes and the top folder, and what the README nearest to the files that fit says about how the program must behave; it is added when sending and not kept.
  `parts/first-look.ts` looks before the model does: when a request asks to repair or check a page that is there (the file that is open, the one that is named,
  or the only page in the folder), Atlas opens it in the closed room before the first round and tries the page as it opens, the keys the request names, the
  space bar and each button, each on a freshly opened page, three side by side and for 20 seconds at most. What it measured is said with the brief in at
  most 1,200 letters, in the words of the checks of the list; it is not kept, and the log gets counts only. Buttons that may empty or leave the page are not
  pressed, Stop ends it at once, and when anything goes wrong the model simply starts without it.
  When the model wrote the page anew, the keys and buttons that the request names are tried again in the same way, and after a small change only while
  something was still dead: at most four times in one answer, for 15 seconds each, said with the answer of the file tool.
  `answers.ts` undoes what one answer changed, also after a restart. What a command changed is found by comparing the
  workspace before and after it (`before-command.ts`).
  It also remembers, in memory only, what the last answers of a conversation did and what their lists left open; `brief` tells that to the model.
  The screen sends just the ids of those answers (`after`). `remark` in `jobs.ts` hands over
  what the person adds while an answer is written.
- **Know-how sheets** (`knowhow.ts`, `tunes.ts`, `know-how/*.md`, the tool `how_to` in `parts/know-how.ts`): short sheets with code that `test/know-how.test.ts` runs and the checked notes of a few old tunes; a model in a workspace is told their names. A project adds its own in `.atlas/know-how/*.md` (first line = what it is for); private files are never read this way.
- **Wishes and trials:** `wishes.ts` cuts a request into single wishes without a model, and `gate.ts` holds the rules of the list in `parts/plan.ts`.
  `trials.ts` reads and judges checks of programs and servers; `parts/trials.ts` runs them in a scratch copy through the door of `run_command`. `served.ts` and
  `parts/served.ts` open a page that comes from the project's own server.
- **Large requests in parts:** `parts/conduct.ts` plans the parts, has each built by a helper with a fresh memory, tries it, weighs what failed against the words of
  the request, and repairs or takes back. `conduct.ts` holds its prompts and reads the answers. The setting `conduct` turns it off.
- **Small models:** `strength.ts` says which models are small; `small.ts` and `parts/small.ts` choose the few tools, the short words and the files they are shown.
- **A project's own checks** (`checks.ts`, `parts/check-project.ts`): `check_project` finds how a project is tested, type-checked, linted and built (package.json, node --test, vitest, jest, mocha, pytest, unittest, cargo, go, dotnet, make, or a command named in AGENTS.md), runs it through the door of `run_command` (`door` in `parts/terminal.ts`: same question, rights, limits and Stop), and tells the model in a few lines what failed where. It installs nothing, keeps nothing on disk, and a run counts as a try for the list in `parts/plan.ts`. `test-trail.ts` follows each test that failed in one answer: one that is taken away before it passed is asked about, and one that fails again and again brings a list of what was already tried.
- **Adapters** (`adapters.ts`, `parts/adapters.ts`, `ui/adapters.js`): LoRA files for built-in text models, made elsewhere. They are folded shut at the end of the Brains screen, because few people need them. `adapters.ts` reads a file and asks the same questions as the engine (kind of model, every part there, matching shapes), so a wrong one never stops a model from starting. Only the owner's yes turns one on, for one SHA-256, one model (`modelMark`) and one strength. What is on stands in `adapters/list.json`; `apply` writes `loraPath` and `lora` into the brain's settings, or takes them out when the file changed or the model is another one. The engine gets `--lora`, and the strength goes with every request (`lora: [{ id: 0, scale }]`), because its option `--lora-scaled` cannot take a Windows path. One adapter for each brain.
- **CodeForge and the Training Academy** were taken out after 0.1.0-beta.8. The code is on the branch `research/codeforge-academy`. What they left in a data folder (`academy/`, `codeforge/`, `benchmarks/`, `codeforge-*.json`, and settings that begin with `academy.` or `codeforge.`) is neither read nor deleted.
- **What was in the variables** (`watching.ts`): the `watch` of `run_command` and `check_project` names places in the code ("src/a.js:12 total"), and the values at that moment come back beside the output. A small helper is laid in the command's scratch folder (`beside` in `terminal.ts`), never in the project: for Node a preload that sets breakpoints, for Python a `sitecustomize.py`. Without `watch`, a failing test shows the variables where it stopped.
- **How hard a request is** (`effort.ts`): easy, usual or hard, from the words of the request and the files it touches, without asking a model. It sets the share of thinking room (`jobs.ts`), goes up after a failed attempt, and is passed on by name to a model whose template knows levels of thinking.
- **Which files matter** (`relevant.ts`): scores the files of the code map against a request, follows imports and uses from the best ones, and gives the model a short list at the start of a job.
- **Tests by someone who has not seen the code** (`blind.ts`, `parts/blind.ts`; off unless the setting `tests.fromRequest` is on): when code was changed, a helper with the role `tester`, which has no tools, gets the request and the public names only, and writes tests. Atlas runs them from the scratch folder and hands what fails back, as something to look into, because such a test can be wrong too. Left out for easy work, and where running them would bring up a question.
- **Solutions that worked** (`solutions.ts`, `private.ts`, `parts/solutions.ts`): off until the owner turns it on (`solutions.on`). An answer is kept when the project's tests passed, when Atlas tried its points out, or when a checker did: the request, what had failed, the last attempt that failed, and the changed lines, with keys and personal details blacked out. It waits until the owner approves it. With `solutions.review` off, only what a checker confirmed and answers that changed existing tests wait. Nothing is kept from the folders in `solutions.never`. The same solution twice in a project is kept once. Only models on this PC are told. At most 400. They are looked up by words at the start of a job, when a failure comes back, and with the tool `past_solutions`. Undoing an answer, or saying that it still does not work, forgets it. No model is trained.
- **Pictures in a request** (`shown.ts`, `src/ui/ask-pictures.js`): a screenshot or photo the owner puts in the Ask Atlas box. The screen draws it anew, smaller; the core takes only real PNG, JPEG, WebP and GIF, holds it in memory only (the saved request carries a key, `ChatMessage.pics`), shows it only to a model on this PC that can see, and keeps such a job on this PC.
- **A finished page is used once by someone who has not seen the code** (`hands` in `parts/helpers.ts`; off unless the setting `pages.useFinished` is on): when Atlas confirmed every line of the list, no
  checker reads the code. A checker that has only `try_page` gets the request and the page, and never the list or the files.
- **The report** (`report.ts`, `ws-report.js`): made at the end of a coding answer from `job.ran` (each check, whether all tests or some were run, and whether code changed after it) and the changed files. No model is asked and nothing is run for it. `checkAtEnd` in `flows.ts` uses the same.
- **Project notes** (`ws-notes.js`): the notes file that `brief.ts` sends along, opened in the ordinary editor. Atlas writes nothing into it by itself.
- **Helpers** (`parts/helpers.ts`): a model in a workspace hands parts of a job to other agents (builder, looker, checker, tester), each with an
  empty memory and only the tools its part needs, and gets short reports back. A helper is an ordinary job with `helperOf` set. The job
  that asked gives its turn on the model away while they work (`aside` in `jobs.ts`) and gets it back first, so on one card helpers take
  turns on the loaded model; the mesh may place some on other PCs, and those run at the same time. When an answer changed code that nobody
  has looked at, Atlas starts a checker itself, hands its findings back to be repaired, and checks at most twice.
- **Team** (`parts/team.ts`): which model does which part of the work in a workspace, and whether one on the internet may. The owner's
  yes is a question of the tool registry that only Atlas can bring up; it covers one answer, and what it rests on is looked at again
  while the model works. Without a yes the usual model does the part and the answer says so. The tool `ask_expert` puts one question
  to a stronger model.
- **Pictures of a project** (`parts/project-pictures.ts`, `project-pictures.ts`, screen in `ui/ws-pictures.js`): the tool `make_pictures`
  takes all pictures of a request at once, gives the turn of the answer away (`ctx.aside`), has them made and takes the turn back. Work that is
  built in parts collects them in `conduct.pictures`; plain grey ones stand in until they are made at the end.
- **Second opinion** (`parts/online-review.ts`, `review.ts`, screen in `ui/ws-second.js`): a model the owner chose looks at finished work.
  `review.ts` is pure: it packs the request, the changes and the files around them (`codeMap.around`), reads the answer, and keeps a
  fault as "placed" only when the code it quotes is really in the file. The part shows the package, sends it only with the mark of the
  package that was shown, and starts the repair as an ordinary job with the check on. Changes that were written out exactly are made by
  Atlas before the model's first step, as a part of that answer, so small models only do what is left. Packages and opinions are kept in
  memory only. Try the screens with `node tools/dev/demo-second.ts`.
- **Main model and checker** (`primary` and `backup` in the code, same part, setting `coding.models`, `/api/coding-models`): two models for coding in all projects. The
  checker is the reviewer of every project that has none of its own, and never a model on the internet. It differs in three things: it also
  gets work that ended early, it gets what Atlas's own checks saw to be wrong (`broken`) and repairs that too when it names no fault, and
  the repair is done by the checker and not by the model that did the work. It does so once for each piece of work, and never looks at its
  own work by itself. Swapping the two on the card is left to the Governor. The main model is only what "Answered by" starts with. Try it with
  `ATLAS_DEMO_BACKUP=1 node tools/dev/demo-second.ts`.
- **Ways of working** (`flows.ts`, `parts/flows.ts`): a plan with tools that only look, the owner's yes, then the usual request of the Workspace with that plan in it, and how its check stands. Every step is an ordinary job. One at a time in a workspace; on disk (`flows.json`) only while unfinished, and shown as stopped after a restart.
- **Safeguards** (`guards.ts`): what the owner may lift, for how long, and for whom it counts. Each part asks `lifted(id, request)`
  at the moment it matters.
- **What this PC refuses** (`content.ts`): looked at in `jobs.ts` when a request comes in and again at each turn in line, so every
  way in is covered. Quick rules say no, yes, or unclear; an unclear request is judged by a text model here before anything else.
  A picture waits while a text model judges it. A verdict is remembered by fingerprint, in memory, so rounds of the same work are judged once.
  A refusal carries its kind (`refused`) to the asking PC, which says it in its own words and asks no third PC.
- **GitHub** (`github.ts`): the owner's repositories, issues and pull requests through GitHub's documented address, for the
  repository a workspace sends to.
- **Email** (`email.ts`, `mail/`): the owner's mailboxes. `mail/wire.ts` speaks IMAP and SMTP, `mail/message.ts` reads and writes one email,
  `mail/check.ts` looks a draft over without a model. The rules for sending are in `Email.send()`, the only place an email goes out.
  `tools/dev/fake-mail.ts` is a stand-in mail service, and `tools/dev/try-email.ts` gives a real model seven email jobs on it.
- **Local address** (`api.ts`): the routes the screens use, with the sign-in and request checks.
- **Conversations** (`talks.ts`, `parts/talks.ts`, `src/ui/talks.js`): the owner's own ones from Try it, Home and each workspace, one file each with a version number, so that they can be
  found, renamed, gone on with and deleted. Home writes its own in the core; Try it and the Workspace send theirs, and an answer that ends while no screen is open is filled in by the core.
- **How the screens look** (`parts/screens.ts`, `src/ui/keep.js`): text size, colours, column widths and the like are kept by the core.
  A browser would lose them, because the port, and so the web address, changes at every start. Do not use the browser's own storage.
- **Store** (`store.ts`): one SQLite file in the data folder for settings, jobs, usage and the
  record of changes.

## Code map ("What Atlas knows about your files")

Local models often have room for only a few thousand words, so reading a project file by file to find
one function uses most of it up. The code map (`codemap.ts`, with the tools in `parts/code-map.ts`) is a
small index of the code in each workspace that a brain can ask instead.

- **How it is built.** The workspace is walked with the same rules the file tools use: files that usually
  hold passwords, git's own folder, hidden folders, package and build folders (such as `node_modules` and
  `dist`) and links are left out. Each code file has its comments and strings blanked out, then careful
  patterns for each language find what it defines (functions, classes, methods, types, constants), what it
  imports, and which names it mentions on which lines. JavaScript, TypeScript, Python, Go, Rust, Java, C#, C,
  C++, PHP and Ruby each have their own patterns; a few other languages get a simple general one.
- **What it keeps.** One file per workspace in the data folder, `codemap/<workspace id>.json`: file names,
  sizes and times, and for each definition its name, kind, lines and one-line signature (up to 160
  characters). Never whole files, never sent anywhere. A workspace's map is deleted once the workspace is removed.
- **Keeping it fresh.** Nothing runs in the background. When a tool is used and the map was last checked
  more than about ten seconds ago, the files are looked at again by size and time, and only changed ones
  are read. The work is done in small slices so the rest of Atlas keeps answering.
- **The three tools** (group "Code map", look only): `code_find` (where a name or file is defined and used,
  and the function each use is in), `code_impact` (what uses it, what uses those, the files that import it,
  and the tests that touch any of these) and `code_outline` (one file's definitions in order, or an overview
  of the whole workspace). Answers are plain text of about 3,000 characters at most and say when something
  was left out. They are offered to the owner's brain only, right after the Files tools.
- **Screens.** `GET /api/codemap` says, for each workspace, how many files and names are mapped, in which
  languages, and when. `POST /api/codemap/rebuild` throws a map away and builds it again (it needs the PIN
  when one is set). Screens are told when a build starts and ends, with counts only.
- **Limits.** Matching is by name and by imports, not by a compiler: things with the same name are told apart
  where the imports show which is meant, a method called `run` can still match another `run`, and code written in unusual ways can be missed. The
  answers say so. Files over 400 KB and anything past the first 20,000 code files are left out, and the
  answers name that too. It is a guide to where to look, to be checked by reading the file.

## Rules the code keeps

- Files of the core use `src/core/rooms/fs.ts` in place of `node:fs`, and `src/core/programs.ts` in place of `node:child_process`. The core is held to
  its own folders (`src/core/lock.cjs`), and only these two know how to reach a folder of the owner and how to start a program without passing the lock on.
  `ATLAS_ROOMS=1` sends the workspace files of any test through the helpers.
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
| Sign-in key, engine key, connector keys and sign-ins, pool keys | the data folder, readable by the owner's account only |
| The owner's own conversations | the data folder, `spaces/conversations/`, readable by the owner's account only |
| Downloaded models | the data folder, `models/` |
| Kept earlier versions of workspace files | the data folder, `workspace-kept/` |
| Code maps (names and lines only) | the data folder, `codemap/` |
| Solutions that worked (requests and changed lines) | the data folder, `solutions.json`, readable by the owner's account only |
| Adapters, with their history and what is turned on | the data folder, `adapters/` |
| Engines | the app's `engines/` folder |
