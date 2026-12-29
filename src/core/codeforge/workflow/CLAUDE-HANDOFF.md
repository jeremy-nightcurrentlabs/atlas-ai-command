# CodeForge Repair 2.0.0-alpha.10

Use the local repair ZIP alone. Keep the sibling `codeforge/workflow` and `codeforge/embedded` folders together with their licenses and notice. Import `./codeforge/workflow/index.mjs` in Node 22+. No server, runtime dependency, install script, or model is bundled. All features start off. Atlas owns permissions, isolation, all file changes, and undo.

## Audit after visible checks pass

Call `repairFromRequest(input,host,options)` with `enabled:true, repairEnabled:true, afterPass:true`, the approved complete `draft`, positive `deadlineMs`, and the remaining `attempts`, `contextTokens`, `maxTokens`, and `reasoningCap`. Supply `input.issue`, original `units`, the public `existingChecks` count and `host.check` returning stable public IDs and Boolean passes. The draft must pass the entire roster. For zero public checks pass `existingChecks:0` and leave `afterPass` off. Keep private graders out of all prompts and retries.

1. Prefer the host's existing public advisory suite if it ran. Otherwise provide approved `targets:[{path,fn,arity}]` and an isolated `host.evaluate` as in [derivation](./derive.md). A new target must be in both `input.create` and the draft. To use public findings set `fromFindings:true` and supply `input.findings` as strings. A finding such as `clamp(-5) returns -5 but should return 0.` selects 0. Enable `modelFallback:true` and supply `host.approveCases` for prose.
2. Run `host.generate(messages,index,limits)` as a fresh tool-free request each time. Send only the supplied prompt. No session reuse, extra source, test output, test names, prior conversation or hints. For `confirm` the last line contains the request and zero-based tasks. Return e.g. `[{"index":0,"expected":0}]` as text. Legacy pairs take `"same"` or `"different"`. Omit unknown values. The reader accepts a short preamble, JSON fence and one list inside an object. Bad rows are ignored and duplicate indices lose agreement. Agreement still permits correlated errors.
3. Unambiguous examples written by the requester skip confirmation. Findings and model cases still require it. The model can dispute advisory IDs with a request quote. Disputes and residual failures after progress can require fresh batches within the same cap. A missing budget never counts as agreement. Passing checks remain protected. Enforce abort and time limits in each worker.
4. Require `host.accept(units,limits)` to return literal true. Both `advisory-verified` and `advisory-partial` are for human review only. Only independent `host.prove(units,limits) === true` can give an audited repair `verified`. A veto withholds every proposal. A partial proposal must improve on confirmed evidence, preserve passing checks and pass project tests. For check-based repairs it includes `verified:false` and `failedIds`. For comparison partials inspect `undecided` instead. With `keepBest:true` a check-based partial also appears as `best`. Keep the draft on a null proposal. Recheck revisions, permissions and actual behavior before applying any candidate.

## Reuse host checks

Pass `input.advisoryChecks` containing 1 to 128 public rows `{id,pass,detail,evidence,source,rule}` for this exact draft, plus `host.runAdvisoryChecks(units,limits)` to rerun the same IDs on candidates and again at final review. Alternatively provide `host.advisoryChecks(units,limits)` for all runs. Derivation is skipped. Use `host.describeAdvisory(id,limits)` for failed rows to separate the stimulus from the assertion. It can return `{call:{actions:["enqueue A","dequeue"]},expected:"A"}` or a masked comparison such as `{call:{code:"assert.equal(total([2, 3]), ___)"},expected:5}`. This pair can also be on the row or in its structured `source`. Only public stimuli belong in the call. The host must remove answers, observed values, and private data. CodeForge asks for the value of the single blank and never executes the text. Missing inputs are dropped or reported as `need-blind-advisory-inputs` when no failures remain usable.

## Other entry points

- [Basic repair](../embedded/README.md) keeps API 1. Opt in to `tolerant:true` on `repairInAtlas` to strip matched inner fences and allow trailing prose.
- [Competition](./compete.md) checks qualified candidates in turn. Set `suppressRefusal:true` to omit the default refusal sentence. Use a public operational gate for this callback in benchmark mode. Keep hidden scoring separate until the run ends.
- [Failure recovery](./recover.md) handles build, runtime and browser failures.

## Measurement

Charge every generation including derivation, confirmation, dispute and repair, with one shared deadline. A prose audit can use all three calls for derivation, confirmation and one repair. Residual confirmation and disputes can require more. Never silently extend one side's budget. Record calls, elapsed time, confirmed and dropped checks, initially correct answers broken, and initially incorrect answers fixed. Count success only by independent evaluation.

