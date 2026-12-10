import { bundledBlueprint } from "./blueprint.generated.js";

/**
 * Shape of the CIP-57 blueprint produced by the on-chain `aiken build`. Only
 * the fields this library reads are named.
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** True once the on-chain component has been built and bundled. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null && bundledBlueprint.validators.length > 0;
}

/** Compiled code of a validator by its blueprint title, e.g. "writ.writ.withdraw". */
export function validatorCode(title: string): string {
  const v = bundledBlueprint?.validators.find((x) => x.title === title);
  if (!v) throw new Error(`${title} is not in the blueprint: run \`just build\` first`);
  return v.compiledCode;
}
