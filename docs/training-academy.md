# Training Academy

## Train overnight

1. Start Atlas with `npm.cmd start` and leave the owner switch open. In **Training Academy → Overnight training**, choose a goal and click **Start overnight training**. Try two hours (default) first. Four, eight and twelve hours are also available. These are upper limits. No CodeForge switch is required to train.
2. Leave Atlas running. Locking Windows or turning off the display is fine. Keep the computer plugged in and awake. The local CUDA worker requests wake time while training. The job ends by the displayed time and reserves the final 30 minutes for layer tuning and grading.
3. Return to **Training Academy → Overnight & report** for the **Morning report**. Read the coding test and full-stack results first. A round can pass validation without changing any answers on those tests. **Earlier nights** lists the previous seven runs.
4. **Show saved adapter** opens the corresponding row under **Saved adapters**. The overnight score follows that file at 100% strength. No training job enables an adapter.

**Pause** releases the hardware. **Resume saved run** continues from the last complete round within the original time limit. After quitting or losing power, reopen Atlas and resume manually. **Finish practice and test** ends practice after at least one round. If the saved weights changed since the last check, Atlas allows up to four minutes to compare them before choosing a version for grading. It reserves at least 22 minutes for the remaining steps before starting this extra check. During layer tuning, **Skip to final test** keeps the output checkpoint. **Stop** skips unfinished work and keeps saved checkpoints. A fresh night starts from the original model and advances to new exercises. Resuming an older run preserves its original exercises and checkpoint.

### What counts as a win?

- **Passed validation** means the adapter predicted the next token better on a small practice set. Atlas supplied the correct text before each prediction.
- **Practice checks** ask Qwen to produce whole answers. Atlas uses those answers to choose one checkpoint.
- **Coding test** compares the saved checkpoint with the original on separate problems. **Full-stack check** shows whether it helped with web tasks. If the result is inconclusive, keep the original. A tie on whole tasks can hide changes in individual steps.

A longer time limit only allows more practice. Atlas stops after three checks without a better checkpoint. Repeating the same exercises cannot establish that the model can build an unfamiliar app.

### Choose a training goal

**Full-stack developer** starts with eight examples each of accessible HTML/CSS, React and TypeScript, Node.js APIs, and SQL per round. **Frontend & UI/UX**, **Backend developer** and **AI engineering** focus on narrower combinations. **Custom** lets you pick topics. These goals keep 32 general exercises in each round. **General coding** uses all 64 for Python, JavaScript, SQL and algorithms.

For your next full-stack run, choose **Full-stack developer** and **Start fresh night**. Four exercises in each round share a feature, from UI and React through the Express route and SQLite query. Projects rotate through cursor pagination, record creation, concurrent updates and dashboards. Other exercises include debugging, request handling, accessibility, tests and database transactions. Each web topic includes a multi-step exercise and a two-part repair. Passing and failing cases show what the code should do. The rest of the round includes writing code and reviewing patches.

**What the scores mean**

- **Practice checks** help choose a saved version. Each web topic gets four code scenarios with four predictions each. The same scenarios repeat during the run.
- **Coding test** compares the saved adapter to the original on 60 separate tasks. This test still controls eligibility to enable an adapter.
- **Full-stack check** compares the final saved file against the original on 64 separate tasks. Expand the result to see each topic, which tasks changed and which ones both missed. This check cannot enable the adapter.

The extra check runs after the coding test for new Full-stack, Frontend, Backend and Custom web runs. It includes 32 patch reviews, 16 two-part code completions and 16 multi-step app scenarios. Every scenario counts once and requires all its answers to be correct. New reports show how many answers changed and how many individual steps were correct, even if both versions missed a scenario. Those counts are for diagnosis only. Atlas keeps no reply text in the full-stack report. Both versions see identical inputs. Atlas changes option positions and some input values between runs. The scenario families repeat, so scores across nights are related. The check measures code reasoning, not the visual quality of a rendered app or the ability to build a whole product. Atlas never runs model output. An incomplete full-stack check leaves the completed coding test intact.

### What a night measures

