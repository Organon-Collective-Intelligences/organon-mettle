// A GET login URL can carry a mock billing preference. Accept that intent only
// from a trusted app navigation or an explicit address-bar/bookmark visit.
// State/PKCE still bind the subsequent callback to the initiating browser.
export function allowsBillingChoice(
  headers: Record<string, string | string[] | undefined>,
  origins: string[],
) {
  if (["same-origin", "none"].includes(String(headers["sec-fetch-site"])))
    return true;
  try {
    return (
      typeof headers.referer === "string" &&
      origins.includes(new URL(headers.referer).origin)
    );
  } catch {
    return false;
  }
}
