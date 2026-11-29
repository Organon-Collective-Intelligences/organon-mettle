import { it, expect } from "vitest";
import { secureCookie } from "./cookiePolicy.ts";
it("secures HTTPS cookies while preserving loopback HTTP compatibility", () => {
  const origins = ["https://organon.localhost:4443", "http://127.0.0.1:4171"];
  expect(secureCookie("organon.localhost:4443", origins, true)).toBe(true);
  expect(secureCookie("127.0.0.1:4171", origins, true)).toBe(false);
  expect(secureCookie("attacker.test", origins, false)).toBe(true);
});