A fresh run initializes a rank-8 adapter. Half of the general exercises cover Python, JavaScript, SQL and algorithms equally. The other half target weaker subjects. Four general slots in new runs practice finding boundary bugs, one per subject, with synthetic examples separate from the exam. The generator combines filters, transformations, adjacent pairs and result operations. Each subject has 3,584 training combinations and 512 reserved combinations for validation. These combinations share building blocks. They do not represent thousands of different software projects. Some exercises ask for a single correction to a function or query. The original reference solution supplies the answer. Atlas computes reference answers locally and extracts Qwen4 hidden states using those answers. It never executes generated code or reads a user's project for training. These are variations on exercise families, not thousands of unrelated repositories.

The RTX performs matrix multiplication for the output layer. The worker reads quantized weights from the model file in tiles, expanding up to 32 MiB at once instead of keeping a 1.89 GiB floating-point copy in RAM. Qwen4 inference can use system RAM alongside the card. The quick training device selector does not affect overnight sessions. The base must match the pinned Qwen4 35B A3B Q4_K_M GGUF. Use mixed memory mode for a 16 GB card. The local runtime needs Python with NumPy and the bundled CUDA engine. No cloud account or training cache is required for overnight mode.

During practice the two output LoRA factors change. The trainer reloads the exported GGUF, checks training loss and compares token prediction loss on 32 general validation examples plus four per chosen topic, fixed for the night. Each web topic has two held-out traces and two separate code-writing examples. New web runs give each exercise an equal share of the prediction objective. Within an exercise, decisions where the original model is uncertain get extra weight. A separate comparison favors tested repairs over known broken alternatives at the first token where the answers differ. For the second edit, the first edit is already correct. This avoids comparing two answers using the wrong preceding text. A small penalty discourages drifting from the original predictions. When the full update fails validation, Atlas tries half and quarter steps before rejecting it. Each new run also checks eight examples per general subject and four per specialty against both the original and the best saved version. Atlas rejects a round if any subject loses a fully predicted answer or its mean loss rises by more than 0.005. The general and goal groups each count for half of validation on new web runs. Neither group can get worse on average. Predictions use the correct preceding tokens. A round that passes validation can still give the same answers when tested independently. Repeated checks on these examples guide training. A rejected round leaves the best checkpoint intact. The final coding test uses the separate 60 tasks described below. Repeated nightly results on that test are not independent evidence of general coding ability. A stopped or interrupted test never grants activation.

### Selecting a checkpoint

New web runs check progress at round 5, round 10 and every 10 rounds after that. Other new runs check every 10 rounds. The original model and the latest accepted checkpoint predict 64 code results across 16 prompts, four prompts per general subject, plus 16 predictions across four prompts for each selected goal topic. The inputs stay fixed for one night so that scores are comparable. Atlas first minimizes the sum of losses across individual subjects relative to the original. For a specialized goal, it groups general gains into four-answer ranges (0–3, 4–7 and so on). It prefers a higher general range, then the larger gain in complete web workflows (all four steps correct), then the larger improvement on the chosen goal, then the larger combined gain. General-only runs compare overall gain after minimizing losses. Exact ties keep the earlier checkpoint. The report explains the latest decision. For general subjects the adapter missed, later batches include worked corrections using different inputs with trusted answers. The checker excludes the original practice inputs from these corrections. These checks guide selection and practice. They cannot authorize activation.

When a check fails to beat the best checkpoint, new web runs return to the winner and take smaller steps on fresh exercises. An extra unscored review per web topic gives the model four candidate repairs. A missed repair comes back in the next training batch with the chosen wrong alternative and the tested answer. These reviews use training exercises only. For missed choices, Atlas asks the original model how it ranked those two answers. It uses that measurement for the matching decision when available. The offline estimate can rank close choices differently from the running model. Atlas stores only exercise identifiers, the choice number and the optional score difference. An unavailable review skips that extra practice. The last check skips reviews if there will be no next round.

After three checks without improvement or 20 consecutive rejected rounds, Atlas ends practice early. It uses the selected checkpoint for layer tuning and a separate coding exam. If you finish before the first check, Atlas uses the best validation checkpoint available. A run without any accepted checkpoint has nothing to grade. Paused runs from earlier versions retain their original sampling schedule.

### Training depth

After practice, Atlas tries small adjustments to attention output projections in blocks 31, 35 and 39 of the pinned Qwen4 model. NumPy reads one Q8_0 matrix at a time into system memory and prepares a rank-eight approximation by randomized singular value decomposition. The local model engine uses the existing mixed GPU and system memory configuration. Atlas unloads the practice worker before starting this step.

