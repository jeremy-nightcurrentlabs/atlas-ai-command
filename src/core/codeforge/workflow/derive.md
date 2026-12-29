# Request-derived behavioral checks

For the audit of existing green suites and checker findings, follow [the retest guide](./CLAUDE-HANDOFF.md). Set `afterPass:true` to allow standalone derivation despite existing checks. The standalone function only creates checks. The combined helper runs them and guards project behavior.

Call `deriveChecks` when Atlas finds zero usable project checks and its existing request-test generator produced no runnable cases. Atlas supplies the approved function exports and an isolated batch evaluator. CodeForge returns assertions to guide a repair. It never runs a model-written test program, edits a checkout, or approves a proposal.

## Wiring

Use the combined helper for advisory repair so model-written failures go through blind confirmation.

```js
import {repairFromRequest} from './index.mjs'

export async function tryRequestChecks(job, host, flags, limits) {
  return repairFromRequest({
    issue: job.request,
    expectedBehavior: job.expectedBehavior,
    units: job.originals,
    context: job.context,
    targets: [{path:'sum.js', fn:'sum', arity:2}],
    existingChecks: job.runnableCount
  }, host, {
    ...limits,
    enabled: flags.deriveChecks,
    repairEnabled: flags.repair,
    afterPass: job.runnableCount > 0 && flags.afterPass === true,
    modelFallback: flags.modelFallback,
    draft: job.draft
  })
}
```

Supply bound host callbacks and a full draft. Follow the [confirmation and proof contract](./CLAUDE-HANDOFF.md) for generation stages, acceptance and review. Standalone `deriveChecks` returns advisory assertions for inspection. It cannot independently verify them.

## Inputs and interpretation

- Supply only the requested behavior in `issue`. Exclude observed failures, incorrect examples, private acceptance cases, old drafts, secrets and unrelated text. A parser cannot infer whether an isolated example describes a bug. Ordinary deterministic extraction costs zero model calls.
- Use 1–32 approved source exports with distinct function names. Supply the exact arity when known, from 0 to 16. The compiler accepts at most 128 cases, each up to 4,096 JSON characters. Inputs and results must be bounded JSON. Use double quotes for strings.
- Examples include `sum(2, 3) returns 5`, `sum(0, 4) -> 4`, `sum(1, 2) == sum(2, 1)` and `sum(2, 3) != sum(2, 4)`. Separate examples with newlines, periods or semicolons. Comparisons use structural equality. Two calls in a comparison must reference the same function with distinct arguments.
- With exactly one target, `Given input 3, return 9`, `For input [2,3], expect [4,9]` and `Input: 4 / Output: 16` work without function names. Output may also follow on its own line. Singular input preserves a whole array as one argument. Plural `Given inputs [2,3], return 5` requires an explicit arity and expands the argument list.
- If nothing matches, `modelFallback:true` can spend one call from the shared budget when both `host.generate` and `host.approveCases` exist. Only the request and approved target metadata enter this prompt. Include a numbered rule and use the relation forms in the integration guide when enabled. The standard reply is a JSON array of `{path,fn,args,expected}` or `{path,fn,args,kind,other}` objects. The host must independently substantiate the proposed outcomes against the request and return literal true. Do not approve a guess because the draft happens to agree. Without review, keep fallback off.
- Optional `controls:{passing,failing}` are two distinct **public** snapshots. The passing version must satisfy everything and the faulty version must produce a wrong value on at least one assertion. A crash alone does not qualify. Controls never enter prompts.

## Alpha 9 parsing

Set a positive `deadlineMs`. A short preamble, fence, multiline array or one list in a wrapper is accepted. An unfinished list can retain complete rows. Multiple documents are rejected. Cases are validated individually and conflicts are removed before keeping the first 128 distinct survivors. The response bound is 524,288 characters. `selection` contains received, kept, dropped and counts by reason. The approval hook sees the retained cases only. No vote or file is inferred from a truncated row. Argument identity preserves object enumeration order.

The parser also recognizes `equals`, `should be`, inline backticks, quoted strings, two calls joined with “and”, trailing // expectations and simple expect/toBe assertions. Supply `expectedBehavior` for bug descriptions. Nearby correction language can suppress ambiguous literal examples. Authorized model fallback remains available. For findings, `returns X but should return Y` selects Y.

The generator is asked for an additional `evidence` property with a continuous supporting passage of at least 12 characters or one or more complete numbered rules. Matching ignores case, outer quotes, line bullets, repeated whitespace and end punctuation. Cases with a mismatched quote are dropped. Missing quotes are rejected in post-pass and findings mode, or with `requireEvidence:true`. Legacy standalone no-test derivation can accept a missing quote with independent host approval. Approval remains mandatory for all model cases.

## Execution and results

`host.evaluate(units, inputs, limits)` receives a batch of unique `{path,fn,args}` calls without assertions. Run only approved targets in the host's restricted scratch environment. Reject unauthorized paths again at execution. Never interpolate model arguments into shell commands. Return one `{ok:true,value}` or `{ok:false}` per input, in order. Execution failure or an incomparable value such as undefined counts against the affected check. A malformed report remains an integration error. Infrastructure failures should throw. Propagate `limits.signal` and bound runtime and output. The returned checker runs under the caller's limits after derivation ends.

A `ready` result contains `check`, stable `checkIds`, literal `examples`, full declarative `cases` including relationships, `controlChecked`, and usage counters. A relation-only suite has an empty examples array and still has executable assertions. Keep the check closure in memory. Treat a decline, timeout, disabled feature or unsupported request as inconclusive. No result from this function establishes that the project is solved.

Track jobs with zero initial checks, usable suites, controls rejected, additional independently verified solves, false positives, time and calls. Compare against the same Atlas fallback on matched tasks. Keep the switch off until it improves verified outcomes or saves time. The local scripted tests do not establish a new live coverage rate.
