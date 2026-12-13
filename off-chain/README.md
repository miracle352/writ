# writ-off-chain

The SDK for [Writ](https://github.com/miracle352/writ): spending permissions
for IOG's contracts-library Smart Wallet on Cardano. A grant lets one key
spend up to a budget per period, only to listed addresses, until a date. The
Writ validator enforces it on chain. The validator ships inside this package.

```sh
npm install writ-off-chain @meshsdk/core
```

Node 22 or newer. Unaudited, and built on a pre-release library: preprod only.

## Gate content on a subscription

When a customer approves a checkout link from
[writ-main.vercel.app/pay](https://writ-main.vercel.app/pay), your `return`
URL receives their account in `writ_account`. Check it on your server:

```js
import { KoiosProvider } from "@meshsdk/core";
import { isSubscribed } from "writ-off-chain";

const provider = new KoiosProvider("preprod");
const MERCHANT_KEY = "<your payment key hash>";

export async function canRead(writAccount) {
  const a = JSON.parse(writAccount);
  const account = { ...a, actionFee: BigInt(a.actionFee) };
  const sub = await isSubscribed({ provider, network: "preprod", account, merchantKey: MERCHANT_KEY });
  return sub.active; // also: sub.remaining, sub.periodEndsAt, sub.validUntil
}
```

`active` means the grant exists, the account isn't frozen and the grant
hasn't expired.

## More

`WritAccount` builds every transaction: create an account, grant, pull,
freeze, revoke, close. The `writ-off-chain/node` entry adds Node helpers
(providers, wallets from a mnemonic, account files). The full docs, the spec
and the security notes are in the
[repository](https://github.com/miracle352/writ).

Apache-2.0
