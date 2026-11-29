import { test } from "node:test";
import assert from "node:assert/strict";
import { localClientOrigins } from "../scripts/accounts/origin-settings.mjs";
test("refreshes exact HTTPS and existing HTTP identity redirects without wildcards", () => {
  const result = localClientOrigins(
    "http://127.0.0.1:4171,https://organon.localhost:4443",
  );
  assert.deepEqual(result.redirectUris, [
    "http://127.0.0.1:4171/api/account/callback",
    "https://organon.localhost:4443/api/account/callback",
  ]);
  assert.equal(
    result.logoutUris,
    "http://127.0.0.1:4171/##https://organon.localhost:4443/",
  );
  assert.throws(() => localClientOrigins("https://attacker.test"));
  assert.throws(() =>
    localClientOrigins("https://organon.localhost.attacker.test"),
  );
});
