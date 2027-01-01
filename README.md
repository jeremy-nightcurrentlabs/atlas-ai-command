<!-- The pictures at the top and in "How it works" are made by docs/readme/draw.py. The screens are shared with the website. -->

<h1 align="center">
  <a href="https://atlasaicommand.com/">
    <picture>
      <source media="(prefers-color-scheme: light)" srcset="docs/readme/header-day.svg">
      <img src="docs/readme/header-night.svg" alt="Atlas AI Command: your own AI, on your own computer" width="100%">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases"><img src="https://img.shields.io/github/v/release/jeremy-nightcurrentlabs/atlas-ai-command?include_prereleases&amp;filter=v*&amp;sort=semver&amp;label=version&amp;labelColor=0d1426&amp;color=b08422" alt="Newest version"></a>
  <a href="https://www.npmjs.com/package/atlas-ai-command"><img src="https://img.shields.io/npm/v/atlas-ai-command/next?label=npm&amp;labelColor=0d1426&amp;color=b08422" alt="Newest version on npm"></a>
  <a href="https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/actions/workflows/installers.yml"><img src="https://img.shields.io/github/actions/workflow/status/jeremy-nightcurrentlabs/atlas-ai-command/installers.yml?branch=main&amp;label=installers&amp;labelColor=0d1426" alt="Installers"></a>
  <a href="https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/actions/workflows/website.yml"><img src="https://img.shields.io/github/actions/workflow/status/jeremy-nightcurrentlabs/atlas-ai-command/website.yml?branch=main&amp;label=website&amp;labelColor=0d1426" alt="Website"></a>
  <a href="https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/jeremy-nightcurrentlabs/atlas-ai-command/ci.yml?branch=main&amp;label=checks&amp;labelColor=0d1426" alt="Automatic checks"></a>
  <a href="https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/jeremy-nightcurrentlabs/atlas-ai-command/codeql.yml?branch=main&amp;label=security%20search&amp;labelColor=0d1426" alt="Security search with CodeQL"></a>
  <a href="https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/actions/workflows/website-quality.yml"><img src="https://img.shields.io/github/actions/workflow/status/jeremy-nightcurrentlabs/atlas-ai-command/website-quality.yml?branch=main&amp;label=lighthouse&amp;labelColor=0d1426" alt="Lighthouse tests of the website"></a>
  <a href="#install"><img src="https://img.shields.io/badge/runs_on-Windows_%7C_macOS_%7C_Linux-b08422?labelColor=0d1426" alt="Windows, macOS and Linux"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/jeremy-nightcurrentlabs/atlas-ai-command?label=license&amp;labelColor=0d1426&amp;color=b08422" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://atlasaicommand.com/download.html"><b>Download the beta</b></a>
  &nbsp;·&nbsp; <a href="https://atlasaicommand.com/">Website</a>
  &nbsp;·&nbsp; <a href="https://atlasaicommand.com/guides/">Guides</a>
  &nbsp;·&nbsp; <a href="https://atlasaicommand.com/faq.html">Questions</a>
  &nbsp;·&nbsp; <a href="CHANGELOG.md">What changed</a>
  &nbsp;·&nbsp; <a href="SECURITY.md">Security</a>
</p>

Atlas AI Command is a free, open source program for Windows, macOS and Linux that runs AI models on your own PC. Ask questions, make pictures, or let a model work on a project in a folder you choose. The engines are inside, so there is no other AI program to install. It is built for a home, and for people who are not technical.

