import type { IFetcher } from "@meshsdk/core";

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against.
 * Works with Blockfrost-compatible providers (`blocks/latest`) and Koios (`tip`).
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  try {
    const block = await fetcher.get("blocks/latest");
    if (Number.isFinite(Number(block?.time))) return Number(block.time) * 1000;
  } catch {
    // Not a Blockfrost-compatible provider: try Koios.
  }
  const tip = await fetcher.get("tip");
  const time = Number((Array.isArray(tip) ? tip[0] : tip)?.block_time);
  if (!Number.isFinite(time)) throw new Error("Could not read the chain tip time from the provider");
  return time * 1000;
}
