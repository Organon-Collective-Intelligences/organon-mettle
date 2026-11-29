# ORGANON-BE — Engineering Quality Mandate

**Status:** Adopted for the authorised Mettle extraction and Soul vertical slice, 28 November 2026  
**Version:** 1.0 · 28 November 2026  
**Scope:** All Organon work: `organon-be`, Layer 1, Layer 2, Judgement Soul, experience composition, careStudio, workBench, soilGarden, SalutogenicGrow, websites, agents, services, infrastructure and future projects.  
**Purpose:** Make quality of thinking, implementation and observed outcomes the distinctive advantage of Organon.

> **Proof of the pudding is in the eating.** Working code is necessary but not sufficient. We will judge the work by how well it serves people, how reliably it behaves, how understandable and maintainable it is, and what happens when real users try it.

## 1. Mission to Codex

Treat the existing specifications as **hypotheses to examine**, not unquestionable implementation instructions. Your obligation is to deliver the **smallest defensibly excellent implementation** that advances the user's purpose—not the most code, frameworks, agents, features, abstractions or impressive demonstrations.

Prioritise:

1. **Think better:** challenge assumptions, identify alternatives, confront failure cases, and distinguish evidence from speculation.
2. **Architect better:** preserve radical modularity and clear responsibility boundaries, with simple, explicit, versioned contracts.
3. **Build better:** readable typed code, reliable behavior, secure-by-design data paths, accessible interfaces, predictable operations.
4. **Test better:** verify end-to-end user outcomes, not merely functions and snapshots; include adversarial and negative cases.
5. **Learn better:** compare predictions with observed results, document failures, and revise architecture based on evidence.

**Non-negotiable:** Never present a mock as a real integration, fabricated data as evidence, a passing unit test as proof of product value, or a visually polished demo as proof that the judgement is correct.

## 2. First action: inspect reality

Before changing code:

- Locate the actual project repository and read its root and nested `AGENTS.md`, existing architecture decisions, product briefs, package manifests and test setup.
- Inventory the current implementation, its dependencies, tests, production interfaces, unfinished work and known problems. Do **not** infer the repository's state from a previous conversation or a proposed folder layout.
- Map key data paths and ownership: Layer 1 application UX; Layer 2 permissions/orchestration/model/tools/memory; Judgement Soul; experience composer; shared libraries; domain applications.
- Identify what is already good and should be preserved. Seek the smallest compatible change before proposing a rewrite.
- Write a concise **reality check**, with references to specific code paths and test results, before implementing a material architectural change.

Do not overwrite a working convention merely because an alternative is fashionable. Do not introduce complexity without a measured or testable reason.

## 3. Design principles across Organon

### 3.1 Human purpose and agency

- Begin with the person's expressed intention and context, not a predefined engagement or revenue metric.
- The user can inspect, change direction, correct the agent, withhold consent or stop.
- Treat each person's conception of what matters to them as their own; do not embed a universal 'goodness score'.
- Separate **what is supported by evidence** from **what is preferable for this person**.
- Reveal uncertainty, trade-offs, possible harms, and genuine alternatives in a form the person can use.
- Optimise for informed understanding, practical benefit and user control—not screen time, watch time, clicks, streaks or emotional intensity.

### 3.2 Radical modularity with discipline

- Build components with one clear responsibility, explicit inputs/outputs, bounded side effects and independently testable behaviour.
- Prefer an existing module with a clean extension point to an invented package or service.
- Separate domain logic, orchestration, model adapters, data access, response judgement and presentation.
- Version contracts and provide compatibility or migration tests before breaking them.
- **Server-driven declarative UX:** Judgement Soul decides *what* should be explored; the experience composer selects *how* to reveal it from a registered component library; Layer 1 renders and emits typed events; Layer 2 executes authorised agent capabilities.
- Never allow a model-generated experience document to execute arbitrary Vue, HTML, JavaScript, network calls or tools.
- Do not add agents where ordinary deterministic code would be simpler and more reliable.

### 3.3 Independent enquiry, not popularity laundering

- Search and model outputs carry inherited biases. Do not mistake repeated claims, follower counts or prominent rankings for independent evidence.
- Preserve sources, provenance, origin claims, dependency relationships, counterevidence and what was not found.
- Keep **retrieval**, **evidential judgement**, **personal relevance** and **presentation choice** as distinct processes.
- Allow a person to select from rich enquiry spectrums; record which options were shown as well as selected, subject to explicit privacy rules.
- A cartoon explanation and a technical lecture may express the same validated proposition; accessibility is not itself evidence quality.
- Do not infer a permanent learning type from a single selection.

