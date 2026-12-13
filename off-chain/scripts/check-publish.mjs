// Refuses to publish a package without the validators inside: dist/ must have
// been built after an on-chain build wrote ../blueprint/plutus.json.
import { hasBundledBlueprint } from "../dist/blueprint.js";

if (!hasBundledBlueprint()) {
  console.error("dist/ has no blueprint. Run `just build` at the repo root (needs Aiken), then publish.");
  process.exit(1);
}
console.log("dist/ carries the Writ validator; ok to publish.");
