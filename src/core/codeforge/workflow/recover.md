# Recover a build, startup, runtime or browser failure

Call `recoverFailure` once after Atlas produces a draft that fails an approved action outside the project test suite. The feature works with zero project tests. Use the existing `repairInAtlas` for ordinary failed tests. Keep `recoverFailure` switched off unless explicitly enabled. This function owns the remaining repair attempts for the incident. Never start another retry loop after a paid call.

## Atlas integration

```js
import { recoverFailure } from './workflow/index.mjs'

const result = await recoverFailure({
  issue: task.request,
  units: task.approvedOriginals,
  context: task.readOnlyFiles,
  kind: 'build'
}, {
  generate: host.generate,
  countTokens: host.countTokens,
  onProgress: host.onProgress,
  async observe(units, {signal}) {
    const build = await host.rebuildInFreshScratch(units, signal)
    return {
      completed: build.completed,
      exitCode: build.exitCode,
      errors: build.scrubbedCompilerErrors
    }
  },
  check: host.runPublicChecks,
  accept: host.verifyIndependently
}, {
  enabled: switches.recoverFailure,
  draft: task.approvedDraft,
  checkIds: task.publicCheckIds,
  attempts: task.remainingAttempts,
  deadlineMs: task.remainingMs,
  signal: task.signal,
  contextTokens: model.contextTokens,
  maxTokens: model.maxTokens,
  reasoningCap: task.reasoningCap
})
```

The example shows the contract. The host supplies bound callbacks and an isolated scratch runner. CodeForge starts no processes and accesses no files or browser. Use a fresh, reduced-rights environment for every observation, including confirmation. Keep the action, inputs, readiness condition, browser route and assertions fixed outside the model. For browser and startup checks, ensure the application still provides its intended behavior. Suppressing a symptom alone must fail independent acceptance.

## Required observations

Every report needs `completed:true` and an explicit `errors:string[]`. Completion means the observer collected a reliable outcome, including a known failure. Mark unavailable instrumentation and infrastructure timeouts as incomplete. Only send approved public diagnostic text, with relative locations and relevant variable values if safe. Remove credentials, raw logs and sensitive information before constructing the report. The secondary text filter is heuristic.

| Kind | Required evidence | Passing observation |
| --- | --- | --- |
| build | Integer compiler or build exit code, or confirmed crash | Exit code zero |
| startup | Boolean `ready` from the host's readiness probe | Readiness reached |
| runtime | Integer exit code or confirmed crash during a fixed reproduction | Exit code zero |
| browser | `exercised:true` after the page interaction, or confirmed crash | Interaction completed |

Use `crashed:true` only for a confirmed target process crash. A startup crash also requires `ready:false`. All passes require an empty error array, no crash and no contradictory failure signal. An unexercised browser scenario is inconclusive unless a crash was observed. Report console errors, uncaught page exceptions and failed public assertions in the error array. Unknown extra keys are ignored.

## Lifecycle and results

1. Supply the normal editable selection and complete draft, using the same paths and permissions as the embedded adapter. Files that would be omitted cause a decline. The model cannot choose commands or broaden permissions.
2. Atlas runs `observe` for the original draft in phase `reproduce`. A clean run stops with reason `not-reproduced` before generation. Invalid or unavailable initial evidence stops as `inconclusive`. Set `timedOut:true` for a confirmed initial program hang. During generation a candidate with `completed:false` fails that attempt. Throw on infrastructure failures instead.
3. CodeForge converts the failure into public feedback for the unchanged embedded controller. Each distinct candidate receives the same observation in phase `candidate`. The optional `check` callback runs only after the scenario passes. Omit it and `checkIds` when there are no tests. Otherwise return a nonempty list of public checks. Provide stable IDs up front or the first returned list defines the required roster. A missing expected check fails. Each project check keeps its own ID. Build errors are keyed by normalized diagnostic text without line and column positions. Exit or readiness state has a separate ID. Only the first 128 diagnostic lines are retained, with an overflow count. Color sequences are stripped and likely credentials redacted. The first runnable candidate with failed tests becomes the next baseline under the same remaining budget. A positive `deadlineMs` is required.
4. Before independent acceptance, rerun the scenario in phase `confirm` and repeat applicable regressions on the exact candidate. A failing confirmation or private veto is terminal. Only `status === 'verified'` with a proposal may reach review and undo. Recheck the current revision and file permissions before applying.

The result includes status, reason, proposal or null, model calls, charged reasoning allowance and elapsed time. Completed recovery paths also report observation and regression run counts and may include a repair trace. Host failures can reject the promise. Treat these as integration failures and preserve the consumed budget. Propagate the supplied signal into every process and model call.

Measure verified incident resolution and wall time against the existing Atlas path on matched failures. Charge repeated scratch checks and failed confirmations. Keep this switch off until the comparison demonstrates value.
