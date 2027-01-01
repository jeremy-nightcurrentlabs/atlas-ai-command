# Third-party software and files

Atlas AI Command is MIT licensed (see `LICENSE`). It uses the following work by others.

## Shipped inside the application (inside the installers, or fetched by `npm install`; not stored in this repository)

| What | Used for | Licence | Source |
|---|---|---|---|
| llama.cpp (`llama-server`) | Running text models | MIT | <https://github.com/ggml-org/llama.cpp> |
| stable-diffusion.cpp (`sd-server`) | Running picture and video models | MIT | <https://github.com/leejet/stable-diffusion.cpp> |
| sherpa-onnx | Writing down speech, and speaking | Apache 2.0 | <https://github.com/k2-fsa/sherpa-onnx> |
| ONNX Runtime, inside the package of sherpa-onnx | The same | MIT | <https://github.com/microsoft/onnxruntime> |
| OpenFst, kaldifst, kaldi-decoder, kaldi-native-fbank, kaldi-native-io, kaldi-hmm-gmm and simple-sentencepiece, inside sherpa-onnx | The same | Apache 2.0 | <https://www.openfst.org>, <https://github.com/k2-fsa>, <https://github.com/csukuangfj>, <https://github.com/pkufool/simple-sentencepiece> |
| Eigen, inside sherpa-onnx | The same | MPL 2.0 | <https://gitlab.com/libeigen/eigen> |
| JSON for Modern C++, by Niels Lohmann, inside sherpa-onnx | The same | MIT | <https://github.com/nlohmann/json> |
| utf8proc, by Jan Behrens and the Julia project, inside sherpa-onnx | The same | MIT, with data under the Unicode licence | <https://github.com/JuliaStrings/utf8proc> |
| hclust-cpp, by Christoph Dalitz and Daniel Müllner, inside sherpa-onnx | The same | BSD 2-Clause | <https://github.com/cdalitz/hclust-cpp> |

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
| Michroma (typeface) | `src/ui/fonts/` | SIL Open Font License 1.1 |
| Inter (typeface) | `src/ui/fonts/` | SIL Open Font License 1.1 |
| JetBrains Mono (typeface) | `src/ui/fonts/` | SIL Open Font License 1.1 |

The licence text for each typeface is beside its files.

## Models

Atlas does not include any AI model. You choose and download model files yourself, and each
model has its own licence, set by whoever made it. Read it before you use a model, especially
for anything commercial.

One is offered by a button of its own, for talking to Atlas: Parakeet TDT 0.6B v3, made by NVIDIA, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It is downloaded in the form the sherpa-onnx project made of it
(ONNX, 8 bits), which changed the format and not what it was taught.
Source: <https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3>. NVIDIA does not endorse Atlas or that form.

Another one is offered in the same way, with the 54 voices Atlas can speak with: Kokoro 82M v1.0, made by hexgrad, under the
[Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) licence, which allows any use and is kept beside the model. Its maker
says that it was taught only with sound that is free of copyright or under a permissive licence, among it
[Koniwa](https://github.com/koniwa/koniwa) `tnc` ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)) and the
[SIWIS French Speech Synthesis Database](https://datashare.ed.ac.uk/handle/10283/2353)
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). It is downloaded in the form the sherpa-onnx project made of it (ONNX), together
with two lists of English words and their sounds from [misaki](https://github.com/hexgrad/misaki) (Apache 2.0).
Source: <https://huggingface.co/hexgrad/Kokoro-82M>. Its maker does not endorse Atlas or that form.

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
