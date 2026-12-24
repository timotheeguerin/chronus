import { ChronusError } from "../utils/errors.js";
import type { VerifyReporterFactory } from "./types.js";
import type { VerifyReporterInit } from "./types.js";

export async function runVerifyReporter<T>(name: string, init: VerifyReporterInit<T>): Promise<void> {
  const module = await import(name);
  if (module.default === undefined) {
    throw new ChronusError(`Verify reporter "${name}" doesn't have a default export.`);
  }
  if (typeof module.default !== "function") {
    throw new ChronusError(`Verify reporter "${name}" default export should be a function`);
  }
  const reporter = module.default as VerifyReporterFactory<T>;
  await reporter(init);
}
