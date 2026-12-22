import type { ChangeDescription } from "../change/types.js";
import type { ChronusWorkspace } from "../index.js";

/** Automatic changelog entries, formatted as Markdown list items without the leading marker. */
export interface PackageMetadataChanges {
  readonly compatibility: readonly string[];
  readonly dependencies: readonly string[];
}

export interface ChangelogGenerator {
  readonly loadData?: (changes: ChangeDescription[], interactive?: boolean) => Promise<void>;
  /** Render the changelog for a package version, including optional automatic metadata notes. */
  readonly renderPackageVersion: (
    newVersion: string,
    changes: ChangeDescription[],
    metadataChanges?: PackageMetadataChanges,
  ) => string;
  /** Render aggregated changelog from multiple packages sharing the same version, with metadata notes keyed by package. */
  readonly renderAggregatedChangelog: (
    newVersion: string,
    changes: Record<string, ChangeDescription[]>,
    metadataChanges?: Readonly<Record<string, PackageMetadataChanges>>,
  ) => string;
}

export interface ChangelogGeneratorInit<T> {
  readonly workspace: ChronusWorkspace;
  readonly options: T;
  /** All the changes(Across all packages) involved in the current operation. This is used if any data must be loaded. */
  readonly changes: ChangeDescription[];

  /** If we are running in an interactive session where we could ask for the user input. */
  readonly interactive: boolean;
}
export type ChangelogGeneratorFactory<T> = (
  init: ChangelogGeneratorInit<T>,
) => ChangelogGenerator | Promise<ChangelogGenerator>;
