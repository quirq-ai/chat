// The address people reach the app at, for links that leave it and come back (a connector's sign-in).
// APP_URL if set; otherwise the request's own host, as the proxy in front of the app forwards it.
export function originOf(req: Request): string {
  const fixed = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const h = req.headers;
  const host = h.get("x-forwarded-host")?.split(",")[0].trim() || h.get("host") || new URL(req.url).host;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() || (local ? "http" : "https");
  return `${proto}://${host}`;
}

export const callbackUrl = (req: Request) => `${originOf(req)}/api/connectors/callback`;
