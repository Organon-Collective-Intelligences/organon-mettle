# Repository and deployment boundaries

```mermaid
flowchart LR
  L1[organon-platform: Vue UX and renderer] -->|HTTPS REST; learning POST SSE| API[Mettle runtime API]
  BE[organon-be: independent business-agent community] -->|Authorised REST client| API
  BE --> BS[BE local prototype records]
  API --> S[judgement-soul: intention and enquiry plan]
  S --> R[runtime: registered, authorised capability graph]
  R --> C[experience-composer: validated declarative document]
  C -->|organon.experience/v1| L1
  L1 -->|organon.experience-event/v1| API
  API --> DB[(Private PostgreSQL records with forced RLS)]
  API --> ID[Existing OIDC identity and mandatory 2FA]
  API --> P[Existing provider and approved connector adapters]
```

Layer 1 imports browser-safe contracts and a REST client. It never imports model keys, storage, provider SDKs, Soul execution or server-side Composer. Local test fixtures may import the API package as a development dependency; that is not a browser dependency.

As of 29 November 2026, Soul's implementation is the independent sibling repository `judgement-soul`, installed as `@organon/judgement-soul`. Mettle owns its invocation and authorisation. The contracts-only subpath supplies direction/depth validators re-exported by Mettle's experience contracts; full UI/event contracts and Composer remain here. Build Soul before installing Mettle. The former `packages/judgement-soul` implementation is removed, rather than maintained as a second copy.

Mettle is one Node deployment with separate packages, not a service mesh. Its existing source-grounded learning graph remains a domain workflow; the new bounded capability executor supports the independent Soul flow. Both use LangGraph. The first Soul capabilities are fixed reference functions with no model or external effects. A library import connects Soul, runtime and Composer inside the server; REST connects repositories/applications.

The infrastructure role (Layer 3) is deployment and operation: certificates/HTTPS edge, identity, database, secrets, model hosting and observability. Local infrastructure is supplied in Mettle for reproducible development. A future production deployment can provision these independently and run the same Node API behind a trusted HTTPS proxy. No new production infrastructure repository or public deployment was created in this step.

BE may direct work and aggregate verifiable test evidence, but its current local JSON and browser storage are not a shared membership database. The connection check establishes authenticated protocol compatibility only. Banking, CRM, marketing and machine-to-machine agent identity require separately granted capabilities and appropriate review; none are implicitly activated by a browser session or an LLM key.

Future expansion should be driven by observed needs: reviewed content and licences; evidence retrieval and adjudication; source withdrawal; scoped learning memory and consent; assessor moderation; human/agent judgement sampling; organisation-scoped runtime authority; durable jobs and events. The first slice deliberately exposes missing evidence rather than fabricating it. Passing software checks does not validate those future services or judgement quality.
