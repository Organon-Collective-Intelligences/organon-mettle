/** Resolve cookie security from an operator-approved origin, never forwarded headers. */
export function secureCookie(
  host: string | undefined,
  origins: string[],
  local: boolean,
) {
  if (!local) return true;
  const origin = origins.find((value) => new URL(value).host === host);
  return !!origin && new URL(origin).protocol === "https:";
}
