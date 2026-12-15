// Fetching a URL the model chose, safely. The app runs in a cluster next to other services and a cloud
// metadata server, so a page fetch may only reach the public internet:
//   - http and https only, on the usual ports (80, 443), with no user name or password in the URL;
//   - the host's addresses are checked when the connection is made (so a DNS answer can't swap in an
//     internal address after the check), and IP addresses written in the URL are checked too;
//   - redirects are followed by hand, at most 5, each one checked the same way;
//   - at most MAX_BYTES of body, and a time limit for the whole fetch.
import { BlockList, isIP } from "node:net";
import { Agent, buildConnector, fetch as undiciFetch } from "undici";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";

const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;
const USER_AGENT = "Mozilla/5.0 (compatible; quirq-chat; reads a page for a user)";

const blocked = new BlockList();
// Not the public internet: "this" network, private, carrier-grade NAT (also Tailscale), loopback,
// link-local (cloud metadata), IETF and documentation ranges, benchmarking, multicast, reserved.
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
// Unspecified, loopback and IPv4-compatible, NAT64, discard, Teredo, documentation, 6to4, unique-local,
// link-local, site-local, multicast. IPv4-mapped addresses (::ffff:a.b.c.d) need no rule of their own:
// BlockList checks them against the IPv4 rules above (and a ::ffff:0:0/96 rule would match every IPv4).
for (const [net, bits] of [
  ["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

export class FetchRefused extends Error {}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return false;
  return !blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

/** Connects only to public addresses: used by http(s).request in place of dns.lookup. */
export function safeLookup(
  hostname: string,
  options: { all?: boolean },
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) {
  dnsLookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const bad = addresses.find((a) => !isPublicAddress(a.address));
    if (bad || !addresses.length) return callback(new FetchRefused(`${hostname} is not on the public internet.`), "");
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

/** Checks a URL before it is fetched; throws FetchRefused with a reason the model can read. */
export function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRefused("That is not a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchRefused("Only http and https pages can be read.");
  if (url.username || url.password) throw new FetchRefused("URLs with a user name or password are not read.");
  if (url.port && !["80", "443"].includes(url.port)) throw new FetchRefused("Only pages on the usual ports (80, 443) can be read.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) throw new FetchRefused(`${host} is not on the public internet.`);
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.svc|.*\.cluster\.local)$/i.test(host)) {
    throw new FetchRefused(`${host} is not on the public internet.`);
  }
  return url;
}

export type Fetched = { url: string; status: number; contentType: string; body: Buffer };

/** GETs a public URL, following redirects, within the limits above. */
export async function safeFetch(raw: string, signal: AbortSignal): Promise<Fetched> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  let url = checkUrl(raw);
  for (let hop = 0; ; hop++) {
    const res = await getOnce(url, deadline);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.location) {
      if (hop >= MAX_REDIRECTS) throw new FetchRefused("Too many redirects.");
      url = checkUrl(new URL(res.location, url).toString());
      continue;
    }
    return { url: url.toString(), status: res.status, contentType: res.contentType, body: res.body };
  }
}

function getOnce(url: URL, signal: AbortSignal): Promise<{ status: number; location?: string; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error(timedOut(signal)));
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      {
        method: "GET",
        lookup: safeLookup as never,
        signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5",
          "Accept-Language": "en;q=1, *;q=0.5",
          "Accept-Encoding": "gzip, deflate, br",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "");
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, location: res.headers.location, contentType, body: Buffer.alloc(0) });
        }
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        const stream =
          encoding === "gzip" ? res.pipe(zlib.createGunzip()) :
          encoding === "deflate" ? res.pipe(zlib.createInflate()) :
          encoding === "br" ? res.pipe(zlib.createBrotliDecompress()) :
          res;
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) {
            // Enough to read: keep what came and stop.
            chunks.push(c.subarray(0, c.length - (size - MAX_BYTES)));
            req.destroy();
            resolve({ status, contentType, body: Buffer.concat(chunks) });
            return;
          }
          chunks.push(c);
        });
        stream.on("end", () => resolve({ status, contentType, body: Buffer.concat(chunks) }));
        stream.on("error", (e) => reject(e));
      },
    );
    req.on("error", (e) => reject(e instanceof FetchRefused ? e : signal.aborted ? new Error(timedOut(signal)) : e));
    req.end();
  });
}

