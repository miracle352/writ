import { describe, expect, it } from "vitest";
import { readAddress } from "./wallet";

describe("reading a CIP-30 address", () => {
  it("turns the merchant's hex address into bech32 and its payment key", () => {
    const hex = "00" + "979ce57ed2641489a0ed45ee1000f1a43de9a60db40dbdf364c30faf" + "0ba5de734813192b8f79fd93c1babd04a3816e4839e63a8e3ad1127c";
    expect(readAddress(hex)).toEqual({
      address:
        "addr_test1qzteeet76fjpfzdqa4z7uyqq7xjrm6dxpk6qm00nvnpsltct5h08xjqnry4c770aj0qm40gy5wqkujpeucaguwk3zf7qxyf7hq",
      keyHash: "979ce57ed2641489a0ed45ee1000f1a43de9a60db40dbdf364c30faf",
    });
  });

  it("has no key hash for a script address", () => {
    const hex = "70" + "5a5b690557e0ffdfa7a6b534cc6d4650df34d6b86793bd1241ce9680";
    const r = readAddress(hex);
    expect(r.address).toBe("addr_test1wpd9k6g92ls0lha8566nfnrdgegd7dxkhpne80gjg88fdqqwgl49l");
    expect(r.keyHash).toBeNull();
  });
});
