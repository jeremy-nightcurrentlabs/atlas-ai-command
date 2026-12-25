# The model engines, and the path to our own

## Where things stand

Atlas AI Command is one application. The programs that do the model arithmetic ("engines")
are shipped inside it, in the `engines` folder, and Atlas starts, stops and guards them. The
screens only ever say "text engine" and "picture engine". Each comes in a build for NVIDIA cards, one for AMD, Intel and
other cards (Vulkan), and one for the processor alone; Atlas picks the one for the card it finds.

Today those two engines are open-source work by others, used under the MIT licence:
llama.cpp for text and stable-diffusion.cpp for pictures and videos. Everything around them is Atlas's
own: deciding what is on the graphics card, pausing and continuing, the owner switch, keys,
usage, safety, the screens.

This document is the plan for replacing them, piece by piece, with engines of our own, and
the rules that make that possible without rewriting the rest of Atlas.

## Why this is done in steps

A full engine is a very large piece of work: reading model files, turning text into tokens,
the arithmetic of each model family, and separate fast code for NVIDIA, AMD, Intel and Apple
graphics hardware. Doing it all before shipping anything would mean years with no product.
Instead, Atlas is built so an engine is a replaceable part with a written contract, and our
own engine can take over one job at a time while the shipped ones keep everything else working.

## The contract an engine must keep

Atlas treats an engine as a separate program it starts with a port number and a key. Any
program that keeps this contract can be run by Atlas, whoever wrote it.

A **text engine** must:

1. Start from a command line, listen only on the address and port it is given, and accept a
   file holding a key; refuse any request that does not carry that key.
2. Answer `GET /health` with 200 once the model is loaded, and not before.
3. Answer `POST /v1/chat/completions` with a stream of pieces of the answer, a count of tokens
   in and out, and a closing line when finished.
4. Stop writing when the request is dropped, and stay ready for the next one.
5. **Continue a half-written answer** when the last message given is the assistant's own
   unfinished text. This is what makes Pause and Resume carry on mid-sentence.
6. End at once when told to, releasing all graphics memory. One model per process.

A **picture engine** must do 1, 2 and 6, and: accept a picture request (words, size, steps,
seed), report progress step by step, return a PNG, allow the request to be cancelled, and give
**the same picture for the same seed** (this is what makes a paused picture come back
identical).

### Checking an engine against the contract

```text
npm run engine-check -- <program> [arguments, with {port} where the port goes]
```

This starts the program, runs every point of the text contract, and prints PASS or FAIL for
each in plain words (`tools/engine-check.ts`). The stand-in engine used by the tests passes it;
so do the shipped engines. **An engine of our own is ready to be used by Atlas on the day this
check passes.** A check for picture engines is the next thing to add here.

## What is already ours

| Piece | Where | State |
|---|---|---|
| The contract and its check | this file, `tools/engine-check.ts`, `test/engine.test.ts` | Done |
| Model file reader (GGUF): opens a model and reads what it is, its size and every part | `src/core/engines/gguf.ts` | Done. Tested on a made-up file and on real 4-billion-parameter models. Used today to describe model files and to refuse files that are not models. |
| A reference engine in plain code that keeps the whole contract (no real model inside) | `tools/dev/fake-llama.mjs`, `fake-sd.mjs` | Done. These are what the automatic tests run against. |
| Engine files checked against fingerprints written in our source | `src/core/engines/engines.lock.json` | Done for Windows |

## The steps from here

Each step ends with something that runs and is measured against the shipped engine on the same
model. None of them is started yet; the order is a proposal.

1. **Tokenizer.** Turn text into the model's tokens and back, read from the model file.
   Proof: identical tokens to the shipped engine on a large set of sentences.
2. **Read the numbers.** Load the model's parts into memory, including the compressed
   formats (Q4, Q5, Q6, Q8). Proof: identical values to a reference decode.
3. **A correct engine on the processor.** The arithmetic for one model family, slow but
   exact, behind the contract above. Proof: passes the contract check; same answers as the
   shipped engine at temperature 0 on a small model. This is the first real "Atlas engine",
   and it would be offered as a choice for small models.
4. **Fast on one kind of graphics card.** NVIDIA first, since that is what can be tested here.
   Proof: within a stated factor of the shipped engine's speed on the same card.
5. **The other kinds of hardware.** AMD and Intel (Vulkan), Apple (Metal). Each needs a
   machine to test on.
6. **More model families**, then **pictures** (a different kind of arithmetic entirely).
7. **Make it the default** for each model family only when it matches the shipped engine for
   correctness and is close enough for speed. The shipped engines stay available as a
   fallback until then, and for model families ours does not yet cover.

### An honest note on steps 3 to 6

Steps 1 and 2 are ordinary programming and can be done and proven on this PC. Steps 3 to 6 are
specialist work: the fast graphics-card code in particular is where the existing engines have
years of effort by many people. It can be done, but it should be expected to take a long time,
to be slower than the shipped engines for a long while, and to need test machines Atlas's
maintainers do not have today. Nothing about Atlas depends on finishing it: every step is
useful by itself and the shipped engines carry the product meanwhile.

## Rules that keep the path open

- Nothing outside `src/core/engines/` and `src/core/brains/adapters.ts` may know which engine
  is in use. Everything else talks to "a brain".
- A new engine is added as one more entry in `src/core/engines/manifest.ts`. No other part of
  Atlas changes.
- An engine is never trusted more because it is ours: it gets a key, a port on this computer
  only, a fingerprint check, and the same contract check.
- The screens never show an engine's project name.
