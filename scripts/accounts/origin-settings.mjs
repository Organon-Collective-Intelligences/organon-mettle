/** Local setup only: make redirects match the operator's explicit allowed origins. */
export function localClientOrigins(raw) {
  const origins = [
    ...new Set(
      raw.split(",").map((value) => {
        const url = new URL(value.trim());
        if (
          !["127.0.0.1", "localhost", "organon.localhost"].includes(
            url.hostname,
          ) ||
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          throw new Error(
            "Local identity redirects require explicit loopback origins.",
          );
        return url.origin;
      }),
    ),
  ];
  return {
    redirectUris: origins.map((origin) => `${origin}/api/account/callback`),
    webOrigins: [],
    logoutUris: origins.map((origin) => `${origin}/`).join("##"),
  };
}
