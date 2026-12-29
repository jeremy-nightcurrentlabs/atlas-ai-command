# CodeForge Embedded 2.0.0-alpha.4

API version 1 keeps strict block parsing by default. Set `tolerant:true` for `repairInAtlas` to remove a matched inner Markdown fence and allow trailing prose. Incomplete fences and unauthorized file headers are rejected in this mode.

A private, MIT-licensed, source-only repair controller for an Atlas host. API version 1. Node 22 or later. No install, build, local model client, weights, telemetry, disk access, test runner or background service. Imports are relative files and built-in Node modules. This distribution does not include or patch Atlas.

## Wiring the model switch

Vendor the entire `codeforge` directory, including LICENSE, NOTICE.md, the package metadata and type declarations. Pin this version. The path below assumes an adjacent vendored directory. Keep the switch off by default and store its value on the Atlas side.

```ts
import { repairInAtlas } from './codeforge/v2/index.mjs'
import type { AtlasOptions, FileInput, Host } from './codeforge/v2/index.mjs'

export async function chooseRepair(
  files: FileInput, callbacks: Host, runtime: Omit<AtlasOptions, 'apiVersion'>,
) {
  const result = await repairInAtlas(files, callbacks, { ...runtime, apiVersion: 1 })
  if (result.owner === 'atlas') return { action: 'use-atlas-loop' as const, result }
  if (result.status === 'verified' && result.proposal)
    return { action: 'review-with-undo' as const, result }
  return { action: 'report-unresolved' as const, result }
}
```

Call after ordinary tool use has produced a draft and the project's checks fail. When disabled or incompatible, Atlas owns the job. When enabled, replace the Atlas retry loop for this failure. Never run both. A host error is an integration error. Do not silently grant another retry budget on error, timeout or final rejection.

Atlas still owns file selection, workspace permissions, initial draft, memory, model selection, tools, token counting, scratch copies, final checks, file application and undo. Do any independent review and user-facing reporting in Atlas. The controller never writes a file. Do not install this package as an extra process or invoke a separate inference endpoint.

## Inputs

- `units` is the approved pre-edit snapshot, a map of relative paths to complete strings. `context` is a separate read-only source map. Use forward slashes. Overlapping paths, including case aliases, are refused. Pass `draft` as a **complete** snapshot of the approved editable files after Atlas's initial work. Keep originals separate. A draft is checked without charging a model call. If the original is unavailable, use the current draft for both. Unchanged input is already present in the prompt.
- `issue` carries the request. Set `languageRules` from project metadata. Default extensions are .js, .jsx, .mjs, .cjs, .ts, .tsx, .mts, .cts, .py, .html and .css. Override with `extensions`. This controls eligibility, not execution support. The host supplies the actual compiler, interpreter or checks. Optional `checks` contains public examples only.
- `fileJob` and its alias `codingJob` return a job or a reasoned decline. By default the job maker skips ineligible files and reports paths, scope and reasons in `omitted`. The Atlas entry point defaults to `onOmit: 'decline'` to prevent an accidental partial edit. Only use `'skip'` if Atlas explicitly handles omitted files and overlays changed units without touching anything else. Up to 128 editable and 128 context files are accepted. The source filter is heuristic. Provide only approved, scrubbed data. Never send secrets, private acceptance examples or sensitive traces.
- By default only original units are writable. `create` is a list of additional approved destination paths. Deletions and renames are disabled unless `allowDelete` and `allowRename` respectively are true. Renames must preserve content and target an approved unused path. A deletion is absence from the complete proposal, never absence from a partial response. Apply only to the originally approved set, after checking the base revision, filesystem aliases, symlinks, collisions and current authorization.
- The model returns whole modules using lines `@@ path` and `@@ end`. A short preamble, CRLF and outer code fences are tolerated. Duplicate paths, incomplete blocks and unapproved writes cannot reach acceptance. When complete blocks precede one unfinished file the controller can ask for just that file. Empty or wholly truncated answers require resubmission. Set `recover:false` to disable preamble recovery.

## Host callbacks

- `generate(messages,index,limits)` asks the already loaded model, without tools. Return the complete assistant answer. Index zero is the first **new** call. If the provider discards a truncated response, return an empty string. Never fabricate a missing suffix. Indexes and cost accounting exclude the draft. Feed the model only the messages supplied for that call. Continuing a hidden transcript would defeat a fresh restart.
- `check(snapshot,limits)` overlays the complete editable snapshot on a fresh reduced-rights scratch copy and runs the ordinary project checks. Return an array of stable unique IDs with Boolean `pass` and optional string `detail`. Include the failure, location and approved variable observations. If Atlas knows the test roster pass `checkIds`, especially when the first draft cannot load. Otherwise the initial names define the baseline. Missing baseline checks fail. Newly seen failures count on the current invocation. Transient loader failures do not become permanent requirements. Empty reports fail. Repeated snapshots reuse public results, so checks must be deterministic during a job.
- `accept(snapshot,limits)` reruns the independent final suite on the exact selected units, once at most. Return literal true or false. Only true produces `verified`. Never feed this result into a retry. Atlas should independently ensure the checkout has not moved before applying any proposal.
- `countTokens(messages,limits)` should use the loaded model's real chat template. Otherwise a conservative byte estimate is used. All callbacks above receive the same `limits.signal`. Propagate it to model requests and scratch processes and terminate them when cancelled. A timed-out Promise alone cannot stop synchronous work or force an external command to exit.
- Optional `onProgress({phase,step,call,probe,failed})` reports progress. Use the final result for completion. `trace` records steps, outcomes and counts without storing source, failure details or model answers. Keep any operational logs in Atlas.

## Limits and decisions

`repairInAtlas` requires explicit `enabled:true`, `apiVersion:1`, `draft`, remaining `attempts` (1–8 new calls), the model's actual `contextTokens` and `maxTokens`, and a positive `deadlineMs` duration for the entire repair. Supply the user's cancellation `signal`. Leave room for the provider's framing. Never add three new attempts if the user authorized only three total and the initial draft already consumed one. The direct `runJob` API supports custom domains and does not enforce the external switch.

The default detail allowance is 65,536 characters per failure with a shared limit of 4,194,304 characters. Lower it with `detailChars`. If the context is tight, the controller shrinks diagnostics evenly, preserving complete prior answers on ordinary retries. A fresh branch deliberately omits the failed assistant turn. A rollback includes the complete retained changes instead. Oversized inputs produce a decline or a context-budget stop.

When failures repeat or changes are small, the controller can request one short, testable diagnosis in the same call as the repair. A subsequent fresh attempt sees the original task and public failure evidence. A retained draft must reduce failures without introducing a regression. Complementary answers can earn up to two extra public probe runs per job. Use `probes:0` for expensive test suites. `strategy:'plain'` disables special recovery behavior. The individual treatment flags are `diagnose`, `rollback`, `complete`, `regions` and `probes`. The default stall limit is three consecutive non-improvements.

Only use `proposal` after `verified`. Optional `keepBest:true` exposes a separate `best` snapshot on exhaustion or stalling, explicitly marked `verified:false`. Never apply it automatically. Cancellation, timeout and a failed final gate withhold proposals. Treat `owner:'atlas'` as permission to use the original loop only if the caller still has time, attempts and permission. Never infer acceptance from a low failure count.