### 3.4 Privacy, safety and accountability

- Data is private by default, scoped to the authenticated user/tenant/application and collected only as required.
- Enforce authorisation, tool permissions, region restrictions and approval gates **in code**, not solely in prompts.
- Use least-privilege connectors, explicit consent, clear retention/deletion policy, and audit trails with minimal sensitive content.
- No automatic high-impact decisions, unapproved publication, unsupervised clinical claims or external side effects.
- In health-related work, recognise limits, seek appropriate expert review and never make a demo impersonate clinical validation.
- Provide meaningful fallbacks, human handoff and safe failure when a model, connector or data source is unavailable.

## 4. Quality gates: every change must demonstrate these

| Gate | Question | Required evidence |
|---|---|---|
| **Purpose** | What real human outcome improves? | One-sentence user problem and an observable success criterion |
| **Alternatives** | Why this design, not a simpler one? | Short alternatives comparison; reasoning for the chosen boundary |
| **Contract** | Can this component be replaced independently? | Typed schema/API, validation, error contract and versioning plan |
| **Correctness** | Does it behave reliably, including on bad input? | Unit + integration + negative tests, with actual results |
| **Security** | Can users, agents or payloads cross boundaries? | Threat cases, authorisation/tenant tests, secret and injection checks |
| **UX** | Can a real person understand and use it? | Responsive, keyboard, focus, screen-reader and low-energy interaction checks |
| **Evidence** | Are outputs grounded and uncertainties visible? | Provenance checks, missing-source handling, no invented citations |
| **Performance** | Are costs and latency acceptable? | Measured timings, resource use and model/tool spend for representative scenarios |
| **Operations** | Will failures be observable and recoverable? | Useful errors, logs/traces without sensitive leakage, rollback path |
| **Learning** | Do observed outcomes improve later decisions? | Explicit evaluation fixture, baseline comparison, failure log and corrective follow-up |

A gate is **not passed** because a model says it is. Record executed commands, observed results, environment, known blind spots and unfinished gates. If there is no live infrastructure, use deterministic fixtures and clearly label what remains unverified.

## 5. Required working sequence

**Discover → Challenge → Decide → Implement → Verify → Observe → Revise**

1. **Discover:** Inspect code and source data; write down the user journey, dependencies and constraints.
2. **Challenge:** Identify the most likely misconceptions, risks, coupling problems and simpler alternatives. Use a short ADR for material decisions.
3. **Decide:** Choose the smallest vertical slice with measurable user value, typed interfaces and acceptance tests.
4. **Implement:** Write code in small cohesive changes; preserve existing tests and behaviour unless changes are intentional and documented.
5. **Verify:** Run formatting/linting, type checking, relevant tests, security and integration checks where supported. Verify the UI in real rendered states when possible.
6. **Observe:** Compare the implementation against a baseline, real user task or labelled demonstration fixture.
7. **Revise:** Fix important failures first; update specifications and recorded decisions so documentation reflects actual code.

If a first pass reveals a flawed architecture, propose the refactor with evidence, migration plan, compatibility impact and a rollback strategy. **No unrequested wholesale refactors.**

## 6. The first proof: Judgement Soul and the “I'm lost” experience

Our initial end-to-end scenario uses the fictional input:

> “I'm lost. I didn't think it would end like this. I have a good spell then I'm down again.”

The correct first output is not a treatment recommendation or an exhaustive intake form. A short acknowledgement offers a spectrum of possible paths: **be heard, understand, explore possibilities, connect to support**, plus free text and the ability to stop.

Demonstrate a complete, inspectable path:

```text
Human text/voice
  → parsed observations (explicit facts separate from hypotheses)
  → Judgement Soul proposes a spectrum
  → Experience Composer emits validated UI schema
  → Vue registry renders accessible components
  → human selects or corrects direction
  → authenticated typed event to Layer 2
  → Soul compiles an enquiry specification
  → Layer 2 runs only authorised agents/tools
  → provenance-backed response + appropriate visual or voice option
  → human feedback/correction, with consented learning only
```

