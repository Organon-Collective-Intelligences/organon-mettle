// @vitest-environment node
import { describe, expect, it } from "vitest";
import { allowsBillingChoice } from "./loginChoice.ts";
describe("billing intent on login navigation", () => {
  const origins = ["http://127.0.0.1:4171", "http://127.0.0.1:4172"];
  for (const site of ["same-origin", "none"])
    it(`accepts ${site} navigation`, () =>
      expect(allowsBillingChoice({ "sec-fetch-site": site }, origins)).toBe(
        true,
      ));
  it("accepts navigation from another configured experience", () => {
    expect(
      allowsBillingChoice(
        { "sec-fetch-site": "same-site", referer: "http://127.0.0.1:4172/" },
        origins,
      ),
    ).toBe(true);
  });
  for (const headers of [
    {},
    { "sec-fetch-site": "cross-site", referer: "https://untrusted.example/" },
    { "sec-fetch-site": "same-site", referer: "http://127.0.0.1:9000/" },
    { referer: "invalid" },
  ])
    it("rejects intent without a trusted browser navigation", () =>
      expect(allowsBillingChoice(headers, origins)).toBe(false));
});