Record `diagnostics.stages` and `diagnostics.features`. The host may return a string or `{text, reasoningTokens, inputTokens?, outputTokens?, tokens?}`. Only a reply with `truncated:true` can omit the reasoning count in this object. String replies reserve the cap. A supplied `countTokens` provides the prompt count. The progress event `phase:"plan"` precedes generation. Its `needed` counts a normal successful path, and `maximum` is the current available allowance. A fallback or risk update can change that plan. Compare all switches independently on matching budgets before changing defaults.

## Alpha 10 audit options and costs

Use `repairFromRequest` with the original enable flags. The switches below default to off. `attempts` is shared across all stages, defaults to 3 and allows 0–8. Count each generation, even if cancelled or unusable. See [the integration guide](./CLAUDE-HANDOFF.md) for host contracts.

| Route or switch | Answers |
|---|---|
| Literal request examples | Zero to check, one to repair |
| Host advisory rows or explicit findings | One to confirm and one to repair |
| Approved prose fallback | One each to derive, confirm and repair |
| `choice:true` | Replaces a prediction within confirmation, no additional call |
| `requirements:true` | Shares existing prompts. A new failing case can use a spare confirmation if a repair slot remains |
| `rules:true` | Uses the same derivation and confirmation calls |
| `alternatives:true` | One independent solution, one judge if needed, one repair for split decisions |
| `alternatives:{search:true}` | Adds at most one search call and reserves one judge slot within the same budget |
| `effort:true` | Free routing, low makes no model call, medium and high allow up to three |

The first three routes can retry, dispute or recheck residuals up to `attempts`. A failed comparison can fall back within the unspent allowance. All review statuses require independent human or host review. Check `status` before using a proposal. Only a literal true from independent `host.prove` can yield `verified` in this audit.

Provide targets such as `{path:"a.js",fn:"addTax",params:["price","rate"]}`. A named argument object must match every parameter exactly. A scalar requires known arity one. Positional argument lists remain canonical. Quote one numbered rule per model check and prefer one small case per rule, at most two requested. Run up to 128 distinct checks. Confirm up to 32 failures per batch, taking distinct rules first. `uncovered` reports gaps. For `choice:true`, exact comparable draft results and proposed answers are shuffled into A/B. Host rows can supply `observed` alongside `expected`. Return `{index,choice:"A",evidence:"deciding sentence"}`. Missing observations and batches with relations use ordinary prediction. The option remains experimental.

### Requirements and relations

`requirements:true` returns `requirements` for the audited draft. Entries contain one-based `rule`, exact text and half-open UTF-16 offsets `start,end`. Sentences, list lines, table rows and fenced blocks are split heuristically. The first 128 rules are addressable. Later entries are `unchecked` with reason `rule-limit`. The ordinary derivation input limit is 32,768 characters. Matching quotes recover missing or wrong numbers. A continuous quote can cover several rules. The model can propose `{rule,status:"not-testable",reason}`. A `checked-pass` means only that this rule's checks passed. It never proves the requirement. Other states include `checked-fail` for confirmed failures, `disputed`, and `unchecked`. Give a host advisory row its own rule number for attribution.

When possible the next confirmation requests `{results:[...],cases:[...]}` for gaps. A repair can prefix its blocks with a single `CHECKS [...]` line. Extra checks still need host approval. Newly failing guesses without an independent confirmation stay unchecked and cannot drive a repair. A passing added check protects against regressions. No dedicated generation is spent asking for coverage.

With `rules:true`, use a declarative row such as `{rule:1,path:"a.js",fn:"sort",args:[[{n:2},{n:1}]],kind:"ordered",field:"n",direction:"asc",evidence:"Sort by n ascending."}`. For blind confirmation return `{index,holds:true}` only when required by the request. Never execute model test text.

| kind | Additional data and meaning |
|---|---|
| same, different | `other` is a second argument list |
| idempotent | Apply again to the first result |
| roundtrip | `inverse` names a second approved target of matching arity |
| permutation | Compare with the reversed list |
| keeps | `property` is length, items including multiplicities, or keys |
| ordered | asc or desc `direction`, optional direct `field` |
| bounds | Inclusive numeric `min` and/or `max`, optional direct `field` |
| throws | Host returns `{ok:false,threw:true}` only for a real throw |

For multiple arguments, `on` selects the zero-based argument for input-relative or composed checks, default 0. Follow-ups keep every other argument fixed. For example, `{kind:"idempotent",args:["a",3],on:0}` reapplies the function with the result and 3. Evaluators must allow a second batch for composed calls and reject invalid target or domain inputs. Provide multiple small inputs. Only declare target `variations` that preserve preconditions, drawn from `neighbors` (safe integers), `empty`, `singleton`, `repeat` and `reverse` (lists). Generated variants also go through approval. See `variedFailures`. Without a domain declaration CodeForge relies on the supplied cases. Host infrastructure errors should throw.

