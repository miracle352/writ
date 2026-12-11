import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import handler from "./chain";

// A stand-in for the Demeter port: echoes what it received.
let server: Server;
let base = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      res.writeHead(req.url?.startsWith("/txs/") ? 404 : 200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          method: req.method,
          url: req.url,
          type: req.headers["content-type"] ?? null,
          key: req.headers["dmtr-api-key"] ?? null,
          bytes: [...body],
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(() => server.close());
beforeEach(() => {
  process.env.DEMETER_BLOCKFROST_URL = base;
  delete process.env.DEMETER_API_KEY;
});

const call = (path: string, init?: RequestInit, extra = "") =>
  handler(new Request(`https://writ.example/api/chain?path=${encodeURIComponent(path)}${extra}`, init));

describe("the /chain proxy to Demeter", () => {
  it("forwards reads with their query string", async () => {
    const res = await call("addresses/addr_test1qz96ev/utxos", undefined, "&page=2");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ method: "GET", url: "/addresses/addr_test1qz96ev/utxos?page=2" });
  });

  it("forwards a transaction as raw bytes", async () => {
    const cbor = new Uint8Array([0x84, 0xa4, 0x00, 0xff]);
    const res = await call("tx/submit", { method: "POST", headers: { "content-type": "application/cbor" }, body: cbor });
    expect(await res.json()).toMatchObject({ method: "POST", url: "/tx/submit", type: "application/cbor", bytes: [0x84, 0xa4, 0x00, 0xff] });
  });

  it("passes the port's status through", async () => {
    const res = await call(`txs/${"a".repeat(64)}`);
    expect(res.status).toBe(404);
  });

  it("refuses routes the app doesn't use", async () => {
    for (const path of ["pools", "metadata/txs/labels", "addresses/addr1mainnet/utxos", "../secret", "blocks/latest/../../x"]) {
      expect((await call(path)).status).toBe(403);
    }
    expect((await call("blocks/latest", { method: "DELETE" })).status).toBe(405);
  });

  it("sends the key in the auth header when both URL and key are set", async () => {
    process.env.DEMETER_API_KEY = "dmtr_secret";
    const res = await call("blocks/latest");
    expect(await res.json()).toMatchObject({ url: "/blocks/latest", key: "dmtr_secret" });
  });

  it("answers 503 when no port is configured, so the app falls back", async () => {
    delete process.env.DEMETER_BLOCKFROST_URL;
    expect((await call("health")).status).toBe(503);
  });

  it("builds the endpoint from a bare key", async () => {
    delete process.env.DEMETER_BLOCKFROST_URL;
    process.env.DEMETER_API_KEY = "dmtr_test";
    // Reaching the real host isn't the point; the URL it would call is.
    const seen: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: string) => {
      seen.push(String(u));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      await call("blocks/latest");
    } finally {
      globalThis.fetch = real;
    }
    expect(seen).toEqual(["https://dmtr_test.cardano-preprod.blockfrost-m1.dmtr.host/blocks/latest"]);
  });
});