The optimizer learns three coefficients by forward-only coordinate search. It compares four positive and negative strengths per layer, including the unchanged model as the initial baseline. It minimizes the average negative log probability of the correct choice on 16 two-choice code questions. It checks the combined result against the output checkpoint on 32 questions from separate families, with independently shuffled answer positions. On new web runs half of the fitting and verification questions cover the requested web topics. The average loss of each half must hold steady or improve. Atlas also reloads the combined adapter on these runs and checks every practice subject against the selected version. A decline in any subject keeps the earlier version. A reduction in loss greater than 0.005 and no reduction in correct choices in any subject are required. This small check guides selection only. The final exam evaluates the exported adapter from disk.

The layer step has an eight-minute limit and can be skipped. If it is inconclusive, unavailable or out of time, Atlas grades the output checkpoint. The selected practice score describes the output checkpoint. Expand **Attention layers** for the tuned version’s separate check. Neither training path rewrites the base model. Full gradient-based fine-tuning of transformer weights would require a different training stack. On Windows, `node src/core/academy/backend.ts` lists the optional packages for that approach without installing anything.

## Quick training

Open the main Atlas checkout with `npm.cmd start`. In **Training Academy**, open the owner switch. **CPU** is selected by default. Choose **Train test helper** for the bundled exercises or **Train both** to include the Qwen4 adapter if its local cache is available. To keep the GPU free, leave CPU selected and avoid **Compare device speeds**, which runs CPU, RTX and Hybrid in sequence.

Training starts only when requested. Pause retains the current process and its memory. Stop and shutdown discard the unfinished stage. Each completed stage is saved separately.

## What runs

- **Selector** learns from 2,144 exercises, validates on 608, then ranks candidate inputs for another 608. The score counts exercises where the first input exposes a known bug. A separate CodeForge check generates variations on a small array and verifies that a ranked example exposes a bug involving duplicate values.
- **Qwen4 adapter** fits a rank-8 LoRA on the output projection of the local Qwen4-35B-A3B model. It uses a separate cache of 256 CodeForgeLab coding examples. Every eighth record is held out before fitting. Two passes use the remaining 224 records. The comparison reloads the saved F16 tensors and measures mean next-token cross-entropy against frozen scores on the same 32 held-out records. Lower is better. Wins and regressions count examples, with a tie tolerance of 0.000001 per token.
- **Device comparison** includes worker startup, cache preparation and evaluation. Timing varies with other work, disk caching and the CUDA driver. CPU uses the native JavaScript selector and NumPy for LoRA. RTX uses CUDA cuBLAS for matrix multiplication. Hybrid sends roughly three quarters of the output rows to cuBLAS while NumPy computes the rest. All modes use the CPU for control and non-matrix operations.

The two quick training sets are separate. Repeating a quick run starts from the same initial weights. The adapter uses cached hidden states and teacher forcing. It cannot change attention, reasoning layers or expert routing. Lower prediction loss does not establish that more generated programs will pass their tests. Atlas does not install an adapter into a live brain.

## Manage saved adapters

1. Open **Training Academy → Saved adapters**. **Overnight · Best saved** is the best checkpoint from training. **Overnight · Starting version** is the file used to begin that run. The two rows have separate results.
2. If prompted, select **Set up adapter testing**. Review any paused adapters that would resume. For a saved file, select **Set up → Add this version for testing**. Already imported versions are ready.
3. Select **Test or enable**. Check the model and strength. Start at **100%**. **File and training details** contains the original path when available.
4. Select **Run 60-task coding test** if this version has no qualifying comparison. Wait for 120 replies. Stopping or closing Atlas discards unfinished results.
5. If it passes, select **Review & enable** and confirm the model and strength. Select **Manage → Turn off** to go back. Workspace code repair and the test helper are optional.

