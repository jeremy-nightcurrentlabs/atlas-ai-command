# Atlas AI Command

**Your own AI, running on your own computer, with one calm control panel.**

Atlas runs AI models on your PC: ask questions, make pictures, and let a model work on your projects. It shares
the graphics card fairly, asks before a model does anything that matters, and gives you one switch to take the
machine back at any moment. You can invite family and friends, and link several PCs into a mesh that shares the work.

It is built for a home, and made to be easy for people who are not technical.

**[Download the beta](https://atlasaicommand.com/download.html)** for Windows or Linux · [Website](https://atlasaicommand.com/) · [Guides](https://atlasaicommand.com/guides/) · [Questions](https://atlasaicommand.com/faq.html) · [What works today](#what-works-today) · [Security](SECURITY.md)

> **Beta.** Things change often and some of it may break. Text models, pictures and the coding workspace have run
> with real models on Windows with NVIDIA cards. AMD and Intel cards are supported, but nobody has tried Atlas on a real one yet, and
> several other parts have only been tested with stand-ins. Read [What works today](#what-works-today) and
> [What has been tested](#what-has-been-tested) before relying on it.

![The Dashboard: the owner switch, the graphics card, what is running and how warm it is](docs/screenshots/dashboard-night.png)

## A look around

### Hand a model a whole project

Open a folder and say what you want. The model keeps a list of what you asked for, changes the files, opens the page it made and
uses it like a person would, and a second helper checks the work. The live preview shows the result, and one button takes its file changes back.

![The Workspace: files, a live preview of the page, and the finished list of what was asked for](docs/screenshots/workspace.png)

### Let your PCs share the work

Link the PCs you trust. Atlas picks the best model for each request across all of them, balances the load, and says why.
The live map shows every PC and its queue.

![The Mesh window: four linked PCs, their models and their queues](docs/screenshots/mesh.png)

### And the rest

| | |
|---|---|
| ![Try it](docs/screenshots/try-it.png)<br>**Try it.** Ask a question or have a picture made. Atlas says which model it chose and why. | ![Models](docs/screenshots/models.png)<br>**Models.** What suits your computer, with a plain note on how well each one fits. |
| ![People](docs/screenshots/people.png)<br>**People.** Invite family and friends with a one-time code. | ![Safeguards](docs/screenshots/safeguards.png)<br>**Safeguards.** Everything a model may not do without you, and what you may lift for a while. |
| ![Safety](docs/screenshots/safety.png)<br>**Safety.** What is protected, in plain words. | ![Usage](docs/screenshots/usage.png)<br>**Usage.** Who used Atlas and how much. Never what was asked. |
| ![Tools](docs/screenshots/tools.png)<br>**Tools.** Each one is Ask first, Allow or Off. | ![The Day theme](docs/screenshots/dashboard-day.png)<br>**Night and Day themes**, and five text sizes. |

More pictures: [the Simple view](docs/screenshots/simple-view.png), [Brains](docs/screenshots/brains.png), [Pool](docs/screenshots/pool.png)
and [the page invited people see on their phone](docs/screenshots/phone.png).

*These are the real screens of version 0.1.0-beta.1, with made-up people, PCs and projects. The answers and the picture come from stand-ins, not from a real model.*

## What it does

### Models and your graphics card

- **One application.** The engines that run text, picture and video models are inside Atlas. You do
  not install, start or update any other AI program.
- **A first-start guide.** Atlas looks at your computer, suggests a model that fits it,
  downloads it for you, and walks you through the few choices that matter.
- **One decision-maker for the graphics card.** Atlas measures free graphics memory before
  every load. Models that fit together stay loaded together; models that do not take turns.
- **The owner switch.** Four positions: **Open**, **Pause** (stop now and keep the place),
  **Finish, then hold**, and **Stop**. Pause really frees the graphics card, and a paused
  answer carries on from the word where it stopped.
- **Models bigger than your card.** Models of experts can share the work between the graphics card and ordinary memory and still be
  quick. On a 16 GB RTX 4080, a 37 GB model wrote 88 tokens a second ([how it works](docs/MODEL-SPLITTING.md)).
- **Pictures and short videos.** Describe what you want to see. Pictures can also be made for people you invited, if you allow it; videos are
  new and for you only.
- **Long conversations.** When a conversation gets close to full, Atlas sums up the older part by itself and carries on.
- **It watches the heat.** The Dashboard shows how warm the graphics card is, where the card tells it (NVIDIA and AMD cards, and Intel cards of their own), and warns at a level
  you set. If it gets hotter than your limit, Atlas pauses its models and keeps their place. The processor is watched
  too: on Linux by itself, on Windows if you run the free Libre Hardware Monitor, which can also
  tell the temperature of an AMD or Intel card there.

### Working on your projects

- **A workspace.** Open a folder, read and change files with earlier versions kept, use
  version history, and ask Atlas about the code in front of you. A web page runs in a live preview beside your files.
- **A coding agent that finishes the job.** A model keeps a list of what you asked for and may only tick a line after saying what
  it saw. It hears at once when its code is broken, can hand parts to helpers, and changed code is checked before the answer ends. You can add
  something while it works, give it notes about the project (`AGENTS.md`), and undo everything one answer changed.
- **Proof.** Say what you want made: a web page, such as a small game or a calculator, or a set of functions. You agree
  once to what "done" means. A model writes an exam, most of it secret, and the exam is sealed before the work begins. Then
  Atlas tries until one passes or the time you allowed is over. It opens each try in a closed test room and hands over the first one
  that passes everything, with a signed card that says what was checked and what was not. An exam can be wrong too: you can read it
  afterwards. A pass is not a guarantee. See [docs/PROOF.md](docs/PROOF.md).
- **A real browser for its work.** A model opens the pages it makes, starts a project's own server and uses the site like a
  person would, and can open websites when you say yes. For tests that need a browser of their own, a button installs Chromium.
- **As much freedom as you give.** For each folder you choose: look only, ask before every change, or work freely. A model that
  works freely changes files, runs commands and tests, and tries its work without a question each time, with reduced rights.
- **A code map.** Atlas keeps an index of the code in each workspace on your PC, so a model
  can ask where something is defined, what uses it and what a change could break, without
  reading every file. This matters most for local models with small memory. Matching is by
  name, so it is a guide, not a compiler.
- **GitHub.** Put a project on GitHub, send and get versions, work with branches, issues and pull
  requests, from the screens or by asking a model.
- **Tools, with you in charge.** A model can read files in folders you chose, set reminders,
  work out sums, read a web page, run a command or use a tool you made yourself. Each tool is
  Ask first, Allow or Off. Anything that runs a program asks every time, unless you
  said "do not ask again" for that exact command, let Atlas work freely in that folder, or marked your own tool as trusted.
- **A home assistant.** Reminders in plain words, looking for things and used cars at your price
  (once, or every few hours until something turns up), trivia and a guess-the-price game. On the
  Home screen, and in a chat room on your phone. Searching needs your own keys for two outside services.
- **Connectors.** A list of services Atlas can link to, each one off until you add it.

### Sharing with people and PCs

- **People and groups.** Invite someone with a one-time code. They get their own page, their
  own daily limit, and wait their turn behind your own work. They can ask questions, make pictures
  and download files a model writes for them. They never see your settings, files or each other.
- **Mesh.** Leave the choice to Atlas: it picks the best model for each request across all your linked PCs, balances the
  load, and says why. A live map shows every PC and its queue.
- **Pools.** Link several PCs whose owners trust each other. A request that would wait on a
  busy PC can be answered by a free one. The PCs talk straight to each other, with no server
  in the middle. See [docs/SHARING.md](docs/SHARING.md).
- **Coding with somebody else's model.** Pick a model on a friend's PC and work in a folder on
  yours. The model thinks there; your own Atlas reads and writes the files and runs the commands
  here, and asks you first.
- **Chat rooms.** Atlas can answer in Matrix rooms, with end-to-end encryption.

### Staying in charge

- **Safety you can see.** A Safety screen says in plain words what is protected. It starts at
  "This PC only", and sharing of every kind is off until you turn it on. An optional PIN
  guards changes.
- **Your PC, your rules.** Every safeguard you meet while working can be lifted: for 15 minutes, an
  hour, eight hours, or until you put it back. Atlas tells you the risk first, and a line at the top
  of every screen shows what is off. Each person decides this for their own PC only.
- **Your PC does not make just anything for others.** Nude or sexual pictures, help with weapons and other harmful
  requests from people and PCs you share with are refused, and the asker is told so. On from the start; you choose what
  is refused. It is a fence, not a guarantee: see [SECURITY.md](SECURITY.md).
- **Careful commands.** A command a model asks to run gets reduced rights: it cannot change
  your Documents, your settings or other folders. What this stops differs by system, and on
  Windows it does not stop reading. [SECURITY.md](SECURITY.md) says exactly what holds.
- **Usage, not content.** Who asked, which brain, how long it waited and ran. What was asked
  and answered is not kept, except on the Proof screen, which keeps a proof until you delete it.
- **Updates inside Atlas.** "Look for a new version" at the bottom of every screen shows what is new, downloads it, checks it and
  installs it. Each step waits for your press, and your models, chats and settings stay.
- **Starting by itself.** A switch to start Atlas when you sign in. For an always-on PC
  there is an advanced option to run Atlas as a background service under its own account;
  see [docs/STARTUP.md](docs/STARTUP.md).
- **Simple and Detailed views, Night and Day themes, five text sizes**, a desktop window and
  a tray icon.

## What you need

| | |
|---|---|
| Computer | Windows 10 or 11 (used with real models on Windows 11), or 64-bit Linux (installed and opened on Ubuntu, not yet used with a full-size model). There is no Mac version to download yet; the code for Apple-silicon Macs is written but **not tested**. |
| Processor | Intel or AMD, 64-bit. Both use the same programs. On Ryzen processors the first temperature warning is set higher, because they are made to run at up to 95 °C. |
| Graphics card | **NVIDIA** with 6 GB or more: tried on real cards. **AMD, Intel Arc and other cards with Vulkan:** supported on Windows and Linux with an engine of their own, but not tried on a real one yet. With several cards, Atlas uses the one it measures, and a real card comes before graphics built into the processor. If something is missing, Atlas runs on the processor and the Dashboard says what to install. **No card:** small text models still run, slowly; pictures take many minutes, and videos are not offered. |
| Driver | The normal, current driver of your card. On Linux, AMD and Intel cards also need the system's Vulkan driver (the `.deb` brings it; from the source code on Ubuntu: `sudo apt install libvulkan1 mesa-vulkan-drivers`), and your account must be in the `render` group. |
| Software | Nothing with the installer. From the source code: [Node.js](https://nodejs.org) version 24 or newer, and [git](https://git-scm.com). |
| Disk space | About 3 GB for Atlas and its engines, plus the models you choose (a small text model is about 3 GB). |

## Install

Download one file from the [releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases) and open it. Everything
is inside: no git, no Node.js, no CUDA. AI models are not included; you choose them in Atlas.

| Your computer | File | What to do |
|---|---|---|
| Windows 10 or 11 | `Atlas-Setup-….exe` | Open it. It is not signed yet, so Windows asks first: **More info**, then **Run anyway**. |
| Ubuntu, Debian or Mint | `Atlas-….deb` | `sudo apt install ./Atlas-*.deb`, then open **Atlas AI Command** from your applications. A last line about "Permission denied" from apt is harmless: Atlas is installed. |
| Another Linux with a screen | `Atlas-….AppImage` | Allow it to run in its file properties, then double-click it. |
| A Linux server without a screen | `Atlas-….deb` | Install it the same way, then type `atlas-server`. It says how to open Atlas from your own computer over SSH. |

A window opens with a short setup guide and an Atlas icon appears in the tray, near the clock. Closing
the window leaves Atlas running; choose **Quit** from the tray icon's menu to stop it and free
the graphics card. Your models, chats and settings are kept when you update or remove Atlas.

What changed in each beta is in [CHANGELOG.md](CHANGELOG.md). Older betas stay on the releases page, and Atlas shows its version at the bottom of its window.

How the installers are made and tried: `tools/installer` and `.github/workflows/installers.yml`.

## Or run it from the source code

You need [Node.js](https://nodejs.org) 24 or newer and [git](https://git-scm.com). Open a terminal (on Windows: press Start, type `powershell`, press Enter) and type these lines
one at a time:

```
git clone https://github.com/jeremy-nightcurrentlabs/atlas-ai-command.git
cd atlas-ai-command
npm install
npm start
```

**On Ubuntu Server 26.04 with an AMD card and no desktop**, there is a [step by step guide (PDF)](docs/guides/atlas-ubuntu-server-amd.pdf).
It has not been tried on a real AMD card yet.

**Put the folder inside your own user folder** (for example `C:\Users\you\atlas-ai-command`),
not at the top of the `C:` drive. Folders at the top of the drive can usually be changed by
every account on the computer; the Safety screen will warn you if that is the case.

To get a newer version later: quit Atlas, then type `git pull`, `npm install` and `npm start` in that folder. A copy started from the
source code keeps its own data, so an installed Atlas starts fresh beside it.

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
| Built-in text and picture engines, model list with downloads | Working on NVIDIA cards |
| AMD, Intel and other cards, on Windows and Linux | Built; tested with stand-ins and a simulated card, not yet on a real AMD or Intel card |
| Big expert models shared between the card and memory | Working; measured on one PC with an RTX 4080 |
| Short videos from a description, on this PC | Built and tested with a stand-in engine; not yet run with a real video model |
| Graphics card decision-maker, jobs that pause and continue, owner switch | Working |
| First-start guide, Safety screen, PIN | Working |
| Tools with approvals, your own tools, reminders, commands in a workspace | Working |
| Workspace with files, version history and a live preview | Working |
| Home assistant: reminders in plain words, searches for things and cars, games | New; tested with stand-ins for the search services and the shops, not yet with real keys |
| Connectors | Working; signing in with an account is new and tested with a stand-in service only |
| People, groups, invitations, the sharing door | Working; not yet tried from a second device |
| Matrix chat rooms with end-to-end encryption | Built; not yet tried on a real server |
| Pools of several PCs | Built; not yet tried between two real PCs |
| Working on your files with a model on another PC | Built; tested with two copies of Atlas and stand-in models on one Windows PC |
| Safeguards you can lift for a while | Working |
| Refusing harmful requests from other people | Built; tested with stand-in models, not yet with real models or between real PCs |
| GitHub: repositories, issues, pull requests | Built; tested against a stand-in, not yet with a real account |
| Files a model writes, as downloads for invited people | Working; not yet tried from a second device |
| Helpers in a workspace (builder, looker, checker), and the check of changed code | Working; tried with a real model on one PC, and with stand-ins between two copies of Atlas |
| The coding agent: a list of what was asked for, project notes (AGENTS.md), adding something while it works, undo for a whole answer | New; an earlier version was tried with a real model, the newest repairs only with stand-ins |
| The mesh: live queues, automatic choice of model and PC, rankings, node map | Built; tested with stand-in models on one PC, on Windows and Linux; not yet tried between real PCs or with real models |
| Proof: an agreed list, a sealed exam, tries, a signed card | Built. Measured with real models on small jobs, and tried from a wish to a card with games and a small tool ([results](docs/PROOF.md#what-we-measured)). On 20 new small jobs 16 got a card, and 1 of those 16 was wrong |
| Public pools and a hosted meeting place | Planned, not built |
| One-file installers for Windows and Linux, and `atlas-server` | New, in beta; tried automatically on clean Windows and Ubuntu computers without a graphics card |
| Signed downloads, and a Mac version | Not built yet |
| A phone app | Not built yet |

## What has been tested

Be clear about this before relying on it.

- **Automatic tests** (no graphics card needed): on Windows 11, all 492 passed just before the installers were added.
  On Linux (an ordinary user in a container), 462 of 505 passed and none failed, the mesh included. 43 were left out, mostly because they
  need a window or belong to another system.
  Run them with `npm test`. From the source code on Windows, encrypted chat needs
  the [Microsoft Visual C++ runtime](https://aka.ms/vc14/vc_redist.x64.exe); the installer brings it.
- **The installers:** GitHub installs each one on a clean Windows and a clean Ubuntu computer, opens the window, gets an answer from a
  tiny model, tries `atlas-server`, and on Windows removes Atlas again. Those computers have no graphics card.
- **Proof and its test room:** the tests pass on Windows 11 and on Linux, and use real pages in the real test room. It was tried on Linux
  in a folder laid out as the installer does it, not yet in the installed app on Windows. On macOS it has not been tried.
- **Careful commands:** tried with real commands on Windows 11 (low integrity) and on Linux
  (bubblewrap), and attacked by an independent reviewer over four rounds, with the holes
  found fixed. Known limits are listed in [SECURITY.md](SECURITY.md).
- **Running as a service:** really installed, checked and removed on Linux (systemd). On
  Windows the service and its installer are written but have NOT been run for real.
- **Real models on real cards:** on a Windows 11 laptop with an NVIDIA RTX 4060 (8 GB):
  text answers, pictures, several jobs taking turns without overfilling the card, pausing a
  real answer mid-sentence and continuing it, stop, recovery after an engine was killed, and
  a real model using real tools (a sum, the time, a reminder). On a Windows 11 PC with an NVIDIA RTX 4080 (16 GB): a 37 GB expert
  model shared between the card and memory, and that model building and trying out web pages in the Workspace with helpers.
- **AMD, Intel and other cards:** finding and measuring the card was tested with stand-ins. The engine for them answered with tiny test
  models on a simulated card. No picture or video has been made with it yet, and no real AMD or Intel card has been used.
- **Tested only with stand-ins on one computer:** the sharing door, Matrix chat, and pools.
  They have not been tried over a real network, against a real chat server, or between two
  real PCs.
- **Not tested:** anything on macOS (including careful commands and the service there); full-size models and real cards on Linux; real AMD
  or Intel cards; making videos with a real model; cards of other sizes; running for days.

## Privacy and security

Atlas's own screens answer on your computer only, need a sign-in for every request, and keep
counts, not content. Sharing with other people or other PCs is off until you turn it on, and
then uses one private network address that you choose. [SECURITY.md](SECURITY.md) says exactly what it does and does not protect against,
and how to report a problem privately.

## How it is built

- **Language:** TypeScript, run directly by Node.js 24. There is no build step. The core uses
  what is built into Node.js for the database, web server and tests, plus one package for
  chat encryption.
- **Desktop shell:** Electron, used for the window and the tray icon, and for the closed rooms where pages made by a model are tried.
- **Engines:** one process per loaded model. Stopping the process is what frees graphics
  memory, which is why Pause can be trusted.
- **Layout:** `src/core` (the service), `src/ui` (the screens), `src/desktop` (window and
  tray), `src/marker` (the test room of Proof), `test` (automatic tests), `tools` (developer tools).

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
