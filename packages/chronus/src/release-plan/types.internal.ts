import type { VersionPolicy } from "../config/types.js";
import type { VersionType } from "../types.js";

export interface InternalReleaseAction {
  packageName: string;
  type: VersionType;
  oldVersion: string;
  /** Version to increment from when it differs from `oldVersion` (e.g. the highest version of a linked group). */
  baseVersion?: string;
  policy: VersionPolicy;
}
