# Human testing — local Mettle extraction and Soul

## Preparation

Use a fictional situation, never a real care record. Start the three local services with `pnpm dev:https` from Mettle after installing both repos. Trust only the generated public CA certificate in your browser, then open https://organon.localhost:4443. The local identity service uses its existing loopback HTTP address. Test email is visible only in local Mailpit at http://127.0.0.1:8025; it is not delivered to a real inbox.

## What to try

1. Use an existing account, or register a fictional account; verify email and set up an authenticator. Confirm the existing account/settings/learning journeys still work.
2. In Learn, select **Try guided enquiry**. Read the attribution/privacy note and confirm fictional input. Start the example.
3. Check the acknowledgement feels proportionate and does not assume a diagnosis. Read the four cards. Use Tab and Enter as well as the pointer; try a phone width and enlarged browser text.
4. Choose **Be heard**, then **Change direction**. Repeat Understand, Find a path, Connect. Each should do something different. Expand **How this response was made** to see the selected strategy and capability.
5. Understand must clearly say approved research is unavailable and offer no invented citations. The flow must not pretend to provide clinical advice or a live model answer.
6. Use **Something else / your own words**. Check it accepts your direction without locking you into a permanent profile.
7. Stop. Check no further enquiry action is offered. Reload saved enquiry; it remains stopped. Delete it; the starting form returns. After one hour, an undeleted session is unavailable and is removed by runtime cleanup.
8. Disconnect/reconnect the network or stop/restart Mettle. A failed action should show an honest error, support retry of the same event and offer reload of the authoritative saved state.
9. Sign out; protected experience content must disappear. A different account or app must not retrieve your session.
10. Open BE separately on http://127.0.0.1:5178 and choose **Check Mettle connection**. This only checks runtime compatibility and authentication. Sessions on `organon.localhost` and `127.0.0.1` use different cookie hosts; sign in through the HTTP loopback Care Studio origin for the current BE loopback check. Business records should stay local.

## Feedback requested before expanding

- Did the acknowledgement and cards help you decide what to do?
- Could you pause, change direction and stop without effort?
- Was it clear which text was reference/adapted material and whether evidence existed?
- Did anything feel like a diagnosis, pressure to continue or an unsupported claim?
- Did you lose focus, encounter overflow, or struggle with keyboard/zoom/phone use?

Record app, approximate time, fictional scenario, action, expected/observed result and severity. Avoid passwords, API keys, personal care information or authenticator secrets in feedback. Human review is required before replacing these reference responses with reviewed content or live capabilities.
