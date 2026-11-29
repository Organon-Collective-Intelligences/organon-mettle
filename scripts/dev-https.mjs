import { spawn } from "node:child_process";
const run = (args, options = {}) =>
  spawn("pnpm", args, { stdio: "inherit", detached: process.platform !== "win32", ...options });
async function finish(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error("Local startup step failed.")),
    );
  });
}
await finish(run(["accounts:prepare"]));
await finish(run(["https:prepare"]));
await finish(run(["accounts:ensure"]));
const children = [
  run(["--filter", "@organon/mettle-api", "dev"]),
  ...(!process.argv.includes("--runtime-only") ? [run(
    ["--dir", "../organon-platform", "--filter", "@organon/care-studio", "dev"],
    { env: { ...process.env, ORGANON_LOCAL_HTTPS: "1" } },
  )] : []),
  run(["https:dev"]),
];
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if(!child.pid)continue;
    try{if(process.platform!=="win32")process.kill(-child.pid,"SIGTERM");else child.kill("SIGTERM");}catch(error){if(error.code!=="ESRCH")throw error;}
  }
};
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
for (const child of children) {
  child.once("error", () => {
    if (!stopping) {
      process.exitCode = 1;
      stop();
    }
  });
  child.once("exit", (code) => {
    if (!stopping) {
      process.exitCode = code ?? 1;
      stop();
    }
  });
}
