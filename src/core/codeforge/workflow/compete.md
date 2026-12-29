# Independent solution competition

## When Atlas should call it

Use `competeSolutions` for a difficult job with reproducible public failures, a known editable selection and two or three generation slots remaining. Examples include a stalled retry or a choice between different implementations with a common contract. Choose this mode in place of the remaining retry loop. Set a positive `deadlineMs`. It stops at the first complete pass accepted by the host by default. Use `exhaustive:true` only for controlled comparisons that deliberately spend the selected call budget.

Leave the switch off until a held-out comparison shows higher solve rates or lower cost for comparable outcomes. Compare against ordinary retries under the same limits for total model calls, thinking, context, time, public feedback and private scoring. An already green baseline, insufficient budget or an empty public report causes a decline before generation.

## Call from the host

```js
import {competeSolutions} from './codeforge/workflow/index.mjs'

const result = await competeSolutions(
  {issue, units: originalFiles, context: readOnlyFiles, languageRules, checks: visibleExamples},
  {generate, check, accept, countTokens, onProgress},
  {
    enabled: switches.competeSolutions === true,
    draft: currentDraft,
    attempts: Math.min(3, remainingCalls),
    checkIds: publicTestIds,
    contextTokens, maxTokens, reasoningCap, deadlineMs: remainingMs, signal,
    keepBest: true
  }
)
if (result.status === 'verified') offerForReview(result.proposal)
```

Use the existing Embedded file input contract. Pass the complete original approved editable map in `units`. Optionally supply a complete, already-failing `draft` as the starting bar. All candidates use the original files as their edit base and see the same initial draft, public failures and read-only references. Every exclusion causes a decline. Only the host can authorize new paths, renames and deletions. Keep test sources, hidden cases, credentials and private data out of the generator's inputs.

1. Atlas supplies `check(snapshot,limits)`. Run the same public suite from an isolated clean scratch copy each time. Return a nonempty array of unique `{id,pass,detail?}` results with Boolean verdicts and scrubbed string diagnostics. The original draft's IDs define the roster unless Atlas supplies `checkIds`. Supply that list when a syntax failure can replace normal test names. At least one expected check must fail or be missing. The host must distinguish a failed program from broken test infrastructure. Throw on infrastructure failure.
2. Atlas supplies `generate(messages,index,limits)`. Use a fresh, tool-free conversation for each call with identical provider limits. Respect the abort signal and reasoning cap. Return a string or `{text,reasoningTokens}`. Requested strategies are minimal correction, invariant-based redesign and, with a third call, decomposition. Distinct prompts cannot guarantee distinct answers. Each candidate is checked immediately. Later prompts may include the IDs of failed public checks from earlier candidates. By default a refusal contributes a generic notice. Set `suppressRefusal:true` to omit the notice. Even then, continuation can reveal a veto. Use `exhaustive:true` to finish generation before acceptance and keep hidden scoring entirely separate. Rival code and private diagnostics stay out of prompts. Public diagnostic detail shrinks to fit the context. The host must not append previous candidates, logs or private results. Invalid, unchanged and duplicate proposals receive no extra attempt.
3. Atlas supplies `accept(snapshot,limits)`. Re-evaluate the exact winner independently. Only literal true permits a verified proposal. A refusal consumes that candidate and generation continues within budget. Exhaustive mode tries qualified candidates in rank order. Keep benchmark scoring separate from this callback. Reconfirm current permissions, file identity and base revision before applying with undo.

## Ranking and results

A missing ID counts as failed. New passing IDs earn no points. Unknown failures and the loss of any baseline pass disqualify a solution. The highest count among strictly improving eligible snapshots wins. For full public passes, supply `host.derivedCheck` to compare a fixed advisory suite. A public pass with advisory misses can be improved by the next candidate. Full passes are ranked by advisory successes, then fewer files changed, then earlier generation order. Advisory failures do not override independent acceptance. Without the advisory callback the first accepted public pass ends generation by default. Identical revisions are checked once. Three calls cost at most four public runs including the baseline, plus at most one final run per qualified distinct candidate.

Every result includes `status`, `reason`, `feature`, `calls`, `elapsedMs`, `reasoningCharged` and `proposal`. Only `verified` includes a non-null proposal. Normal results also report `checks`, `finalChecks`, `refusals`, `total`, `baselinePassed` and `ranking`. Scores describe strategy, disposition and counts without storing rival source or failure details. With `keepBest:true`, a strictly improving partial solution may appear as `best` on `unresolved` with `verified:false`. It is a review aid and must never be applied automatically.

Cancellation, timeout, scope drift and final rejection withhold every proposal. Shared runtime stops can omit the ranking. Deduct spent calls and elapsed time from Atlas's budget on every outcome. Handle callback exceptions as integration failures and never grant another automatic retry budget.
