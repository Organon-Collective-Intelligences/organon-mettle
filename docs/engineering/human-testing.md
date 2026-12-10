# Human testing — local Mettle extraction and Soul

## Preparation

Use a fictional situation, never a real care record. Run `npm ci` in the sibling `judgement-soul` repository first, then install Mettle and Platform with `pnpm install --frozen-lockfile`. Use two terminals: `pnpm dev` in Mettle and `pnpm dev` in Platform. Soul is an in-process module and needs no third server. After editing Soul, build it and restart Mettle. Trust only the generated public CA certificate in your browser, then open https://organon.localhost:4443. The local identity service uses its existing loopback HTTP address. Test email is visible only in local Mailpit at http://127.0.0.1:8025; it is not delivered to a real inbox.

## Care Studio cloud conversation

1. Create a key at [OpenRouter API Keys](https://openrouter.ai/settings/keys).
2. Add these settings to Mettle’s ignored `infra/learning/secrets/.env.local`. Replace the placeholder in your local editor. Keep the key out of chat and Git.

   ```dotenv
   SOUL_UC00_MODEL_PROVIDER=openrouter
   SOUL_UC00_MODEL=openrouter/free
   OPENROUTER_API_KEY=replace-with-your-key
   ```

   The free router selects an available model. To repeat tests with the same model, replace `openrouter/free` with a compatible model ID ending in `:free` from the [free models catalogue](https://openrouter.ai/collections/free-models/). The requested route must support JSON output. Mettle requests zero-cost routing and does not fall back to a local model.

3. Restart Mettle with `pnpm dev:https`. Open [Care Studio](https://organon.localhost:4443), sign in and type directly in the **Message** box. Use invented details. The configured cloud provider receives recent conversation turns.

   > I’m 49. My home works for me now, but as I age I want to stay active and independent. What would everyday life in a longevity village be like?

4. Check the reply and the choices underneath it. Three proposal agents may return up to three grounded directions, followed by **Talk more**. Choose **Talk more** and type “Actually, being able to walk to shops is more important to me.” The next turn should reflect the correction and keep the conversation in place.
5. Use **New conversation** to clear the saved conversation and return to the main message box.

A missing key, incompatible model response or exhausted quota appears as an unavailable reply. The conversation does not insert a prepared answer in its place. Public video search is a separate capability. It requires `SOUL_UC00_YOUTUBE_API_KEY` and displays results in the conversation when enabled.

The exact opening above is also in the authenticated Playwright test `UC00 exact opening`. The test verifies the visible conversation and sends an opaque action ID when the cloud supplies a proposal. Set `ORGANON_TEST_REQUIRE_LIVE_PROPOSALS=1` to require an actual proposal in the live smoke test. The deterministic Mettle test uses the same opening to check source grounding, duplicate removal, dispatch of the proposed task and context correction.
