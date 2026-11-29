import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { createEdge } from "../scripts/https/edge.mjs";
const root = new URL("../infra/https/private/", import.meta.url);
test("local TLS validates the hostname and CA; proxies REST and SSE; rejects unapproved hosts", async () => {
  const web = http.createServer((_req, res) => res.end("Care Studio"));
  const api = http.createServer((req, res) => {
    assert.equal(req.headers.host, "organon.localhost:4443");
    assert.equal(req.headers["x-forwarded-host"], undefined);
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "set-cookie": "test=1; HttpOnly; Secure; SameSite=Lax",
    });
    res.write("data: started\n\n");
    setTimeout(() => res.end("data: completed\n\n"), 20);
  });
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  const edge = createEdge(
    {
      key: await readFile(new URL("server.key", root)),
      cert: await readFile(new URL("server.crt", root)),
    },
    { web: web.address().port, api: api.address().port },
  );
  await new Promise((resolve) => edge.listen(0, "127.0.0.1", resolve));
  const request = (path, host = "organon.localhost:4443") =>
    new Promise((resolve, reject) => {
      https
        .get(
          {
            hostname: "127.0.0.1",
            port: edge.address().port,
            servername: "organon.localhost",
            ca: ca,
            path,
            headers: { host, "x-forwarded-host": "attacker.test" },
          },
          (response) => {
            let body = "";
            response.on("data", (chunk) => (body += chunk));
            response.on("end", () =>
              resolve({
                status: response.statusCode,
                headers: response.headers,
                body,
              }),
            );
          },
        )
        .on("error", reject);
    });
  const ca = await readFile(new URL("ca.crt", root));
  try {
    assert.equal((await request("/")).body, "Care Studio");
    const result = await request("/api/account/health");
    assert.equal(result.status, 200);
    assert.match(result.headers["content-type"], /event-stream/);
    assert.match(result.headers["set-cookie"][0], /Secure/);
    assert.equal(result.body, "data: started\n\ndata: completed\n\n");
    assert.equal((await request("/", "evil.test")).status, 421);
  } finally {
    await Promise.all(
      [edge, web, api].map(
        (server) => new Promise((resolve) => server.close(resolve)),
      ),
    );
  }
});
