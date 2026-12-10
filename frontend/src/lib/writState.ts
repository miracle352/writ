// Read a Writ account's state out of the wallet UTxO's inline datum, as Koios
// returns it (Plutus data in JSON form). Mirrors on-chain/lib/writ/types.ak and
// the decoder in off-chain/src/writ.ts; the frontend keeps its own copy so it
// talks to the chain, not to another component's source.

import { bech32, hexToBytes } from "./bech32";

type J = any;

export type Allowance = { policy: string; name: string; amount: bigint };
export type Grant = {
  recipients: string[];
  limits: Allowance[];
  period: number;
  validUntil: number;
  periodEnd: number;
  spent: bigint[];
};
export type WritState = {
  owners: string[];
  frozen: boolean;
  grants: Array<{ key: string; grant: Grant }>;
};

const ctor = (j: J): number => {
  const c = j?.constructor;
  if (typeof c === "number" || typeof c === "bigint") return Number(c);
  throw new Error("Expected a Plutus constructor");
};
const fields = (j: J): J[] => j.fields;
const int = (j: J): bigint => BigInt(j.int);
const bytes = (j: J): string => j.bytes;

function credential(j: J): { script: boolean; hash: string } {
  return { script: ctor(j) === 1, hash: bytes(fields(j)[0]) };
}

/** Plutus Address data -> bech32 text. Pointer addresses are not supported. */
export function addressFromJson(j: J, networkId: number): string {
  const [payJ, stakeJ] = fields(j);
  const pay = credential(payJ);
  const hrp = networkId === 1 ? "addr" : "addr_test";
  if (ctor(stakeJ) === 1) {
    const header = ((pay.script ? 0b0111 : 0b0110) << 4) | networkId;
    return bech32(hrp, hexToBytes(header.toString(16).padStart(2, "0") + pay.hash));
  }
  const inner = fields(stakeJ)[0];
  if (ctor(inner) !== 0) throw new Error("Pointer addresses are not supported");
  const stake = credential(fields(inner)[0]);
  const type = (pay.script ? 1 : 0) | (stake.script ? 2 : 0);
  const header = (type << 4) | networkId;
  return bech32(hrp, hexToBytes(header.toString(16).padStart(2, "0") + pay.hash + stake.hash));
}

function grantFromJson(j: J, networkId: number): Grant {
  const [recipients, limits, period, validUntil, periodEnd, spent] = fields(j);
  return {
    recipients: recipients.list.map((r: J) => addressFromJson(r, networkId)),
    limits: limits.list.map((l: J) => {
      const [policy, name, amount] = fields(l);
      return { policy: bytes(policy), name: bytes(name), amount: int(amount) };
    }),
    period: Number(int(period)),
    validUntil: Number(int(validUntil)),
    periodEnd: Number(int(periodEnd)),
    spent: spent.list.map(int),
  };
}

export function stateFromJson(j: J, networkId: number): WritState {
  const [owners, frozen, grants] = fields(j);
  return {
    owners: owners.list.map(bytes),
    frozen: ctor(frozen) === 1,
    grants: grants.map.map(({ k, v }: J) => ({ key: bytes(k), grant: grantFromJson(v, networkId) })),
  };
}

/** The wallet datum holds a `spenders` map; pick out Writ's entry by script hash. */
export function writStateFromWalletDatum(datum: J, writHash: string, networkId: number): WritState | null {
  const spenders = fields(datum)?.[0]?.map ?? [];
  const entry = spenders.find(({ k }: J) => bytes(k) === writHash);
  return entry ? stateFromJson(entry.v, networkId) : null;
}

/** What's left of a grant right now; a finished period counts as fresh. */
export function remaining(grant: Grant, now: number): bigint[] {
  const fresh = grant.periodEnd === 0 || now >= grant.periodEnd;
  return grant.limits.map((l, i) => l.amount - (fresh ? 0n : grant.spent[i] ?? 0n));
}
