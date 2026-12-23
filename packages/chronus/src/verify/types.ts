import type { ChangeStatus } from "../change/find.js";
import type { CIContext } from "../utils/ci-context.js";
import type { ChronusWorkspace } from "../workspace/types.js";

export interface VerifyReporterInit<T> {
  readonly workspace: ChronusWorkspace;
  readonly status: ChangeStatus;
  readonly exemption?: string;
  /** Packages whose version changed in this PR; they don't need a new changeset. */
  readonly releasedPackages: ReadonlySet<string>;
  readonly context: CIContext;
  readonly options: T;
}

export type VerifyReporterFactory<T> = (init: VerifyReporterInit<T>) => void | Promise<void>;