const timedOut = (signal: AbortSignal) =>
  signal.reason instanceof DOMException && signal.reason.name === "TimeoutError" ? `the page took longer than ${TIMEOUT_MS / 1000} seconds.` : "stopped.";

/** The body as text, in the charset the server named (UTF-8 if none). */
export function decodeBody(f: Fetched): string {
  const charset = /charset=["']?([\w-]+)/i.exec(f.contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(f.body);
  } catch {
    return new TextDecoder("utf-8").decode(f.body);
  }
}

// ── Services: connectors (MCP servers) the user adds ────────────────────────────────────────────────
// The same rule for a long-lived connection: every socket the agent opens is checked when it connects
// (the host's addresses through safeLookup, an IP written in the URL directly), so redirects and DNS
// changes can't reach the cluster either. Only https: connectors carry the user's tokens.
// MCP_UNSAFE_ALLOW_ORIGINS (e.g. "http://127.0.0.1:9101") lets the end-to-end test reach its own local
// servers; never set it on a real deployment.
const MAX_SERVICE_BYTES = 16_000_000; // one response; a longer stream is cut off (and reconnected)
const MAX_SERVICE_REDIRECTS = 5;
const unsafeOrigins = new Set(
  (process.env.MCP_UNSAFE_ALLOW_ORIGINS ?? "").split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean),
);
const unsafeHosts = new Set([...unsafeOrigins].map((o) => new URL(o).host));

const connectPublic = buildConnector({ lookup: safeLookup as never, timeout: 10_000 });
const publicAgent = new Agent({
  connect: (opts, callback) => {
    const host = opts.hostname.replace(/^\[|\]$/g, "");
    const allowed = unsafeHosts.has(`${opts.hostname}:${opts.port}`) || unsafeHosts.has(opts.hostname);
    if (!allowed && isIP(host) && !isPublicAddress(host)) {
      callback(new FetchRefused(`${host} is not on the public internet.`), null);
      return;
    }
    connectPublic(opts, callback);
  },
});

/** Checks a connector's URL (or one it sends us to); throws FetchRefused with the reason. */
export function checkServiceUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(String(raw));
  } catch {
    throw new FetchRefused("That is not a valid URL.");
  }
  if (unsafeOrigins.has(url.origin)) return url;
  if (url.protocol !== "https:") throw new FetchRefused("Connectors must use https.");
  if (url.username || url.password) throw new FetchRefused("Put a key in the key field, not in the URL.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) throw new FetchRefused(`${host} is not on the public internet.`);
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.svc|.*\.cluster\.local)$/i.test(host)) {
    throw new FetchRefused(`${host} is not on the public internet.`);
  }
  return url;
}

/**
 * fetch() for connectors: public https only, checked on every connection; redirects followed by hand
 * (each checked) unless the caller asks for "manual"; at most MAX_SERVICE_BYTES of body. Streams.
 */
export async function publicFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  if (input instanceof Request) throw new FetchRefused("publicFetch takes a URL.");
  let url = checkServiceUrl(input);
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  const manual = init.redirect === "manual" || init.redirect === "error";
  for (let hop = 0; ; hop++) {
    const res = (await undiciFetch(url, {
      ...(init as object),
      method,
      body: body as never,
      redirect: "manual",
      dispatcher: publicAgent,
    } as never)) as unknown as Response;
    const location = res.headers.get("location");
    if (manual || res.status < 300 || res.status >= 400 || !location) return capped(res);
    await res.body?.cancel();
    if (hop >= MAX_SERVICE_REDIRECTS) throw new FetchRefused("Too many redirects.");
    url = checkServiceUrl(new URL(location, url));
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
    }
  }
}

function capped(res: Response): Response {
  if (!res.body || [101, 204, 205, 304].includes(res.status)) return res;
  let size = 0;
  const body = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        size += chunk.byteLength;
        if (size > MAX_SERVICE_BYTES) ctl.error(new FetchRefused(`The server sent more than ${MAX_SERVICE_BYTES / 1e6} MB.`));
        else ctl.enqueue(chunk);
      },
    }),
  );
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
