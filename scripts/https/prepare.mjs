import { mkdir, chmod, access, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
const root = new URL("../../infra/https/private/", import.meta.url);
await mkdir(root, { recursive: true, mode: 0o700 });
await chmod(root, 0o700);
const file = (name) => fileURLToPath(new URL(name, root));
const exists = async (name) =>
  access(file(name)).then(
    () => true,
    () => false,
  );
const run = (args) => {
  const result = spawnSync("openssl", args, { stdio: "pipe" });
  if (result.status !== 0)
    throw new Error(
      "Local certificate preparation failed. Check OpenSSL availability.",
    );
};
if (!(await exists("ca.key")) && !(await exists("ca.crt"))) {
  run([
    "req",
    "-x509",
    "-newkey",
    "rsa:3072",
    "-sha256",
    "-nodes",
    "-days",
    "365",
    "-keyout",
    file("ca.key"),
    "-out",
    file("ca.crt"),
    "-subj",
    "/CN=Organon local development CA",
    "-addext",
    "basicConstraints=critical,CA:TRUE",
    "-addext",
    "keyUsage=critical,keyCertSign,cRLSign",
  ]);
}
if (!(await exists("ca.key")) || !(await exists("ca.crt")))
  throw new Error(
    "Incomplete certificate authority. Restore the matching local files before continuing.",
  );
if (!(await exists("server.key")) && !(await exists("server.crt"))) {
  run([
    "req",
    "-new",
    "-newkey",
    "rsa:3072",
    "-nodes",
    "-keyout",
    file("server.key"),
    "-out",
    file("server.csr"),
    "-subj",
    "/CN=organon.localhost",
  ]);
  await writeFile(
    file("server.ext"),
    `subjectAltName=DNS:organon.localhost,DNS:localhost,IP:127.0.0.1
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
`,
    { mode: 0o600 },
  );
  run([
    "x509",
    "-req",
    "-in",
    file("server.csr"),
    "-CA",
    file("ca.crt"),
    "-CAkey",
    file("ca.key"),
    "-CAcreateserial",
    "-out",
    file("server.crt"),
    "-days",
    "90",
    "-sha256",
    "-extfile",
    file("server.ext"),
  ]);
}
if (!(await exists("server.key")) || !(await exists("server.crt")))
  throw new Error(
    "Incomplete server certificate. Restore matching local files.",
  );
for (const name of ["ca.key", "server.key", "server.ext", "server.csr"])
  await chmod(file(name), 0o600);
// Add only the selected local origins; retain identity, keys and existing origins.
const path = new URL("../../infra/accounts/.env.local", import.meta.url),
  content = await readFile(path, "utf8"),
  env = parseEnv(content);
if (env.ACCOUNT_LOCAL_DEVELOPMENT !== "true")
  throw new Error(
    "Local HTTPS requires the local development account configuration.",
  );
const origins = [
  ...new Set([
    ...env.APP_ORIGINS.split(","),
    "https://organon.localhost:4443",
    "http://127.0.0.1:5178",
  ]),
];
await writeFile(
  path,
  content.replace(/^APP_ORIGINS=.*$/m, `APP_ORIGINS=${origins.join(",")}`),
  { mode: 0o600 },
);
console.log(
  "Local HTTPS prepared for https://organon.localhost:4443. Trust only infra/https/private/ca.crt in your browser; keep private keys private. Existing identity settings were preserved. Run accounts:configure before sign-in.",
);
