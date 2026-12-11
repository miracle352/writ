// Vercel edge function: forwards the app's Blockfrost-style requests to the
// project's own Demeter port, so the hosted site runs on Demeter without its
// key ever reaching the browser or the repo.
//
// Set these in the Vercel project's environment variables:
//   DEMETER_API_KEY         the port's API key
//   DEMETER_BLOCKFROST_URL  optional: the port's endpoint URL from the Console
// With only the key, the endpoint is the preprod Blockfrost port with the key
// in its host name; with a URL too, the key also goes in the auth headers.
// Without either, /chain/health answers 503 and the app falls back to Koios.

export const config = { runtime: "edge" };

// Only the routes the app uses, so this isn't an open proxy to the port.
const ALLOWED =
  /^(health|blocks\/latest|blocks\/[0-9a-f]{64}|epochs\/(latest|\d+)\/parameters|addresses\/addr_test1[0-9a-z]+\/utxos(\/[0-9a-f]+)?|txs\/[0-9a-f]{64}(\/(utxos|cbor))?|tx\/submit|utils\/txs\/evaluate(\/utxos)?|scripts\/[0-9a-f]{56}(\/cbor)?|assets\/[0-9a-f]+(\/addresses)?|accounts\/stake_test1[0-9a-z]+)$/;

export function upstream(env: Record<string, string | undefined>): { base: string; key?: string } | null {
  const url = env.DEMETER_BLOCKFROST_URL?.trim().replace(/\/+$/, "");
  const key = env.DEMETER_API_KEY?.trim() || undefined;
  if (url) return { base: url, key };
  return key ? { base: `https://${key}.cardano-preprod.blockfrost-m1.dmtr.host`, key } : null;
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = (url.searchParams.get("path") ?? "").replace(/^\/+/, "");
  const port = upstream(process.env);
  if (!port) return new Response("Demeter isn't configured", { status: 503 });
  if (!ALLOWED.test(path)) return new Response("Not allowed", { status: 403 });
  if (req.method !== "GET" && req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const query = new URLSearchParams(url.searchParams);
  query.delete("path");
  const qs = query.toString();
  const headers = new Headers({ accept: req.headers.get("accept") ?? "application/json" });
  const type = req.headers.get("content-type");
  if (type) headers.set("content-type", type);
  if (port.key) {
    // Demeter takes the key in either header; send both.
    headers.set("dmtr-api-key", port.key);
    headers.set("project_id", port.key);
  }

  const res = await fetch(`${port.base}/${path}${qs ? `?${qs}` : ""}`, {
    method: req.method,
    headers,
    body: req.method === "POST" ? await req.arrayBuffer() : undefined,
  });
  const out = new Headers({ "content-type": res.headers.get("content-type") ?? "application/json" });
  out.set("cache-control", "no-store");
  return new Response(res.body, { status: res.status, headers: out });
}
