import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { config } from "../config.ts";

// Purpose-separated from session-token encryption. Persisted credentials need
// re-encryption before rotating the underlying server root key.
const key = Buffer.from(
  hkdfSync(
    "sha256",
    Buffer.from(config.SESSION_ENCRYPTION_KEY, "hex"),
    Buffer.from("organon-provider-credentials-v1"),
    Buffer.from("aes-256-gcm"),
    32,
  ),
);
const aad = (owner: string, provider: string) =>
  Buffer.from(JSON.stringify(["v1", owner, provider]));
export function encryptProviderKey(
  owner: string,
  provider: string,
  secret: string,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(owner, provider));
  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}
export function decryptProviderKey(
  owner: string,
  provider: string,
  value: string,
) {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1")
    throw new Error("Unsupported provider credential encryption.");
  const iv = Buffer.from(parts[1]!, "base64url"),
    tag = Buffer.from(parts[2]!, "base64url");
  if (iv.length !== 12 || tag.length !== 16)
    throw new Error("Invalid provider credential encryption.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad(owner, provider));
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3]!, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
