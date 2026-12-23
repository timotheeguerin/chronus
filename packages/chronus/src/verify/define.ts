import type { VerifyReporterFactory } from "./types.js";

export function defineVerifyReporter<T>(fn: VerifyReporterFactory<T>): VerifyReporterFactory<T> {
  return fn;
}
