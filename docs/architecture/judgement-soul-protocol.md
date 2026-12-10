# How Judgement Soul stages map to Mettle calls

The [live turn diagram](judgement-soul-flow.md) follows execution order. The table below follows protocol order. The two orders differ because a stage records what happened during a reply. For example, stage 13 can happen while updating context near the beginning of a turn.

Soul owns the stage contract and fills omitted stages as **Skipped**. For a prepared village reply, Soul assigns the stage details from the local operation. For a live reply, Mettle assigns the details and supplies model and external tool counts. Soul validates that every stage appears once. Care Studio presents those thirteen records in nine groups as **Used**, **Skipped** or **Awaiting your input**.

## Stage by stage

| Stage | Operation and responsible component |
| --- | --- |
| 1. Sense | Mettle accepts a new message. Its first live model request asks for a reply and claims from the latest wording. Selecting an existing proposal supplies a task without a new utterance to extract from. |
| 2. Contextualise | Soul checks quoted wording against the message and maintains the current conversation’s context. Earlier chats are outside this lookup. |
| 3. Understand purpose | Mettle supplies the request or selected task to the first model call. If it receives neither a usable reply nor proposals, it asks for clarification and records **Awaiting your input**. |
| 4. Identify assumptions and uncertainties | The prepared village rules identify missing facts such as actual home usage and written village charges. The live proposal role named `test-assumptions` does not itself mark stage 4 as used. |
| 5. Generate a spectrum | With active context, Mettle asks three roles in parallel. `follow-request` advances the request, `test-assumptions` suggests an uncertainty worth exploring, and `explore-connection` links relevant details. Soul filters candidates. Mettle records **Used** when proposals are offered. |
| 6. Emulate consequences | The deeper prepared village-day comparison illustrates a walking route with seating and shelter. No model call is needed. The live path has no dedicated emulation call. |
| 7. Challenge and test | Mettle can dispatch a selected YouTube search. A dispatched attempt counts as **Used**, even if it returns nothing usable. Returned videos are leads whose claims still need verification. |
| 8. Deliberate | The prepared and live builders leave formal weighing of trade-offs skipped. There is no dedicated deliberation call. |
| 9. Human judgement and consent | The person can select a conversational direction. The current flows do not record that choice as consent to a real-world intervention. |
| 10. Act | These flows do not execute a real-world intervention. A dispatched video lookup is counted as a tool call under stage 7. |
| 11. Observe lived consequences | The current flows do not collect a verified lived outcome. |
| 12. Reflect and learn | A person can rate a prepared reply. The rating stays associated with the reviewed revision and does not update policy. |
| 13. Revise understanding | A prepared focus correction updates the enquiry. In a live turn, Soul can replace a prior entry on an explicit correction, and Mettle records the replacement as revision. |

## Reading the call counts

The three live roles are separate prompts through the configured model route. On a live turn with active context, Mettle can dispatch four model requests in total, including the initial reply request. A previously selected video lookup can run alongside proposal generation. Counts measure dispatches, including failed requests. They do not measure evidence quality or record a separate success for each stage.

In the **prepared village** enquiry, “What about my energy bills?” can use stages 1–5 with zero model calls and zero external tool calls. The reply identifies missing records and keeps comparison directions available. Stage 7 stays skipped because no bill or source was checked. A later correction about walkability can use stage 13 on the new reply.

In the **general enquiry**, Soul compiles the selected direction into a plan and Mettle dispatches the named capability through its registry. The four general directions map to `conversation.listen`, `knowledge.explain`, `reflection.options` and `support.options`. These capability names are separate from the three live proposal roles. Stop and explicit urgent-signal plans have no executable steps.

## Implementation references

- [Mettle path selection](../../apps/runtime-api/src/soul/service.ts), [live role prompts and stage assignment](../../apps/runtime-api/src/soul/live.ts), [model and search dispatch](../../apps/runtime-api/src/soul/uc00.ts).
- In the sibling Judgement Soul checkout, see [the stage contract](../../../judgement-soul/src/protocol-contract.ts), [prepared stage mapping](../../../judgement-soul/src/village-protocol.ts), [context and proposal rules](../../../judgement-soul/src/live-context.ts) and [general capability mapping](../../../judgement-soul/src/compile-enquiry.ts). Sibling links resolve in the local development layout.
