import { changesRelativeDir } from "../change/common.js";
import type { ChangeDescription } from "../change/types.js";
import { isPackageIncluded } from "../utils/misc-utils.js";
import type { ChronusWorkspace } from "../workspace/types.js";
import type { ReleasePlan } from "./types.js";

export interface ReleasePlanFilterOptions {
  readonly ignorePolicies?: boolean;
  readonly only?: string[];
  readonly exclude?: string[];
}

export interface ReleasePlanNote {
  readonly level: "info" | "warning";
  readonly message: string;
}

/**
 * Explain how a release plan was resolved: which change descriptions were found, which filters
 * were applied and why some change descriptions were not (fully) applied.
 */
export function explainReleasePlan(
  releasePlan: ReleasePlan,
  workspace: ChronusWorkspace,
  options: ReleasePlanFilterOptions = {},
): ReleasePlanNote[] {
  const notes: ReleasePlanNote[] = [...explainFilters(workspace, options)];
  const changeCount = releasePlan.changes.length;
  notes.push(explainChangeCount(changeCount));

  const deferred: string[] = [];
  for (const application of releasePlan.changes) {
    if (application.usage === "used") continue;
    const skipped = application.change.packages.filter((name) => !application.packages.includes(name));
    const filteredOut: string[] = [];
    const notVersioned: string[] = [];
    for (const name of skipped) {
      const pkg = workspace.getPackage(name);
      if (!isPackageIncluded(pkg, options)) {
        filteredOut.push(name);
      } else {
        notVersioned.push(`${name} (${pkg.state})`);
      }
    }
    if (filteredOut.length > 0) {
      deferred.push(`${application.change.id} (${filteredOut.join(", ")})`);
    }
    if (notVersioned.length > 0) {
      notes.push(
        warning(
          `Change "${application.change.id}" targets packages that are not versioned: ${notVersioned.join(", ")}.`,
        ),
      );
    }
  }

  if (deferred.length > 0) {
    notes.push(
      info(
        `${pluralize(deferred.length, "change description")} not applied to packages excluded by the filters and kept for a later release: ${deferred.join(", ")}.`,
      ),
    );
  }

  if (releasePlan.actions.length === 0) {
    notes.push(
      info(
        hasFilters(options) && changeCount > 0
          ? `No changes to release for the packages selected by the filters (${formatFilters(options)}).`
          : "No packages to bump.",
      ),
    );
  }
  return notes;
}

/**
 * Explain a prerelease version bump: which filters were applied and which selected packages have no
 * change description (they still get a prerelease version).
 */
export function explainPrerelease(
  changes: ChangeDescription[],
  workspace: ChronusWorkspace,
  options: ReleasePlanFilterOptions,
  selectedPackages: readonly string[],
): ReleasePlanNote[] {
  const notes: ReleasePlanNote[] = [...explainFilters(workspace, options), explainChangeCount(changes.length)];
  if (selectedPackages.length === 0) {
    notes.push(
      info(
        hasFilters(options)
          ? `No packages selected by the filters (${formatFilters(options)}).`
          : "No packages to bump.",
      ),
    );
    return notes;
  }

  const withoutChanges = selectedPackages.filter((name) => !changes.some((change) => change.packages.includes(name)));
  if (withoutChanges.length === selectedPackages.length && changes.length > 0 && hasFilters(options)) {
    notes.push(
      info(
        `No change descriptions for the packages selected by the filters (${formatFilters(options)}); they still get a prerelease version.`,
      ),
    );
  } else if (withoutChanges.length > 0 && changes.length > 0) {
    notes.push(
      info(
        `No change descriptions for ${withoutChanges.join(", ")}; ${withoutChanges.length === 1 ? "it still gets" : "they still get"} a prerelease version.`,
      ),
    );
  }
  return notes;
}

function explainChangeCount(changeCount: number): ReleasePlanNote {
  return changeCount === 0
    ? info(`No change descriptions found in ${changesRelativeDir}.`)
    : info(`Found ${pluralize(changeCount, "change description")} in ${changesRelativeDir}.`);
}

/** Report the active filters and any filter value that does not match a package or version policy. */
export function explainFilters(workspace: ChronusWorkspace, options: ReleasePlanFilterOptions): ReleasePlanNote[] {
  const notes: ReleasePlanNote[] = [];
  if (hasFilters(options)) {
    notes.push(info(`Filtering packages with ${formatFilters(options)}.`));
  }
  if (options.ignorePolicies) {
    notes.push(info("Ignoring version policies (--ignore-policies)."));
  }

  const knownNames = new Set(workspace.allPackages.flatMap((pkg) => [pkg.name, pkg.policy.name]));
  for (const [flag, values] of [
    ["--only", options.only],
    ["--exclude", options.exclude],
  ] as const) {
    for (const value of values ?? []) {
      if (!knownNames.has(value)) {
        notes.push(warning(`${flag} "${value}" does not match any package or version policy.`));
      }
    }
  }
  return notes;
}

function hasFilters(options: ReleasePlanFilterOptions): boolean {
  return Boolean(options.only?.length || options.exclude?.length);
}

function formatFilters({ only, exclude }: ReleasePlanFilterOptions): string {
  const parts: string[] = [];
  if (only?.length) parts.push(`--only ${only.join(", ")}`);
  if (exclude?.length) parts.push(`--exclude ${exclude.join(", ")}`);
  return parts.join(" ");
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function info(message: string): ReleasePlanNote {
  return { level: "info", message };
}

function warning(message: string): ReleasePlanNote {
  return { level: "warning", message };
}
