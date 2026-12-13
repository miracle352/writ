import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accountScripts, type WritDeployment } from "./writ.js";

// The addresses and script hashes of the accounts already on preprod, recorded
// on Dec 13, 2026. Any change to how the SDK derives scripts from a deployment
// that moves one of these would orphan a live account: this test must never be
// edited to make it pass.
const RECORDED: Record<string, Record<string, string>> = {
  "writ-account.json": {
    settingsPolicy: "9908dc896980e423e95c9b9fcd4a477907ff86d48e812182facc1372",
    settingsAddress: "addr_test1wzvs3hyfdxqwgglftjdeln22gaus0lux6j8gzgvzltxpxus5qgypp",
    walletHash: "5a5b690557e0ffdfa7a6b534cc6d4650df34d6b86793bd1241ce9680",
    walletAddress: "addr_test1wpd9k6g92ls0lha8566nfnrdgegd7dxkhpne80gjg88fdqqwgl49l",
    walletUnit: "5a5b690557e0ffdfa7a6b534cc6d4650df34d6b86793bd1241ce968077726974",
    writHash: "e23c6716109acf88f190c232dfb11820845a4b2636ed26f018d79548",
  },
  "mainnet-shaped.json": {
    settingsPolicy: "7828eeb6c1a7c36efee919b902cbb1655ee6a21a15cc81aa2e11e14c",
    settingsAddress: "addr_test1wpuz3m4kcxnuxmh7ayvmjqktk9j4ae4zrg2ueqd29cg7znq7mdcmr",
    walletHash: "037394b82e6ef2a70b4e21b736bc36ff55dfec65e1e85a527ad8572d",
    walletAddress: "addr_test1wqph899c9eh09fctfcsmwd4uxml4thlvvhs7skjj0tv9wtgmtnfh9",
    walletUnit: "037394b82e6ef2a70b4e21b736bc36ff55dfec65e1e85a527ad8572d77726974",
    writHash: "439b3141f9a68098a12696354da40b09fa6857ebb6be887c68c82a3b",
  },
  "keeper-demo.json": {
    settingsPolicy: "7318ff1c27e51f309b607034e3b29135a486f7b7b923bcfe584d22ad",
    settingsAddress: "addr_test1wpe33lcuylj37vymvpcrfcajjy66fphhk7uj8087tpxj9tgxtatun",
    walletHash: "2e0c695aad72b50092067ebd91897dfe4537de676b77abf3e0aa7696",
    walletAddress: "addr_test1wqhqc62644et2qyjqeltmyvf0hly2d77va4h02lnuz48d9s9v07mk",
    walletUnit: "2e0c695aad72b50092067ebd91897dfe4537de676b77abf3e0aa769677726974",
    writHash: "c17013cc5676144df19aa71df263ff5a992a0e7b1f8f30c983514fdc",
  },
};

const load = (file: string): WritDeployment => {
  const raw = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf-8"));
  return { ...raw, actionFee: BigInt(raw.actionFee) };
};

describe("deployed accounts keep their addresses and script hashes", () => {
  for (const [file, recorded] of Object.entries(RECORDED)) {
    it(file, () => {
      const s = accountScripts(load(file), 0);
      const now = Object.fromEntries(Object.keys(recorded).map((k) => [k, (s as Record<string, unknown>)[k]]));
      expect(now).toEqual(recorded);
    });
  }
});
