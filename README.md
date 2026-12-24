# Atlas AI Command

**Your own AI, running on your own computer, with one calm control panel.**

Atlas runs AI models on your PC, decides what is on the graphics card so two models never
fight over it, lets a model use tools only with your say-so, and gives the computer's owner
one switch to take the machine back at any moment. You can invite family and friends to use
it, answer them in your chat rooms, and link several PCs into a pool that shares work.

It is built for a home, and made to be easy for people who are not technical.

> **Beta.** All of Atlas is in beta. This page is kept in step with the code as we build, so things
> change often and some of it may break. The core and the screens work and are tested on Windows with
> an NVIDIA card. Several parts have only been tested with stand-ins, not for real. Read [What works today](#what-works-today) and
> [What has been tested](#what-has-been-tested) before relying on it.

![The Mesh window: every PC, its models and its queue](docs/screenshots/mesh.png)

![The Dashboard, Night theme](docs/screenshots/dashboard-night.png)

| | |
|---|---|
| ![Day theme](docs/screenshots/dashboard-day.png) | ![Try it](docs/screenshots/try-it.png) |
| ![Tools](docs/screenshots/tools.png) | ![People](docs/screenshots/people.png) |
| ![Pool](docs/screenshots/pool.png) | ![Safety](docs/screenshots/safety.png) |

## What it does

- **One application.** The engines that run text and picture models are inside Atlas. You do
  not install, start or update any other AI program.
- **A first-start guide.** Atlas looks at your computer, suggests a model that fits it,
  downloads it for you, and walks you through the few choices that matter.
- **One decision-maker for the graphics card.** Atlas measures free graphics memory before
  every load. Models that fit together stay loaded together; models that do not take turns.
- **The owner switch.** Four positions: **Open**, **Pause** (stop now and keep the place),
  **Finish, then hold**, and **Stop**. Pause really frees the graphics card, and a paused
  answer carries on from the word where it stopped.
- **Tools, with you in charge.** A model can read files in folders you chose, set reminders,
  work out sums, read a web page, run a command or use a tool you made yourself. Each tool is
  Ask first, Allow or Off. Anything that runs a program asks every time, unless you
  said "do not ask again" for that exact command, let Atlas work freely in that folder, or marked your own tool as trusted.
- **As much freedom as you give.** For each folder you choose: look only, ask before every change, or work freely. A model that
  works freely changes files, runs commands and tests, and tries its work without a question each time, with reduced rights.
- **A real browser for its work.** A model opens the pages it makes, starts a project's own server and uses the site like a
  person would, and can open websites when you say yes. For tests that need a browser of their own, a button installs Chromium.
- **Your PC, your rules.** Every safeguard you meet while working can be lifted: for 15 minutes, an
  hour, eight hours, or until you put it back. Atlas tells you the risk first, and a line at the top
  of every screen shows what is off. Each person decides this for their own PC only.
- **Your PC does not make just anything for others.** Nude or sexual pictures, help with weapons and other harmful
  requests from people and PCs you share with are refused, and the asker is told so. On from the start; you choose what
  is refused. It is a fence, not a guarantee: see [SECURITY.md](SECURITY.md).
- **Coding with somebody else's model.** Pick a model on a friend's PC and work in a folder on
  yours. The model thinks there; your own Atlas reads and writes the files and runs the commands
  here, and asks you first.
- **GitHub.** Put a project on GitHub, send and get versions, work with branches, issues and pull
  requests, from the screens or by asking a model.
- **A workspace.** Open a folder, read and change files with earlier versions kept, use
  version history, and ask Atlas about the code in front of you.
- **A code map.** Atlas keeps an index of the code in each workspace on your PC, so a model
  can ask where something is defined, what uses it and what a change could break, without
  reading every file. This matters most for local models with small memory. Matching is by
  name, so it is a guide, not a compiler.
- **Careful commands.** A command a model asks to run gets reduced rights: it cannot change
  your Documents, your settings or other folders. What this stops differs by system, and on
  Windows it does not stop reading. [SECURITY.md](SECURITY.md) says exactly what holds.
- **Starting by itself.** A switch to start Atlas when you sign in. For an always-on PC
  there is an advanced option to run Atlas as a background service under its own account;
  see [docs/STARTUP.md](docs/STARTUP.md).
- **Connectors.** A list of services Atlas can link to, each one off until you add it.
- **People and groups.** Invite someone with a one-time code. They get their own page, their
  own daily limit, and wait their turn behind your own work. They can ask questions, make pictures
  and download files a model writes for them. They never see your settings, files or each other.
- **Chat rooms.** Atlas can answer in Matrix rooms, with end-to-end encryption.
- **Mesh.** Leave the choice to Atlas: it picks the best model for each request across all your linked PCs, balances the
  load, and says why. A live map shows every PC and its queue.
- **Pools.** Link several PCs whose owners trust each other. A request that would wait on a
  busy PC can be answered by a free one. The PCs talk straight to each other, with no server
  in the middle. See [docs/SHARING.md](docs/SHARING.md).
- **Usage, not content.** Who asked, which brain, how long it waited and ran. What was asked
  and answered is not kept.
- **It watches the heat.** The Dashboard shows how warm the graphics card is, where the card tells it (NVIDIA and AMD cards, and Intel cards of their own), and warns at a level
  you set. If it gets hotter than your limit, Atlas pauses its models and keeps their place. The processor is watched
  too, whether Intel or AMD: on Linux by itself, on Windows if you run the free Libre Hardware Monitor. That program can also
  tell the temperature of an AMD or Intel card on Windows, once Atlas recognizes the card. Tried with stand-ins only, not on AMD or Intel hardware.
- **Safety you can see.** A Safety screen says in plain words what is protected. It starts at
  "This PC only", and sharing of every kind is off until you turn it on. An optional PIN
  guards changes.
- **Simple and Detailed views, Night and Day themes, five text sizes**, a desktop window and
  a tray icon.

## What you need

| | |
|---|---|
| Computer | Windows 10 or 11 (tested). Linux and Apple-silicon Macs are written for but **not yet tested** with real models. |
| Processor | Intel or AMD, 64-bit. Both use the same programs. How the temperature of an AMD processor is read has only been tried with stand-ins. On Ryzen processors the first warning is set higher, because they are made to run at up to 95 °C. |
| Graphics card | An NVIDIA card with 6 GB or more is what has been tested. AMD, Intel and other cards that support Vulkan use a different engine build. Atlas measures them on Windows and Linux and uses the card it measures when there are several, but this has only been tried with stand-ins, not on real AMD or Intel hardware. On Linux the engine needs the system's Vulkan driver (the `.deb` brings it; from the source code on Ubuntu: `sudo apt install libvulkan1 mesa-vulkan-drivers`), and your account needs to be in the `render` group; Atlas says so when something is missing. With no card, small text models still run on the processor, slowly; pictures take many minutes there, and videos are not offered. |
| Software | Nothing with the installer. From the source code: [Node.js](https://nodejs.org) version 24 or newer, and [git](https://git-scm.com). |
| Disk space | About 3 GB for Atlas and its engines, plus the models you choose (a small text model is about 3 GB). |

## Install

Download one file from the [releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases) and open it. Everything
is inside: no git, no Node.js, no CUDA. The page says which file is for which computer, and how to
use Atlas on a Linux server without a screen (`atlas-server`).

- **Windows:** the Setup file. It is not signed yet, so Windows asks first: **More info**, then **Run anyway**.
- **Linux:** the `.deb` for Ubuntu, Debian and Mint, or the `.AppImage` for others.

How the installers are made and tried: `tools/installer` and `.github/workflows/installers.yml`.

## Or start it from the source code

Open a terminal (on Windows: press Start, type `powershell`, press Enter) and type these lines
one at a time:

```
git clone https://github.com/jeremy-nightcurrentlabs/atlas-ai-command.git
cd atlas-ai-command
npm install
npm start
```

**On Ubuntu Server 26.04 with an AMD card and no desktop**, follow the [step by step guide (PDF)](docs/guides/atlas-ubuntu-server-amd.pdf) instead.
It has not been tried on a real AMD card yet.

**Put the folder inside your own user folder** (for example `C:\Users\you\atlas-ai-command`),
not at the top of the `C:` drive. Folders at the top of the drive can usually be changed by
every account on the computer; the Safety screen will warn you if that is the case.

A window opens with a short setup guide and an Atlas icon appears in the tray, near the clock. Closing
the window leaves Atlas running; choose **Quit** from the tray icon's menu to stop it and free
the graphics card.

`npm install` also puts the model engines for your computer inside the application's own
`engines` folder (a download of about 1 GB for an NVIDIA card and under
100 MB for any other, once). Each file is checked against a fingerprint written in the source code and refused
if it differs. After that Atlas needs no download to run.

## Add your first brain

A "brain" is a model that can answer or draw. The first-start guide offers one that fits your
computer and downloads it. You can add more at any time:

- **Models** screen: a list of models with a plain note on how well each fits this computer.
  Press Download and Atlas does the rest. Each model has its own licence: read it.
  *Making pictures* has nine picture models. Only Z-Image Turbo has been run on a real card by this
  project so far; the others say so on their card. *Making
  videos* has four video models, set up from the engine's own guide; none of them has been run on a real
  card by this project yet. *Show abliterated models* adds text models whose
  built-in refusals were taken out. They stay hidden until you tick it and are never recommended.
- **Brains** screen, *A model file on this PC*: for a model file you already have.
- **Brains** screen, *Models already on this PC* and *A model server*: for models another
  program downloaded earlier, or a server you already run. While "Where may Atlas send your
  work?" is set to "This PC only", only servers on this computer are accepted.

Pictures need a picture model. Some are three files (the picture model, a text encoder and a
"VAE"); Atlas fetches or asks for each.

Videos need a video model from the **Models** screen (about 7 to 28 GB, three or four files). Atlas then makes
short videos without sound from a description, on this PC and for the owner only. It takes a graphics card,
a good deal of ordinary memory, and many minutes for each video.

## Try it

1. **Try it** screen: pick your brain and ask something. The first answer waits a few seconds
   while the model loads.
2. While an answer is being written, press **Pause** on the Dashboard or in the tray menu. The
   words stop and the graphics memory dial drops to empty. Press **Open**: the same answer
   carries on.
3. Ask for an answer and a picture at the same moment and watch the Dashboard: the two models
   take turns, and "Recent decisions" says why in plain sentences.
4. **Activity** and **Usage** show what ran. **Safety** shows what is protected.

## What works today

| Part | State |
|---|---|
| Core service, screens, desktop window and tray icon | Working |
| Built-in text and picture engines, model list with downloads | Working |
| Short videos from a description, on this PC | Built and tested with a stand-in engine; not yet run with a real video model |
| Graphics card decision-maker, jobs that pause and continue, owner switch | Working |
| First-start guide, Safety screen, PIN | Working |
| Tools with approvals, your own tools, reminders, commands in a workspace | Working |
| Workspace with files and version history | Working |
| Connectors | Working; signing in with an account is new and tested with a stand-in service only |
| People, groups, invitations, the sharing door | Working; not yet tried from a second device |
| Matrix chat rooms with end-to-end encryption | Built; not yet tried on a real server |
| Pools of several PCs | Built; not yet tried between two real PCs |
| Working on your files with a model on another PC | Built; tested with two copies of Atlas and stand-in models on one Windows PC |
| Safeguards you can lift for a while | Working |
| Refusing harmful requests from other people | Built; tested with stand-in models, not yet with real models or between real PCs |
| GitHub: repositories, issues, pull requests | Built; tested against a stand-in, not yet with a real account |
| Files a model writes, as downloads for invited people | Working; not yet tried from a second device |
| Helpers in a workspace (builder, looker, checker), and the check of changed code | Built; tested with stand-in models, also between two copies of Atlas on one PC |
| A dependable workspace: a list of what was asked for, project notes (AGENTS.md), adding something while it works, undo for a whole answer | Built; tested with stand-in models |
| The mesh: live queues, automatic choice of model and PC, rankings, node map | Built; tested with stand-in models on one Windows PC; not yet tried between real PCs, with real models, or on Linux |
| Public pools and a hosted meeting place | Planned, not built |
| Installer, signed downloads | Not built yet |
| A phone app | Not built yet |

## What has been tested

Be clear about this before relying on it.

- **Automatic tests** (no graphics card needed): 318 tests, passing on Windows 11. Encrypted chat needs
  the [Microsoft Visual C++ runtime](https://aka.ms/vc14/vc_redist.x64.exe); without it, four of them fail.
  On Linux (Debian in WSL, as an ordinary user) the version before the mesh passed; the mesh has not been run there yet. Run
  them with `npm test`.
- **Careful commands:** tried with real commands on Windows 11 (low integrity) and on Linux
  (bubblewrap), and attacked by an independent reviewer over four rounds, with the holes
  found fixed. Known limits are listed in [SECURITY.md](SECURITY.md).
- **Running as a service:** really installed, checked and removed on Linux (systemd). On
  Windows the service and its installer are written but have NOT been run for real.
- **Real models on a real card:** on one Windows 11 laptop with an NVIDIA RTX 4060 (8 GB):
  text answers, pictures, several jobs taking turns without overfilling the card, pausing a
  real answer mid-sentence and continuing it, stop, recovery after an engine was killed, and
  a real model using real tools (a sum, the time, a reminder).
- **Tested only with stand-ins on one computer:** the sharing door, Matrix chat, and pools.
  They have not been tried over a real network, against a real chat server, or between two
  real PCs.
- **Not tested:** anything on macOS (including careful commands and the service there); real models, the window and the tray on Linux; real AMD
  or Intel cards; cards of other sizes; running for days.

## Privacy and security

Atlas's own screens answer on your computer only, need a sign-in for every request, and keep
counts, not content. Sharing with other people or other PCs is off until you turn it on, and
then uses one private network address that you choose. [SECURITY.md](SECURITY.md) says exactly what it does and does not protect against,
and how to report a problem privately.

## How it is built

- **Language:** TypeScript, run directly by Node.js 24. There is no build step. The core uses
  what is built into Node.js for the database, web server and tests, plus one package for
  chat encryption.
- **Desktop shell:** Electron, used only for the window and the tray icon.
- **Engines:** one process per loaded model. Stopping the process is what frees graphics
  memory, which is why Pause can be trusted.
- **Layout:** `src/core` (the service), `src/ui` (the screens), `src/desktop` (window and
  tray), `test` (automatic tests), `tools` (developer tools).

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The engines, the contract any engine
must keep, and the plan for engines of our own are in [docs/OWN-ENGINE.md](docs/OWN-ENGINE.md). The look and its rules are in
[docs/BRAND.md](docs/BRAND.md). Sharing and pools are in [docs/SHARING.md](docs/SHARING.md), chat
rooms in [docs/MATRIX.md](docs/MATRIX.md). How big expert models are shared between the graphics card and
ordinary memory is in [docs/MODEL-SPLITTING.md](docs/MODEL-SPLITTING.md). The technical papers are
in [docs/papers](docs/papers/README.md).

## Commands

| Command | What it does |
|---|---|
| `npm start` | The desktop window and tray icon |
| `npm run core` | The core alone, for a machine with no screen |
| `npm test` | The automatic tests |
| `npm run service -- status` | The advanced service option: `status`, `install` or `remove` (see docs/STARTUP.md) |
| `npm run engines` | Fetch the engines again (add `cuda`, `vulkan`, `cpu` or `metal` to choose kinds) |
| `npm run engine-check -- <program>` | Check any engine against Atlas's engine contract |
| `npm run evidence` | The real-card proofs |
| `node tools/dev/demo.ts` | Atlas with pretend engines and a pretend card, for working on the screens |

## Contributing

Reports from systems the maintainers do not have are the most valuable help right now:
macOS, Linux desktops, AMD and Intel cards. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits and licence

Atlas AI Command is released under the [MIT licence](LICENSE). Copyright 2026 NightCurrent Labs LLC.

The model engines shipped inside Atlas today are the work of the [llama.cpp](https://github.com/ggml-org/llama.cpp) and
[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) projects, both MIT
licensed. Atlas does not include any AI model. Full list in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Atlas AI Command is an independent project and is not affiliated with any of the projects or
companies named here.
