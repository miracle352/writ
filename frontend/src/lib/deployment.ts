// The demo account deployed on preprod (see the README's "Deployed on preprod").
// All of this is public chain data. Point the site at another account with the
// VITE_* variables in .env (see .env.example).

const env = import.meta.env;

export const NETWORK_ID = 0;

export const DEPLOYMENT = {
  walletAddress:
    env.VITE_WALLET_ADDRESS || "addr_test1wpd9k6g92ls0lha8566nfnrdgegd7dxkhpne80gjg88fdqqwgl49l",
  settingsAddress:
    env.VITE_SETTINGS_ADDRESS || "addr_test1wzvs3hyfdxqwgglftjdeln22gaus0lux6j8gzgvzltxpxus5qgypp",
  writHash: env.VITE_WRIT_HASH || "e23c6716109acf88f190c232dfb11820845a4b2636ed26f018d79548",
  walletPolicy: env.VITE_WALLET_POLICY || "5a5b690557e0ffdfa7a6b534cc6d4650df34d6b86793bd1241ce9680",
  settingsPolicy: env.VITE_SETTINGS_POLICY || "9908dc896980e423e95c9b9fcd4a477907ff86d48e812182facc1372",
  writStakeAddress: "stake_test17r3rceckzzdvlz83jrpr9ha3rqsggkjtycmw6fhsrrte2jq8hzayt",
  actionFeeAda: 1,
};

/** The account the scheduled keeper (.github/workflows/keeper.yml) pulls from
 * every hour, and the transactions that set it up (not pulls). */
export const KEEPER_LIVE = {
  walletAddress: "addr_test1wzz58cmcsszg3wujgckuhjf48knjtux2tvc237zumhajdmqkt8wwy",
  setupTxs: ["116a3024", "78dcb368", "94085971", "efda7c3d", "e23ae0af"],
};

export const KOIOS_URL = (env.VITE_KOIOS_URL || "/koios").replace(/\/$/, "");

/** What each known transaction did (by hash prefix), so the ledger can name it. */
const KNOWN_TXS: Record<string, string> = {
  bd770166: "Signer settings created",
  d6ac1346: "Account created",
  a1123da6: "Account funded with 200 ADA",
  d4d7e2da: "Merchant key proposed as signer",
  "5978fa7f": "Merchant key applied",
  "11bed406": "Grant written: 20 ADA every 30 days",
  d9be2509: "Merchant pulled 8 ADA",
  "3a1f3e89": "Merchant pulled 1 ADA from the app",
  c160c5a2: "Tester key proposed as signer",
  "1cd69786": "Tester key applied",
  "598b71d3": "Grant written: 10 ADA every 7 days",
  "273e7fcc": "Merchant pulled 1 ADA, 1.3 KB with reference scripts",
  "3278ea6b": "Account funded with 300 tUSD",
  "86eb75ba": "Grant written: 20 ADA and 25 tUSD every 30 days",
  "8a09b513": "Merchant pulled 5 tUSD",
  "0c29c61c": "Merchant pulled 2 tUSD",
  "1adf04a2": "Merchant pulled 2 tUSD",
  "effd5a96": "Merchant pulled 1 ADA",
  "63216c2a": "Merchant pulled 1 ADA",
  "0e9cf5a1": "Merchant pulled 1 tUSD",
};

export const txLabel = (hash: string) => KNOWN_TXS[hash.slice(0, 8)] ?? "Account transaction";

export const txUrl = (hash: string) => `https://preprod.cardanoscan.io/transaction/${hash}`;
export const addressUrl = (addr: string) => `https://preprod.cardanoscan.io/address/${addr}`;

export const REPO_URL = "https://github.com/miracle352/writ";
