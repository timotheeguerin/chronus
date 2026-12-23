import semverGt from "semver/functions/gt.js";

import type { ChangeDescription } from "../change/types.js";
import { getDependentsGraph } from "../dependency-graph/index.js";
import type { VersionType } from "../types.js";
import { isPackageIncluded } from "../utils/misc-utils.js";
import type { ChronusWorkspace } from "../workspace/types.js";
import { applyDependents } from "./determine-dependents.js";
import { incrementVersion } from "./increment-version.js";
import type { InternalReleaseAction } from "./types.internal.js";
import type { ReleaseAction, ReleasePlan, ReleasePlanChangeApplication } from "./types.js";

export interface AssembleReleasePlanOptions {
  readonly ignorePolicies?: boolean;
  readonly only?: string[];
  readonly exclude?: string[];
}

export function assembleReleasePlan(
  changes: ChangeDescription[],
  workspace: ChronusWorkspace,
  options?: AssembleReleasePlanOptions,
): ReleasePlan {
  const packagesByName = new Map(workspace.allPackages.map((pkg) => [pkg.name, pkg]));
  const { changeApplications, actions: requested } = reduceChanges(changes, workspace, {
    only: options?.only,
    exclude: options?.exclude,
  });

  const dependentsGraph = getDependentsGraph(workspace.packages);
  const internalActions = new Map<string, InternalReleaseAction>();
  if (workspace.config.versionPolicies && !options?.ignorePolicies) {
    for (const policy of workspace.config.versionPolicies) {
      if (policy.type === "lockstep") {
        for (const pkgName of policy.packages) {
          const pkg = packagesByName.get(pkgName);
          if (!pkg) throw new Error(`Could not find package ${pkgName}`);
          if (!isPackageIncluded(pkg, { only: options?.only, exclude: options?.exclude })) continue;
          internalActions.set(pkgName, {
            packageName: pkgName,
            type: policy.step as any,
            oldVersion: pkg.version,
            policy: policy,
          });
        }
      }
    }
  }

  for (const request of requested.values()) {
    const existing = internalActions.get(request.packageName);
    if (!existing) {
      internalActions.set(request.packageName, request);
    }
  }

  // Resolve linked targets before dependent checks and whenever a dependent joins the release.
  // This ensures later dependents see the final linked version rather than an intermediate target.
  do {
    if (!options?.ignorePolicies) applyLinks(internalActions, workspace);
    applyDependents({
      actions: internalActions,
      workspace,
      dependentsGraph,
      only: options?.only,
      exclude: options?.exclude,
      onActionUpdated: () => {
        if (!options?.ignorePolicies) applyLinks(internalActions, workspace);
      },
    });
  } while (!options?.ignorePolicies && applyLinks(internalActions, workspace));

  const actions = [...internalActions.values()]
    .filter((x) => x.type !== "none")
    .map((incompleteRelease): ReleaseAction => {
      const { baseVersion: _, ...release } = incompleteRelease;
      return {
        ...release,
        newVersion: getNewVersion(incompleteRelease),
        changes: changes.filter(
          (change) =>
            change.changeKind.versionType !== "none" &&
            change.packages.some((pkgName) => pkgName === incompleteRelease.packageName),
        ),
      };
    });

  return {
    changes: changeApplications,
    actions,
  };
}

function reduceChanges(
  changes: ChangeDescription[],
  workspace: ChronusWorkspace,
  filters: { only?: string[]; exclude?: string[] } = {},
): {
  changeApplications: ReleasePlanChangeApplication[];
  actions: Map<string, InternalReleaseAction>;
} {
  const actions: Map<string, InternalReleaseAction> = new Map();
  const changeApplications: ReleasePlanChangeApplication[] = [];
  for (const change of changes) {
    const type = change.changeKind.versionType;
    // Filter out ignored packages because they should not trigger a release
    // If their dependencies need updates, they will be added to releases by `determineDependents()` with release type `none`
    const packages = change.packages
      .map((name) => workspace.getPackage(name))
      .filter((pkg) => isPackageIncluded(pkg, filters))
      .filter((pkg) => pkg.state === "versioned" || pkg.state === "standalone");

    changeApplications.push({
      usage: change.packages.length === packages.length ? "used" : packages.length === 0 ? "unused" : "partial",
      packages: packages.map((pkg) => pkg.name),
      change,
    });

    packages.forEach((pkg) => {
      const name = pkg.name;
      let release: InternalReleaseAction | undefined = actions.get(name);
      if (!pkg) {
        throw new Error(
          `"${change.id}" changeset mentions a release for a package "${name}" but such a package could not be found.`,
        );
      }
      if (!release) {
        release = {
          packageName: name,
          type,
          oldVersion: pkg.version,
          policy: { name: "<auto>", type: "independent", packages: [name] },
        };
      } else {
        if (
          type === "major" ||
          ((release.type === "patch" || release.type === "none") && (type === "minor" || type === "patch"))
        ) {
          release.type = type;
        }
      }

      actions.set(name, release);
    });
  }

  return { actions, changeApplications };
}

/**
 * Align the released members of each linked policy: they all get the highest change type among them, incremented from the highest current version among them.
 * @returns true if any action was updated.
 */
function applyLinks(actions: Map<string, InternalReleaseAction>, workspace: ChronusWorkspace): boolean {
  let updated = false;
  for (const policy of workspace.config.versionPolicies ?? []) {
    if (policy.type !== "linked") continue;
    const releasing = policy.packages
      .map((name) => actions.get(name))
      .filter((action): action is InternalReleaseAction => action !== undefined && action.type !== "none");
    if (releasing.length === 0) continue;

    const highestType = releasing.map((x) => x.type).reduce(getHighestVersionType);
    const highestVersion = releasing.map((x) => x.oldVersion).reduce((a, b) => (semverGt(b, a) ? b : a));
    for (const action of releasing) {
      const baseVersion = action.oldVersion === highestVersion ? undefined : highestVersion;
      if (action.type !== highestType || action.baseVersion !== baseVersion) {
        action.type = highestType;
        action.baseVersion = baseVersion;
        updated = true;
      }
    }
  }
  return updated;
}

const versionTypeOrder: VersionType[] = ["none", "patch", "minor", "major"];
function getHighestVersionType(a: VersionType, b: VersionType): VersionType {
  return versionTypeOrder.indexOf(b) > versionTypeOrder.indexOf(a) ? b : a;
}

function getNewVersion(release: InternalReleaseAction): string {
  if (release.type === "none") {
    return release.oldVersion;
  }

  return incrementVersion(release);
}