**Prove** that `be heard` and `understand` result in different backend enquiry plans and corresponding user experiences—not merely different copy. Prove that changing the presentation depth does **not** change scientific evidence conclusions. Test unknown UI components, malicious payloads, stale events, cross-tenant access, absence of a source, stop/cancel, errors, low-energy use, and unavailable agents.

Review these companion briefs before implementation:

- `Judgement-Soul-Codex-Implementation-Brief-v0.2.md`
- `Layer-1-Judgement-Soul-Experience-Codex-Brief.md`
- `Organon_Layer_2_Collective_Intelligence_Runtime_Specification.md`

Find their actual paths rather than assuming these filenames are in the working repository.

## 7. Cross-project implementation instructions for organon-be

Apply this mandate **consistently** to all projects, but avoid copying a massive instruction file into each package.

1. Inspect whether the root `AGENTS.md` or repository-level documentation already defines engineering conventions. Preserve it; merge this mandate as a small **project-wide quality policy** or linked document using existing conventions.
2. Propose a canonical location such as `docs/engineering/QUALITY-MANDATE.md`. The repository, not this brief, determines the final path.
3. Add a concise reference in the applicable root instructions so Codex and contributors read the mandate before substantial edits. Respect nested `AGENTS.md` overrides and do not weaken existing security or safety policies.
4. Confirm applicability to Layer 1, Layer 2, Judgement Soul, all four learning/environment applications, websites, reusable agent packages, deployment and infrastructure.
5. For each active project, produce a **short quality-baseline table**: current tests, API/contracts, code health, security risks, accessibility evidence, integration status and top three corrective actions.
6. Prioritise the top cross-cutting weaknesses that affect multiple applications. Avoid one-off refactoring campaigns with no demonstrable benefit.
7. If CI exists, extend it modestly to include existing lint/type/tests/contracts/security checks. If not, propose a minimal pipeline rather than a large new infrastructure project.
8. Make new code changes follow this policy; do not block all work on retroactively perfecting old code. Tackle existing risks incrementally and visibly.

**Important:** Documentation inclusion alone is not implementation. Report which repositories/packages actually adopted the mandate, which are inaccessible, and what remains for a human or Codex session with repository access.

## 8. Deliverables from the first Codex pass

Produce these artifacts in the real repository, adapting names to conventions:

- `docs/engineering/QUALITY-MANDATE.md` — canonical reviewed policy.
- `docs/engineering/QUALITY-BASELINE.md` — accurate, per-project assessment with linked code paths and observed check results.
- `docs/architecture/quality-adoption-plan.md` — minimal integration and CI plan with ordered tasks.
- A root instruction reference (such as `AGENTS.md`) **only after reviewing the current file and preserving its instructions**.
- A clear report of what changed, what was merely proposed, which verification commands ran, and remaining blockers.

Do not create a new system architecture just to publish a quality policy.

## 9. Acceptance criteria

This mandate is adopted successfully when:

- The active repo has one discoverable, authoritative quality policy linked from the normal contributor/Codex entry point.
- The quality baseline cites real files, actual tools and test results; it does not speculate about unfinished implementations.
- A scoped, actionable list of cross-project improvements is ranked by risk and user benefit.
- New work includes user-outcome tests, typed contracts and adversarial cases appropriate to its risk.
- Soul/Layer 1/Layer 2 boundary ownership remains explicit and testable.
- The team can say clearly **what improves the human experience, what evidence supports that claim, what remains uncertain, and what we will test next**.

## 10. Ready-to-paste Codex instruction

> Work in the **organon-be** repository. First read the applicable `AGENTS.md` files and current architecture documentation. Treat `ORGANON-BE-Engineering-Quality-Mandate.md` as a proposed repository-wide quality policy, not permission to disregard existing conventions. Inspect the actual Layer 1, Layer 2, Judgement Soul, applications, packages, tests and CI before changing anything. Identify the correct canonical location, then integrate the mandate so future Codex work across all projects discovers it. Produce an evidence-based per-project quality baseline and a prioritised, minimal adoption plan. Do not perform a sweeping refactor. Do not claim checks ran unless they did. Report the exact files changed, tests run, failures, gaps and decisions requiring approval. For the Judgement Soul vertical slice, require a genuinely different backend enquiry when the user changes direction, not just a cosmetic UX change. Seek the highest quality thinking and execution that can be demonstrated—not the greatest quantity of code.

---

**Guiding commitment:** Think differently. Test the difference. Improve what matters. **Proof of the pudding is in the eating.**
