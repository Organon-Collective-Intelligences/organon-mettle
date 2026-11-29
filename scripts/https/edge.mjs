import https from "node:https";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const hosts = new Set([
  "organon.localhost:4443",
  "localhost:4443",
  "127.0.0.1:4443",
]);
const hop = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
]);
const headersOf = (headers) =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => !hop.has(key)));
export function createEdge(tls, ports = { api: 4300, web: 4171 }) {
  const server = https.createServer(
    { ...tls, minVersion: "TLSv1.2" },
    (request, reply) => {
      if (
        !hosts.has(request.headers.host) ||
        !request.url?.startsWith("/") ||
        request.url.startsWith("//")
      ) {
        reply.writeHead(421);
        reply.end("Unknown local origin.");
        return;
      }
      const api =
        request.url === "/api/account" ||
        request.url.startsWith("/api/account/");
      const upstream = http.request(
        {
          hostname: "127.0.0.1",
          port: api ? ports.api : ports.web,
          path: request.url,
          method: request.method,
          headers: headersOf(request.headers),
        },
        (response) => {
          reply.writeHead(response.statusCode ?? 502, {
            ...headersOf(response.headers),
            "strict-transport-security": "max-age=86400",
            "x-content-type-options": "nosniff",
          });
          response.pipe(reply);
        },
      );
      upstream.setTimeout(40000, () => upstream.destroy());
      upstream.on("error", () => {
        if (!reply.headersSent)
          reply.writeHead(502, {
            "content-type": "text/plain",
            "cache-control": "no-store",
          });
        reply.end("The local Organon service is unavailable.");
      });
      request.on("aborted", () => upstream.destroy());
      reply.on("close", () => {
        if (!reply.writableEnded) upstream.destroy();
      });
      request.pipe(upstream);
    },
  );
  server.on("upgrade", (request, socket, head) => {
    if (
      !hosts.has(request.headers.host) ||
      request.headers.origin !== `https://${request.headers.host}` ||
      request.headers["sec-websocket-protocol"] !== "vite-hmr" ||
      new URL(request.url, "https://organon.localhost:4443").pathname !== "/"
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = http.request({
      hostname: "127.0.0.1",
      port: ports.web,
      path: request.url,
      headers: {
        ...headersOf(request.headers),
        connection: "Upgrade",
        upgrade: "websocket",
      },
    });
    upstream.on("upgrade", (response, peer, first) => {
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers)
          .map(([key, value]) => `${key}: ${value}`)
          .join("\r\n")}\r\n\r\n`,
      );
      if (first.length) socket.write(first);
      if (head.length) peer.write(head);
      peer.pipe(socket);
      socket.pipe(peer);
      peer.on("error", () => socket.destroy());
      socket.on("error", () => peer.destroy());
      socket.on("close", () => peer.destroy());
    });
    upstream.on("response", () =>
      socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"),
    );
    upstream.on("error", () => socket.destroy());
    upstream.end();
  });
  return server;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL("../../infra/https/private/", import.meta.url);
  const server = createEdge({
    key: await readFile(new URL("server.key", root)),
    cert: await readFile(new URL("server.crt", root)),
  });
  server.listen(4443, "127.0.0.1", () =>
    console.log("Local HTTPS edge: https://organon.localhost:4443"),
  );
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => server.close());
}
