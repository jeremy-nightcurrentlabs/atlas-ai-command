# What has been tried

How far each part of Atlas AI Command has been tested, as of version 0.1.0-beta.14. A stand-in is a pretend model, graphics card or service
that behaves like the real one, so that a test can run anywhere. It finds many mistakes, and it cannot show that the real thing works.

The website has [a shorter version](https://atlasaicommand.com/tested.html).

## Part by part

| Part | State |
| --- | --- |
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
| Home assistant: using your browser, remembering, routines, a summary of the day, photos and documents | New; tested with pretend pages and stand-in models, not yet in daily use |
| Home assistant: about 20 questions that set it up for your day | New; tested with stand-in models, by typing. Not yet with a person and a real microphone |
| Home assistant: smart home through Home Assistant | New; tested with stand-ins, not yet with real lights |
| Speech to text in the Home chat and in the Workspace | The real model was downloaded and used on Linux x64, with sentences spoken by a computer in place of a microphone. Not yet with a person and a real microphone, and not yet on Windows or a Mac |
| A live spoken conversation on Home, on Try it and in the Workspace | On Linux x64 in Chromium with the real models for listening and speaking, recorded voices in place of a microphone, and a scripted program in place of the chat model: asking, talking over the answer, adding to work that is going on, a quiet and a silent microphone, and web addresses that were said and spelled. All 54 voices were heard by the speech to text and understood. An earlier form, on Home only, was used by a person with a real microphone on Windows. Not yet on a Mac |
| Chat with Telegram and Discord | New; tested against stand-ins, not yet with a real bot |
| Models on the internet with your own key | New; tested against stand-ins, not yet with a real key |
| Email: finding, reading and drafting, and sending after your yes | New; tested with a pretend mail server, not yet with a real mailbox |
| Connectors | Working; signing in with an account is new and tested with a stand-in service only |
| People, groups, invitations, the sharing door | Working; not yet tried from a second device |
| Your own phone: what is running, permissions, pause and stop | New; tried automatically with a pretend graphics card and stand-in models, in a browser and in the app on a computer. Not yet on a real phone |
| Matrix chat rooms with end-to-end encryption | Built; not yet tried on a real server |
| Pools of several PCs | Built; not yet tried between two real PCs |
| Working on your files with a model on another PC | Built; tested with two copies of Atlas and stand-in models on one Windows PC |
| Safeguards you can lift for a while | Working |
| Refusing harmful requests from other people | Built; tested with stand-in models, not yet with real models or between real PCs |
| GitHub: repositories, issues, pull requests | Built; tested against a stand-in, not yet with a real account |
| Files a model writes, as downloads for invited people | Working; not yet tried from a second device |
| Helpers in a workspace (builder, looker, checker), and the check of changed code | Working; tried with a real model on one PC, and with stand-ins between two copies of Atlas |
| Pictures for a project in the Workspace, made while a coding model works | New; on a Windows 11 PC with an RTX 4080, a real coding model built a website of five pages with seven real pictures in 43 minutes, and the two models took turns on the card. Stopping the pictures halfway was tried there too. Not yet on other cards |
| A second opinion on coding work, and a primary and a backup model for coding | New; tested with stand-in models only. Not yet with two real models that take turns on one graphics card |
| The coding agent: a list of what was asked for, project notes (AGENTS.md), adding something while it works, undo for a whole answer | New; an earlier version was tried with a real model, the newest repairs only with stand-ins |
| The mesh: live queues, automatic choice of model and PC, rankings, node map | Built; tested with stand-in models on one PC, on Windows and Linux; not yet tried between real PCs or with real models |
| Proof: an agreed list, a sealed exam, tries, a signed card | Built. Measured with real models on small jobs, and tried from a wish to a card with games and a small tool ([results](PROOF.md#what-we-measured)). On 20 new small jobs 16 got a card, and 1 of those 16 was wrong |
| Linking two PCs with one button, and Shared Model Split | Built; tested between copies of Atlas on one computer, not yet between two real PCs or with two real graphics cards. The protection of a lent card (the check of every message, and the box) was tried with a real NVIDIA card on Windows, and on Linux with the real engine on the processor |
| Signing in with a ChatGPT or Grok plan | Built; tested with stand-ins, not yet with a real account |
| Public pools and a hosted meeting place | Planned, not built |
| One-file installers for Windows and Linux on x64 and arm64, `atlas-server`, and updates inside Atlas | In beta; tried automatically on clean Windows and Ubuntu computers of each kind, without a graphics card |
| Atlas for Macs with Apple chips and with Intel processors, from macOS 13.3 | New; installed and tried automatically on clean Macs at GitHub, with a tiny model. Nobody has used it on a Mac at home yet |
| The npm package, started with `npx atlas-ai-command@next` | New; tried automatically on Windows, macOS and Linux at GitHub before it came out, and downloaded from npm and started on one Linux computer |
| The apt repository, `.rpm`, Flatpak, and files to unpack without installing | New; the files are tried automatically at GitHub before a version comes out |
| Downloads signed with Microsoft or Apple | Not yet, so both systems warn before the first start |
| The new pages of the phone app (Workspace, Home, Control), and its messages | New; tried automatically in a browser with stand-in models. The trials on simulated phones opened the app and the chat, not these pages. Not yet on a real phone |
| The lock that holds Atlas to the folders you give it | New; tried automatically on Linux and Windows, and on a Windows 11 PC with a real model. On a Mac only as far as the automatic trial of the installer goes |
| The app for Android | Built; signed, and on the releases page. Tried automatically on Android 10, 13 and 16 against a pretend Atlas PC, not yet on a real phone. Not in the stores yet |
| The app for iPhone | Built; tried automatically on a simulated iPhone against a pretend Atlas PC, not yet on a real one. The file on the releases page is not signed. Not in the App Store yet |

## How it was tested

- **Automatic tests** (no graphics card needed): at GitHub on 2 January 2027, with the code of 0.1.0-beta.14, 1,651 passed on a clean
  Windows computer and 1,671 on Linux. Some tests are left out on each system, mostly because they need a window or belong to the other system.
  Run them with `npm test`. From the source code on Windows, encrypted chat needs
  the [Microsoft Visual C++ runtime](https://aka.ms/vc14/vc_redist.x64.exe); the installer brings it.
- **The installers:** GitHub installs each one on a clean computer of its own kind (Windows, Ubuntu and macOS, each on x64 and arm64), opens
  the window, gets an answer from a tiny model and tries `atlas-server`. On Windows it also removes Atlas again. Those computers have no
  graphics card of their own.
- **Proof and its test room:** the tests pass on Windows 11 and on Linux, and use real pages in the real test room. It was tried on Linux
  in a folder laid out as the installer does it, not yet in the installed app on Windows. On macOS it has not been tried.
- **Careful commands:** tried with real commands on Windows 11 (low integrity) and on Linux
  (bubblewrap), and attacked by an independent reviewer over four rounds, with the holes
  found fixed. Known limits are listed in [SECURITY.md](../SECURITY.md).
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
- **Not tested:** careful commands, the background service and full-size models on macOS, and any Mac at home; full-size models and real cards on Linux; real AMD
  or Intel cards; making videos with a real model; cards of other sizes; running for days.