Each side gets the same 16 regression test exercises, 16 targeted JavaScript edits, 12 function tests and 16 questions with freshly generated inputs, one attempt each, with up to 1,024 generated tokens. Atlas checks the returned JSON against known answers without running generated code. Function tests apply a restricted list of operations to hidden examples including 913 additional checks per task. Both sides receive identical fresh inputs in each comparison. The fresh questions cover four tasks each in Python, JavaScript, SQL and algorithms. The generator seed is saved for reproducibility. The local engine restricts replies to each task's JSON format. Wrong answers count as misses. Malformed or interrupted replies cancel the comparison so format failures cannot award an advantage. The score measures accuracy and format compliance on this small set. It cannot establish general coding improvement. Repeating the same tasks at different strengths does not give independent evidence.

Only a finished comparison with a clear improvement qualifies for activation. Atlas counts tasks solved by only one side and uses a two-sided exact paired test with p below 0.05. New comparisons also require at least one function test pass, a higher score on fresh questions overall and no drop in any category. Older 32-task and 44-task scores remain historical. Run the new comparison before a new activation. Already active adapters remain unchanged. Only the latest completed comparison for the same setup counts toward a new activation. Approval is tied to the adapter version, file digest, model fingerprint and strength. The Academy prediction score alone cannot unlock activation. Atlas keeps the last 40 completed comparisons in `codeforge-comparisons.json` in the local data directory, without the generated replies.

### Reading the evaluation

The morning report and CodeForge comparison show regression, repair, function and fresh scores, readable JSON, average reply length and time. Older records only contain aggregate parse failures. New comparisons also track output cutoffs, whether answers have the requested structure, and accuracy on the same subset of tasks where both replies had that structure. That subset can be small or biased toward easier tasks. It does not change the activation test.

### Checking logic separately

In **Saved adapters**, select **Test or enable** on the version you want. Choose the matching model, version and strength and select **Run 512-case logic check**. No additional training or activation is needed.

The optional check generates 16 inputs for each of 32 problem types covering Python, JavaScript, SQLite and algorithm edge cases. Each side gets identical inputs in groups of four with alternating order. The local engine is asked to constrain each reply to a JSON array of four integers. Atlas checks each integer against a reference calculation without executing model text. An invalid batch or interruption discards the run. Allow up to 90 minutes for the 256 replies.

Each run uses fresh inputs. Related cases share prompts and tasks, so the results are descriptive. They do not represent 512 independent coding challenges, measure end-to-end project work or qualify a version for activation. Atlas stores the last eight completed checks in `codeforge-diagnostics-v1.json` in its data folder, including the input seed and counts, without replies. The latest matching check appears separately from the coding comparison.

## Workspace testing

After training, choose **Test helper → Enable test helper**. In a new owner Workspace conversation with tools and a local model, try this request.

> Use `codeforge_inputs` to prioritize tests for a function that sums a list of numbers. Start with `[3, 1]` and allow empty, singleton, repeat and reverse variations. Explain why duplicates matter. Only propose tests.

The call count in Academy increments when the model uses the tool. The tool accepts bounded JSON argument lists, returns suggestions and never executes code. It leaves project tests, tool permissions and command approvals in place. **Turn off in Workspace** removes the tool from subsequent requests. The switch affects only the selector.

## Local dependencies and files

The development app uses `.data/academy`. A different Atlas data directory needs its own `academy` folder. The CPU selector needs only the bundled curriculum. The other modes require a local Python interpreter with NumPy. Set `ATLAS_ACADEMY_PYTHON` to the full path of a Python you trust. On Windows, `academy/python.local.txt` can name the Python that comes with the Codex app instead. RTX and Hybrid use the Windows CUDA libraries in `engines/llama-b13528-cuda` and require an RTX card. Failure never silently switches devices.

Quick adapter fitting requires the verified CodeForgeLab training cache in `academy/cache`. It contains `train.json`, `train-projection.npz` and the 256 referenced binary files. The worker checks the pinned model, manifest, projection and record digests before fitting. These private files and the generated `qwen4-<sha256>.gguf` candidates remain outside Git. The data directory holds the latest eight reports for each stage. A fresh clone does not include this private cache.

## Verification

Run `node --test --test-concurrency=1 test/academy.test.ts test/academy-hardware.test.ts test/adapters.test.ts test/benchmarks.test.ts test/codeforge.test.ts test/overnight.test.ts`. To include the real quick training hardware comparison, set `$env:ATLAS_TEST_ACADEMY='1'` in that PowerShell session first. It writes local candidates and does not launch inference.
