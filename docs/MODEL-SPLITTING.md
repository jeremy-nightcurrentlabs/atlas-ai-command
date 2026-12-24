# Running large expert models on a home PC

How Atlas AI Command splits a model between the graphics card and ordinary memory. December 24, 2026.

## Summary

Atlas can run some models that are much bigger than the graphics card without giving up most of the speed. It works for mixture-of-experts models, which use only a small part of themselves for each word. Atlas keeps the parts every word needs on the card, along with the experts in heaviest use, and leaves the rest in ordinary memory (RAM).

On a PC with a 16 GB RTX 4080 and 32 GB of RAM, Qwen4 35B-A3B wrote 114,066 tokens at 88.2 tokens a second with the settings Atlas works out. The older split was never timed on that PC, so this shows a working speed and not how much faster it became.

The engine underneath is [llama.cpp](https://github.com/ggml-org/llama.cpp), which already had the settings for this. Atlas's part is the planning: reading the model, measuring the PC, choosing the settings and recovering when a load fails.

## The problem

A graphics card reads its own memory far faster than the processor reads RAM. When a model doesn't fit on the card, the usual answer is to cut it into whole layers, put as many as fit on the card and run the rest from RAM. Every word passes through every layer, so the slow layers hold back every word.

Atlas used to do this for every model. It also judged fit by file size alone, so it would have called the 37.3 GB Qwen4 35B-A3B file too big for a PC with a 16 GB card and 32 GB of RAM.

## Why expert models are different

In a mixture-of-experts model, most of the file is experts, and each word uses only a few of them. Qwen4 35B-A3B has [256 experts in each layer and picks 8 for each token](https://sebastianraschka.com/llm-architecture-gallery/models/qwen4-35b-a3b/), plus one shared expert that is always used.

The Q4_K_M file divides like this:

| Part of the model | Size | Where Atlas puts it |
| --- | --- | --- |
| Parts used for every word | 2.4 GB | Graphics card |
| Experts | 18.7 GB | RAM, with the busiest also copied to the card |
| Lookup table | 13.1 GB | Disk, read a few rows at a time |
| Word list | 0.5 GB | RAM |

Sizes here and below count 1 GB as 1,024 MB, so the 37.3 GB file adds up to 34.7 GB.

## How Atlas plans the split

1. **Read the model.** Atlas reads the start of the model file and adds up the four parts above.
2. **Check the fit.** With a basic 8K-token chat memory, Atlas estimates that this model needs 24 GB of graphics memory to run entirely on the card. Sharing needs at least 5.4 GB on the card for the preferred split, and about 20 GB of RAM.
3. **Make room.** If the model must be shared, Atlas first unloads its own idle models.
4. **Load it.** Atlas tells the engine how much of the card to leave free. The engine measures the rest and fills it, using a cache for the experts in use.
5. **Fall back if needed.** If a load fails, Atlas tries the next split in the table below.

| Order | Split | Trade-off |
| --- | --- | --- |
| First | Always-used parts and an expert cache on the card | Fastest when the same experts keep being used |
| Second | The engine's automatic fit without a cache, with 1 GB more left free | More cautious |
| Third | All experts in RAM | Slowest, needs the least graphics memory |

Atlas makes this plan again at every load, because free memory changes. If the card is already crowded, it starts with the third split. If it can't measure the card exactly, it starts with the second.

## What the speeds show

On the RTX 4080 PC, two sets of programming tasks ran at 88.2 tokens a second (114,066 tokens) and 83.9 tokens a second (31,704 tokens). That counts hidden thinking, and the time includes reading the prompts, which were short. A test script started the engine with the settings Atlas works out for this model, and the engine gave 8.4 GB of the card to the expert cache. No before-and-after test has been run there, so these speeds can't be credited to the new split.

Other people's tests of the same model show that the expert cache can matter a lot:

| Graphics card | Setup | Tokens a second |
| --- | --- | --- |
| RTX 4090, 24 GB | Experts of 20 layers in RAM, no cache | [31.9 to 33.5](https://computingforgeeks.com/run-qwen4-35b-a3b-locally/) |
| RTX 4090, 24 GB | The same, with a 6 GB expert cache | [142.9 to 143.6](https://computingforgeeks.com/run-qwen4-35b-a3b-locally/) |
| RTX 5060 Ti, 16 GB | Expert cache, 200K-token chat memory | [44 to 57](https://pasqualepillitteri.it/en/news/39173/qwen4-35b-a3b-local-speed-vram-pc-mac) |

The RTX 4090 tester calls the cached result a best case, because the test repeated one prompt and kept the same experts busy. The RTX 5060 Ti figure is one user's own report. None of these tests used Atlas.

## Limits

- **Expert models only.** An ordinary model that doesn't fit on the card is still split by layers and still slows down a lot.
- **RAM still matters.** The engine keeps a full copy of the experts in RAM, including those on the card. On a 32 GB PC, other big programs should be closed first.
- **Speed depends on the work.** The cache helps most when the same experts keep being used. It [helps with writing answers more than with reading long prompts](https://www.developersdigest.tech/blog/llama-cpp-moe-offload-n-cpu-moe-vs-moe-cache-2026).
- **It has to be allowed.** "Graphics card and memory together" must be chosen on the Models screen.

The next step is a timed comparison on one PC: the same model, prompts and chat length, with the old layer split and each of the three new splits. The details, sums and references are in the [technical paper](papers/model-splitting/model-splitting.pdf).

## Sources

- Atlas code: [the original change](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/commit/52d6e57), [the planning code](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/src/core/experts.ts) and [its tests](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/test/experts.test.ts), which hold the part sizes read from the model file
- [llama.cpp server options](https://raw.githubusercontent.com/ggml-org/llama.cpp/HEAD/tools/server/README.md)
- [Qwen4 35B-A3B architecture](https://sebastianraschka.com/llm-architecture-gallery/models/qwen4-35b-a3b/), Sebastian Raschka
- [Running Qwen4 35B-A3B locally](https://computingforgeeks.com/run-qwen4-35b-a3b-locally/), ComputingForGeeks
- [Qwen4 35B-A3B local speeds](https://pasqualepillitteri.it/en/news/39173/qwen4-35b-a3b-local-speed-vram-pc-mac), Pasquale Pillitteri
- [llama.cpp expert offload compared with the expert cache](https://www.developersdigest.tech/blog/llama-cpp-moe-offload-n-cpu-moe-vs-moe-cache-2026), Developers Digest
