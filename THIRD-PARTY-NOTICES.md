# Third-party software and files

Atlas AI Command is MIT licensed (see `LICENSE`). It uses the following work by others.

## Shipped inside the application (inside the installers, or fetched by `npm install`; not stored in this repository)

| What | Used for | Licence | Source |
|---|---|---|---|
| llama.cpp (`llama-server`) | Running text models | MIT | <https://github.com/ggml-org/llama.cpp> |
| stable-diffusion.cpp (`sd-server`) | Running picture and video models | MIT | <https://github.com/leejet/stable-diffusion.cpp> |

`npm install` fetches one exact published build of each for your kind of computer into the
`engines` folder and refuses it unless its SHA-256 fingerprint matches the one written in
`src/core/engines/manifest.ts`. Installed files can be re-checked at any time against
`src/core/engines/engines.lock.json` from the Safety screen. The Windows NVIDIA build also downloads the NVIDIA CUDA runtime
libraries that llama.cpp publishes beside it; those are covered by NVIDIA's own licence terms.

The installers carry these engines ready to use, with those NVIDIA libraries, and on Windows also Microsoft's Visual C++
runtime libraries, under Microsoft's licence terms. The licences of Electron and Chromium lie beside the program.

## Installed for development (`npm install`)

| What | Used for | Licence |
|---|---|---|
| Electron | The desktop window and tray icon | MIT |

The core uses what is built into Node.js, plus one package for chat encryption, listed below.

## In the apps for iPhone and Android (`mobile/`)

| What | Used for | Licence |
|---|---|---|
| Tauri, with wry and tao | The window of the app | MIT or Apache 2.0 |
| AndroidX | What Android itself leaves to libraries | Apache 2.0 |

The exact list of the Rust packages is in `mobile/src-tauri/Cargo.lock`.

## Stored in this repository

| What | Where | Licence |
|---|---|---|
| CodeForge 2.0.0-alpha.10 (repairing code that fails its tests) | `src/core/codeforge/` | MIT |
| Michroma (typeface) | `src/ui/fonts/` | SIL Open Font License 1.1 |
| Inter (typeface) | `src/ui/fonts/` | SIL Open Font License 1.1 |
| JetBrains Mono (typeface) | `src/ui/fonts/` | SIL Open Font License 1.1 |

The licence text for CodeForge and for each typeface is beside its files.

## Models

Atlas does not include any AI model. You choose and download model files yourself, and each
model has its own licence, set by whoever made it. Read it before you use a model, especially
for anything commercial.

## Names

Atlas AI Command is an independent project. It is not affiliated with, endorsed by or
connected to llama.cpp, stable-diffusion.cpp, Ollama, ComfyUI, Matrix, NVIDIA, or
any model maker. Their names are used only to say what Atlas works with.

## Installed for chat encryption (`npm install`)

| What | Used for | Licence | Source |
|---|---|---|---|
| matrix-sdk-crypto for Node.js (`@matrix-org/matrix-sdk-crypto-nodejs` 0.8.0) | End-to-end encryption of messages when Atlas is reached through a Matrix room | Apache-2.0 | <https://github.com/matrix-org/matrix-rust-sdk-crypto-nodejs> |
| https-proxy-agent, agent-base, node-downloader-helper | Used only by that package's own install step, which fetches its prebuilt library for your kind of computer from the Matrix project's release page | MIT | <https://www.npmjs.com> |

This is the one package the core uses that is not built into Node.js. It is loaded only when the
owner turns the Matrix channel on. Copyright The Matrix.org Foundation C.I.C.; its licence text is
in `node_modules/@matrix-org/matrix-sdk-crypto-nodejs/LICENSE`.