### Competing solutions and risk

With `alternatives:true`, supply public `input.probes` as an array of `{path,fn,args}`. Give the host a separate `approveProbes(calls,limits)` callback for input-only lists. If omitted, `approveCases` must also handle bare calls. Only literal true authorizes the batch. Without either approval callback use public inputs only. The evaluator must enforce domain and path permissions for every batch, including follow-ups and declared variations.

The independent `alternative` receives the request, target signatures, paths, permitted editable originals in `files`, public examples in `checks` and `languageRules`. Supply the pre-draft project. If the whole snapshot equals the draft, CodeForge withholds its contents. Independent edits apply to the originals. Include all draft-created paths that must survive. With approval available it supplies 12–24 short calls covering exceptions, limits and combinations, without predicted results. For example, the reply can contain the following outside the file blocks.

```text
INPUTS
[{"path":"a.js","fn":"tax","args":[49,false]},
 {"path":"a.js","fn":"tax","args":[50,false]}]
```

Use plain JSON values. Expressions are discarded. The reader handles up to 64 attempted probe rows independently, including malformed rows in the count. Multiline lists, a preamble, one wrapper, fences and legacy `CHECKS` are supported. A single target also accepts a list of argument lists. Only approved legacy checks can create assertions. The comparison also uses public examples, JSON calls in the request and permitted variations. If no calls were supplied, a unary request naming positive or negative numbers can offer representatives of the named sign classes for host approval. At most 128 distinct calls run. Both failures and unsupported pairs are skipped. When one side explicitly throws, the judge sees `"fails"` and `failedChoice` marks the label. No exception text is sent.

To enable a separate difference search use `alternatives:{search:true}`. If different snapshots agree on comparable probes or have no probes, search can request up to 12 new calls. It needs approval support, space below the 128-call limit, prompt room and at least two answers remaining. Known failing checks take priority. The `search` stage sees the request, targets and the two snapshots in random X/Y order. Return only a JSON array of bare calls. A new difference goes to a fresh judge. Otherwise the comparison stops. Keep all host conversations isolated. Review argument and observation strings for source or private data.

The fresh `judge` sees up to five shuffled A/B comparisons. Calls matching a public example's function, arity and top-level argument types come first. Unfamiliar calls with a throw come last. Within tiers, functions and result shapes get priority before remaining short inputs. Return `{index:0,choice:"outside"}` for behavior the request leaves unspecified. This contributes no vote or unresolved call. Use `unclear` for uncertainty. Oversized pairs are omitted whole. Return `[{index,choice:"A",rule:1}]` or cite the deciding sentence in `evidence`. Follow the combined format when separate blind checks are present. A wholly unclear vote keeps the draft. A clear win with undecided or unsampled differences is review-only `advisory-partial` with `undecided` calls. A split can spend one repair. A `neither` verdict requires an independent proof callback before spending that answer. Consensus must survive replay except where a confirmed failing check requires a change. All proposals still pass project and host gates.

Without search, direct comparison takes at most three answers. Search can bring that to four if `attempts` permits a split repair. With three answers, a searched split stops. The default is three either way. Other routes and fallbacks share the same cap of up to eight, or three with effort routing.

### Reply recovery in request audits

Prefer explicit `@@ path` and `@@ end` delimiters. A trailing `@@` on either line is accepted. Only text after the last `</think>` is used for files. Later complete versions replace earlier ones. A list label, next block or normal end of reply can delimit a file after a lexical check. The host must still validate syntax and behavior.

For a known cutoff return `{text,truncated:true}` with optional usage. Missing reasoning usage charges the full cap. See `diagnostics.stages[stage].truncated`. Finish the file blocks before listing probes so complete files and complete input rows survive a cutoff. A flagged open final file is unusable, even when its last line looks valid. Never rely on recovering an incomplete judge decision.

Agreement alone provides no proof. Known failures continue to the ordinary audit. A valid rival is retained for confirmed fallback checks. A fallback can still run out of budget. Host advisory suites and findings have priority.

`effort:true` uses untuned thresholds of 4 and 9. Low runs free checks only. An actionable failure raises the allowance to at least medium. Medium enables requirements and relations, high selects comparison. Explicit false excludes the respective feature. Medium and high have at most three calls, always within `attempts`. A plan with `route:"insufficient-budget"` has zero scheduled calls and reports the unmet count in `requested`. Check `diagnostics.routes`, `risk`, `outcome`, `stages` and `features`. The host enforces resource limits and may use the suggested thinking and answer budgets.