> **This is a beta.** Text models, pictures and the coding workspace have run with real models on two Windows 11 PCs with NVIDIA cards. No real AMD or Intel graphics card has run Atlas yet, nobody has used it on a Mac at home, and several other parts have only met stand-ins. See [what has been tried](#what-has-been-tried).

<picture>
  <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/dashboard-busy-day.webp">
  <img src="website/assets/shots/dashboard-busy-night.webp" alt="The Dashboard: the owner switch, the graphics card and the work that is running" width="100%">
</picture>

## You keep the switch

Four keys decide what AI may do on your PC. **Pause** really frees the graphics card, and **Open** carries on from the word where the answer stopped.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/switch-day.svg">
  <img src="docs/readme/switch-night.svg" alt="A moving picture of the owner switch: an answer is written, Pause stops it at a word and frees the graphics card, and Open carries on from the same word" width="100%">
</picture>

## Install

Download one file from the [releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases) and open it. You pick an AI model afterwards, in Atlas.

| Your computer | File | What to do |
| --- | --- | --- |
| Windows 10 or 11 | `Atlas-Setup-….exe` | Open it. It is not signed yet, so Windows asks first: **More info**, then **Run anyway**. |
| Windows 11 on arm64 (Snapdragon) | `Atlas-Setup-…-arm64.exe` | The same. |
| Mac with an Apple chip | `Atlas-…-mac-arm64.dmg` | Open it and drag Atlas into Applications. Then see [the first start on a Mac](#the-first-start-on-a-mac). |
| Mac with an Intel processor | `Atlas-…-mac-x64.dmg` | The same. |
| Ubuntu, Debian or Mint | `Atlas-…-amd64.deb` or `…-arm64.deb` | `sudo apt install ./Atlas-*.deb`, then open **Atlas AI Command** from your applications. |
| Fedora or openSUSE | `Atlas-…-x86_64.rpm` or `…-aarch64.rpm` | On Fedora: `sudo dnf install ./Atlas-*.rpm`. For openSUSE, see [the Linux page](docs/RELEASES-LINUX.md#fedora-and-opensuse). |
| Another Linux with a screen | `Atlas-…-x86_64.AppImage` or `…-arm64.AppImage` | Allow it to run in its file properties, then double-click it. |
| A Linux server without a screen | The same `.deb` file | Install it the same way, then type `atlas-server`. It says how to open Atlas from another computer over SSH. |

Not sure on Linux? Type `uname -m`: `x86_64` means amd64, and `aarch64` means arm64. There are also `.flatpak` and `.snap` files ([how to install them](docs/RELEASES-LINUX.md)), and `.zip` and `.tar.gz` files that you unpack anywhere and start without installing.

`SHA256SUMS.txt` on the same page holds the fingerprint of each file, if you want to check your download. From beta 3 on, "Look for a new version" at the bottom of Atlas brings you the next one, and your models, chats and settings stay.

### With apt

On Debian 12, Ubuntu 22.04 or newer, add Atlas to apt once, and `sudo apt upgrade` brings each new version:

```sh
sudo curl -fsSL -o /usr/share/keyrings/atlas-ai-command.gpg https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/download/apt/atlas-ai-command.gpg
sudo tee /etc/apt/sources.list.d/atlas-ai-command.sources > /dev/null <<'END'
Types: deb
URIs: https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/download/
Suites: apt/
Architectures: amd64 arm64
Signed-By: /usr/share/keyrings/atlas-ai-command.gpg
END
sudo apt update
sudo apt install atlas-ai-command
```

### With npm

If you have [Node.js](https://nodejs.org) 24 or newer, one line starts Atlas in your browser, without installing the app:

```sh
npx atlas-ai-command@next
```

Atlas downloads the engine for your computer when you use your first model. Ready-made engines come this way for Windows and Linux on x64 and for Macs with an Apple chip. Trying out web pages that a model made, and the test room of Proof, need the app with its own window. The [npm page](https://www.npmjs.com/package/atlas-ai-command) has the options.

### On your phone

The phone app connects to Atlas on your own computer, to ask, make pictures and save files. On your own phone it also shows what Atlas is doing, and lets you say yes or no when Atlas asks. It does nothing without a PC. It is not in the stores yet.

- **Android:** download `Atlas-…-android.apk` from the [releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases) on your phone and open it. Android asks first whether your browser may install apps.
- **Android, with F-Droid:** add this address in the F-Droid app under **Settings**, then **Repositories**, and new versions come through F-Droid. It is our own list, not the one of F-Droid itself.

  ```text
  https://atlasaicommand.com/fdroid/repo?fingerprint=E5CF53B7E9967C8F201041DBEAAB8E15C7FD05E50AD5F8009FDBC6AFBF4030D8
  ```

- **iPhone:** `Atlas-…-ios-unsigned.ipa` is only for people who sign apps with their own Apple account.

You need an invitation made on your computer. [How to connect](mobile/README.md#using-it) has the steps.

### The first start on a Mac

Apple has not checked this beta, so your Mac may say that it cannot check Atlas, or that Atlas is damaged. If you downloaded it from the releases page, open the Terminal app, paste this line, press Enter, and open Atlas:

```sh
xattr -dr com.apple.quarantine "/Applications/Atlas AI Command.app"
```

### What you need

| | |
| --- | --- |
| **Computer** | Windows 10 or 11, macOS 13.3 or newer, or 64-bit Linux. Intel, AMD and arm64 processors, and Apple chips. On arm64, Windows has to be Windows 11. |
| **Graphics card** | NVIDIA with 6 GB or more is recommended. AMD, Intel Arc and other cards with Vulkan are supported, but not tried on a real one yet. Apple chips have an engine of their own. On a Mac with an Intel processor, models run on the processor. Without a card, small text models run slowly. |
| **Disk space** | About 3 GB for Atlas, plus your models. A small text model is about 3 GB. |

The [install guide](https://atlasaicommand.com/guides/install.html) goes through each step. For Ubuntu Server 26.04 with an AMD card there is a [step by step PDF](docs/guides/atlas-ubuntu-server-amd.pdf).

## What you can do

### Hand a model a whole project

Open a folder and say what you want. For larger work Atlas makes a plan first, and you change it or say go. Atlas turns your request into a list of single wishes, builds large requests in parts, and tries web pages and programs itself. At the end it says what works, what does not, and what nobody tried. When a page needs pictures, a picture model on your PC makes them. You watch the result in a live preview, and one button takes back the changes an answer made with Atlas's file tools. A model on your PC does the work. With your own key you can also give parts of it to a model on the internet, and Atlas asks before anything of a project goes out.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/workspace-day.webp">
  <img src="website/assets/shots/workspace-night.webp" alt="The Workspace: files on the left, a garden planner page in the middle, and on the right a finished job with its three steps" width="100%">
</picture>

### Let your PCs share the work

Link the PCs you trust. Atlas picks a model for each request across all of them, spreads the load, and says why. The PCs talk straight to each other, with no server in the middle. This has been tested between copies of Atlas on one computer, and not yet between two real PCs.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/mesh-day.webp">
  <img src="website/assets/shots/mesh-night.webp" alt="The Mesh screen: a map of four linked PCs, how busy each one is and how many requests wait" width="100%">
</picture>

### Ask for work that has to pass an exam

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/proof-day.svg">
  <img src="docs/readme/proof-night.svg" alt="The four steps of Proof: agree on what done means, seal an exam, try until one passes, get a card" width="100%">
</picture>

[Proof](docs/PROOF.md) is for small things that can be tried out, such as a game or a calculator. It keeps trying until one result passes or your time is over. In our test of 20 small jobs, 16 got a card and 1 of those 16 was wrong, so a card is strong evidence and not a guarantee.

### And more

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/home-day.webp">
        <img src="website/assets/shots/home-night.webp" alt="The Home screen with a chat, reminders and searches" width="100%">
      </picture>
      <br><b>Plan the day at home</b><br>An assistant for reminders, lists, searches and games. About 20 short questions set it up for your day, with a morning summary if you like. If you turn them on, it also remembers things, uses a browser while you watch, runs routines, switches lights and talks with you.
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/models-day.webp">
        <img src="website/assets/shots/models-night.webp" alt="The list of models, each with a note on how well it fits" width="100%">
      </picture>
      <br><b>Find a model that fits</b><br>Atlas looks at your computer and says how well each model runs on it.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/people-day.webp">
        <img src="website/assets/shots/people-night.webp" alt="The People screen: who may use Atlas, and how they reach this computer" width="100%">
      </picture>
      <br><b>Share with people you trust</b><br>Invite someone with a one-time code. They never see your files.
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: light)" srcset="website/assets/shots/safeguards-day.webp">
        <img src="website/assets/shots/safeguards-night.webp" alt="The list of safeguards, each with a button to turn it off" width="100%">
      </picture>
      <br><b>Lift a safeguard for a while</b><br>Atlas tells you the risk first, and shows what is off on every screen.
    </td>
  </tr>
</table>

Also in Atlas: your earlier conversations, a main model for coding with a checker, models bigger than your graphics card, tools that ask first, an email page where nothing is sent without your yes, GitHub, connectors, encrypted Matrix chat rooms, bots for Telegram and Discord, temperature limits, Night and Day themes and five text sizes. The [features page](https://atlasaicommand.com/features.html) lists everything and says how far each part has been tried.

<sub>The screens are real, with made-up people, PCs and projects, and pretend models.</sub>

## How it works

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/how-it-works-day.svg">
  <img src="docs/readme/how-it-works-night.svg" alt="You, people you invited and your linked PCs ask. Atlas measures the graphics card, picks a model and says why. Text, picture and video models run. Atlas asks you before a model changes a file, runs a command or uses the internet." width="100%">
</picture>

- **One process for each loaded model.** Stopping the process is what frees graphics memory, which is why you can rely on Pause.
- **Measured before every load.** Models that fit together stay loaded, and the others take turns.
- **Models bigger than your card.** Models of experts share the work between the card and ordinary memory. On a 16 GB RTX 4080, a 37 GB model wrote 88 tokens a second ([how it was measured](docs/MODEL-SPLITTING.md)).

## Privacy and security

- With a model on your own PC and tools off, what you ask stays on that PC.
- Models on the internet are off until you allow them and add your own key. What you give them goes to the company that runs them.
- Atlas's own screens answer on your computer only. Sharing with people or other PCs is off until you turn it on.
- Atlas keeps your own conversations on your PC, so you can go on with them later. You can delete one or all of them, or turn this off in Settings, under Clean up. Files and pictures you attach are not kept with them.
- What people you invited ask is not kept. Of their work Atlas records only who asked, when and how long it took.
- A command that a model asks to run gets reduced rights. What that stops differs between Windows, macOS and Linux.

[SECURITY.md](SECURITY.md) says exactly what Atlas protects against, what it does not, and how to report a problem privately.

## What has been tried

| Tried for real | Only with stand-ins so far | Not tried yet |
| --- | --- | --- |
| Text, pictures, pausing and the workspace, on an RTX 4060 (8 GB) and an RTX 4080 (16 GB) with Windows 11 | Sharing between PCs, guests on a second device, one model split across several cards | A real AMD or Intel card |
| Proof, with real models on small jobs, and a five-page website with seven pictures, made by two models that took turns on the RTX 4080 | Videos, Matrix rooms, GitHub, connectors that need an account | Full-size models on Linux |
| The installers, on clean Windows, Ubuntu and macOS computers at GitHub, Intel and arm64, without a graphics card | ChatGPT and Grok sign-in, searches on the Home screen, email, the phone apps, other models on the internet, smart home, voice, Telegram and Discord | A Mac at home, and full-size models on one |

A stand-in is a pretend model, card or service that behaves like the real one. The full list, part by part, is in [docs/TESTED.md](docs/TESTED.md).

**You can help.** If you have an AMD or Intel card, a Linux desktop with a graphics card, or two PCs to link, [tell us what happened](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/issues). That page is public, so leave out names, addresses and keys.

## Run it from the source code

You need [Node.js](https://nodejs.org) 24 or newer and [git](https://git-scm.com).

```sh
git clone https://github.com/jeremy-nightcurrentlabs/atlas-ai-command.git
cd atlas-ai-command
npm install
npm start
```

`npm install` also fetches the engines for your computer, about 1 GB for an NVIDIA card and under 100 MB for any other. Each file is checked against a fingerprint in the source code. Put the folder inside your own user folder, not at the top of a drive. A copy started this way keeps its own data, apart from an installed Atlas.

| Command | What it does |
| --- | --- |
| `npm start` | Opens the window and the tray icon |
| `npm run core` | Runs Atlas without a window |
| `npm test` | Runs the automatic tests, with no graphics card needed |
| `node tools/dev/demo.ts` | Starts Atlas with pretend models, for working on the screens |

Atlas is written in TypeScript, which Node.js runs directly, so there is no build step. `src/core` is the service, `src/ui` the screens and `src/desktop` the window.

## Read more

| | |
| --- | --- |
| [Guides](https://atlasaicommand.com/guides/) | A page for each part of Atlas, with pictures |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the parts fit together |
| [docs/PROOF.md](docs/PROOF.md) | How Proof works and what we measured |
| [docs/SHARING.md](docs/SHARING.md), [docs/MATRIX.md](docs/MATRIX.md) | Sharing with people and PCs, and chat rooms |
| [docs/OWN-ENGINE.md](docs/OWN-ENGINE.md) | The engines, and what any engine must do |
| [docs/STARTUP.md](docs/STARTUP.md) | Starting with the computer, or running as a service |
| [docs/papers](docs/papers/README.md) | Two technical papers, on Proof and on splitting models |
| [docs/BRAND.md](docs/BRAND.md) | The logo, colors and rules for the screens |

## Contributing

Bug reports, ideas and changes are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the few rules. Atlas speaks 25 languages, and [a better translation](docs/TRANSLATING.md) is welcome too. Please report a security problem [privately](SECURITY.md#reporting-a-problem).

## License

Atlas AI Command is released under the [MIT license](LICENSE). Copyright 2026 NightCurrent Labs LLC.

The engines inside Atlas are the work of [llama.cpp](https://github.com/ggml-org/llama.cpp) and [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp), both under the MIT license. AI models are not included, and each has its own license. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) has the full list. Atlas is an independent project and is not affiliated with the projects or companies named here.
