# A live Judgement Soul turn

Read from top to bottom. Numbers refer to the [thirteen protocol stages](judgement-soul-protocol.md#stage-by-stage). Arrows to Soul stay inside the Mettle process. Only arrows from Mettle to the model provider or YouTube can dispatch external requests.

```mermaid
sequenceDiagram
    actor P as Person
    participant M as Organon Mettle
    participant S as Judgement Soul
    participant A as Configured model
    participant Y as YouTube search
    P->>M: Send a message or select a proposal
    M->>A: 1–3 · Request a reply and claims from any new wording
    opt New wording
        M->>S: 2 · Ground claims in the latest message
        S-->>M: Current context, including any replacement for stage 13
    end
    par Generate possible directions
        opt Active context available
            par Follow the person's request
                M->>A: 5 · follow-request
            and Identify a useful uncertainty
                M->>A: 5 · test-assumptions
            and Connect relevant details
                M->>A: 5 · explore-connection
            end
        end
    and Look up a selected example
        opt Person selected public video search and search is configured
            M->>Y: 7 · Search for public examples
            Y-->>M: Discovery leads or no usable result
        end
    end
    M->>S: 5 · Filter proposed directions against active context
    S-->>M: Distinct proposals, possibly none
    M->>S: Submit stage details and actual call counts
    S-->>M: Validated record of all 13 stages for this reply
    M-->>P: Show reply, choices and Judgement used in Care Studio
```

Model arrows show request sites. Dispatch requires a configured provider. Each of the three proposal roles can return one candidate or none. The lookup runs only for a previously selected search proposal. See the [companion explanation](judgement-soul-protocol.md) for the prepared village and general enquiry paths.
