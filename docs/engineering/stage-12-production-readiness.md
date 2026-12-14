# Stage 12 production readiness

**Status — proposed for human review.** The five companions share an opt-in fictional preview. Browser tests exercised the real Vue renderer, session functions and capability registry with model fixtures. Live Mistral generated financial and non-financial possibilities, but discovery sometimes requested a detailed intake or produced invalid output. The live finance journey has yet to release a reviewed response that incorporates a calculated result.

## First release gate

Use the fictional inquiry “I am 52, working full-time, and wondering whether I could afford to live differently over the next ten years.” In a live run, follow a generated finance pathway, open a suitable comparison with minimal input, calculate, then choose whether to share the result. After sharing, check whether the companion connects the result and its assumptions to what matters to the peer. Record individual attempts, including holds and failures.

Repeat with a peer who withholds figures, corrects an assumption, chooses a non-financial pathway or stops. Include a simple direct question and an unfamiliar subject when checking whether the framework and spectrum are proportionate. Judge the quality of the reply and options without grading against a fixed outline. [Finance preview evidence and test](../../README.md#stage-10-finance-journey)

## Engineering work and evidence

| Area | Coding work | Evidence for approval |
| --- | --- | --- |
| Emergent understanding | Keep purpose, optional background, relevant dialogue and the peer’s expression at the generation boundary. Introduce registry entries only after peer selection or explicit action. | Capture generation and discovery inputs in tests. At generation, assert that capability metadata, care templates and fixed subject headings are absent. Add a capability without changing the generation prompt and exercise an unfamiliar subject. |
| Privacy and consent | Inventory what each step reads, persists and sends. Send only the approved data needed for that step. Keep scenario calculation and model sharing as separate actions. Define retention and deletion for sessions, events, review artefacts and backups. | Use synthetic markers for sensitive fields. Verify their absence from model requests before sharing, from routine logs and from unrelated capability inputs. Test expiry and deletion independently, including event copies and documented backup handling. |
| Security | Enforce ownership, application scope, CSRF, event revision, grants and action approval in Mettle. Validate provider output, tool input and result contracts. Render only registered Vue blocks and keep model text inert. | Run database-backed owner and application isolation tests, including read, event and delete. Exercise forged actions, duplicate events, malicious content, unknown capabilities and denied grants. Check that rejected events create zero tool side effects. |
| Memory and peer control | Carry forward relevant context with provenance for statements, inferences and tool results. Give the peer a way to revise or withdraw earlier information. Preserve the last useful result when review holds. | Change a key assumption mid-conversation. Verify that the next framework and any calculation reflect the correction, that stale options cannot run, and that unrelated or withdrawn information is excluded from later model requests. |
| Cost and value | Record input and output counts, tool charges, rate-card revision, model and outcome per invocation. Reserve and enforce a journey budget across retries and discovery. Measure useful outcomes against total spend. | Reconcile sampled usage with provider records when available. Label reported usage, estimates and unknown charges. Compare cost per useful completed journey using the same cases and review criteria for each model route. |
| Latency and reliability | Measure generation, review, discovery and tool times separately. Stream progress where useful and release companion content only after review. Bound retries, deadlines and cancellation. Preserve the current action or result when safe to retry. | Report median and 95th-percentile latency to first visible feedback and to reviewed reply. Simulate malformed output, throttling, unavailable tools, reconnect and duplicate submission. Check that cancellation ends work and prevents double execution. |
| Model independence and versioning | Use the same contracts and release gates for Mistral and a second configured provider. Track prompt, contract, model and rubric revisions with each run. | Replay the same enquiry set across routes. Compare release quality, consent behaviour, hold rate, latency and cost. Record route changes and run contract and regression checks before enabling a new revision. |
| Observability and evaluation | Trace generation, judgement, review, discovery, execution and release under an opaque correlation ID. Record stage, duration, attempt, version, outcome and reason code. Review full synthetic outputs or separately authorised captures. | Reconstruct one released journey and one rejected journey from trace metadata. Check access to restricted review artefacts. Pair automated pass counts with human ratings of relevance, grounding, autonomy, proportionality and usefulness. |

## Where to start in the code

- Keep scope checks, leases and replay handling in the [Soul routes](../../apps/runtime-api/src/soul/routes.ts) and [session store](../../apps/runtime-api/src/soul/store.ts). Inspect both persisted state and event results when testing retention.
- Instrument [the emergence adapter](../../apps/runtime-api/src/soul/emergence.ts) and the [session service](../../apps/runtime-api/src/soul/service.ts) at the provider boundary. The [learning provider](../../apps/runtime-api/src/learning/provider.ts) already extracts provider-reported token usage in a related flow. Check whether its usage format can be shared before introducing another format.
- Keep capability matching and tool permissions in [discovery](../../packages/runtime/src/discovery.ts) and the [runtime executor](../../packages/runtime/src/index.ts). Test malformed decisions separately from genuine capability gaps so the UI can offer the right recovery.
- Use the [finance browser journey](../../../organon-platform/e2e/emergent-spectrum.spec.ts) and the [five-companion check](../../../organon-platform/e2e/companion-emergence.spec.ts) as deterministic checks. Use separate, labelled live runs for evidence about model judgement and discovery.

## How to assess value for money

Measure **total attributable cost divided by useful completed journeys**. Include spend from held responses, failed calls, retries and paid tools in the numerator. Count a journey in the denominator when it reaches the agreed outcome and meets the review rubric. For the finance case, that means the peer sees a comparison and receives a grounded, useful follow-up if they share it. Record consent withdrawal or a peer choosing to stop as distinct outcomes, with their associated cost.

Keep reserved exposure separate from actual spend. When token counts are reported, price input and output using the applicable versioned rates and add separately billed tool charges. Mark estimated or unknown usage explicitly. Report cost per attempted journey, completion and hold rates, latency, and the quality rating alongside the headline cost. If no journey meets the rubric, report zero useful completions and the total spent.

Run the same cases on each candidate route and record sample size, date, currency and pricing basis. Compare a simpler route against a stronger model or an extra refinement pass. Retain the extra spend only where reviewers can identify a material improvement, such as fewer invalid discovery plans or a more grounded follow-up.

## Production decision

1. **Engineering sign-off.** Record executed tests for permissions, deletion, replay, recovery and provider contracts. Review the latency and spend evidence. Set numerical thresholds against the pilot baseline before enabling a wider rollout.
2. **Human sign-off.** Review live replies from the finance case and representative cases across the five companions. Record examples of useful outcomes, holds and meaningful failures. Check that peers can understand their choices, correct the companion and stop.
3. **Limited rollout.** Record the approved providers and capabilities, the owners of the decision, the exposure limit and the rollback switch. Keep the fictional preview as the current release state until both sign-offs are recorded.

Use the existing [engineering quality mandate](QUALITY-MANDATE.md) for the wider release process. This document records proposed work and acceptance evidence. Production approval remains open.
