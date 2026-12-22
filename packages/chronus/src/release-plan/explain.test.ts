import { describe, expect, it } from "vitest";

import type { ChangeDescription } from "../change/types.js";
import { addNameToChangeKinds, defaultChangeKinds } from "../config/resolve.js";
import type { ChronusResolvedConfig } from "../config/types.js";
import type { VersionType } from "../types.js";
import { createPackageFromPackageJson } from "../workspace-manager/node/utils.js";
import type { Package, PackageJson } from "../workspace-manager/types.js";
import { createChronusWorkspace } from "../workspace/load.js";
import { assembleReleasePlan, type AssembleReleasePlanOptions } from "./assemble-release-plan.js";
import { explainPrerelease, explainReleasePlan } from "./explain.js";

const changeKinds = addNameToChangeKinds(defaultChangeKinds);

function mkChange(id: string, pkg: string | string[], type: VersionType): ChangeDescription {
  return { id, content: `Change ${id}`, changeKind: changeKinds[type], packages: Array.isArray(pkg) ? pkg : [pkg] };
}

function mkPkg(name: string, manifest: PackageJson = {}): Package {
  return {
    relativePath: `packages/${name}`,
    ...createPackageFromPackageJson({ version: "1.0.0", ...manifest, name }, "npm"),
  };
}

const config: ChronusResolvedConfig = {
  workspaceRoot: "proj",
  baseBranch: "main",
  changeKinds,
  resolvedPackages: [{ path: "." }],
};
const workspace = createChronusWorkspace(
  [mkPkg("pkg-a"), mkPkg("pkg-b"), mkPkg("pkg-private", { private: true })],
  config,
);

function explain(changes: ChangeDescription[], options?: AssembleReleasePlanOptions) {
  return explainReleasePlan(assembleReleasePlan(changes, workspace, options), workspace, options);
}

describe("explainReleasePlan", () => {
  it("reports when no change descriptions exist", () => {
    expect(explain([])).toEqual([
      { level: "info", message: "No change descriptions found in .chronus/changes." },
      { level: "info", message: "No packages to bump." },
    ]);
  });

  it("reports that filters exclude every change", () => {
    expect(explain([mkChange("change-a", "pkg-a", "minor")], { only: ["pkg-b"] })).toEqual([
      { level: "info", message: "Filtering packages with --only pkg-b." },
      { level: "info", message: "Found 1 change description in .chronus/changes." },
      {
        level: "info",
        message:
          "1 change description not applied to packages excluded by the filters and kept for a later release: change-a (pkg-a).",
      },
      { level: "info", message: "No changes to release for the packages selected by the filters (--only pkg-b)." },
    ]);
  });

  it("warns when a filter does not match any package or policy", () => {
    expect(explain([mkChange("change-a", "pkg-a", "minor")], { exclude: ["pkg-typo"] })).toContainEqual({
      level: "warning",
      message: '--exclude "pkg-typo" does not match any package or version policy.',
    });
  });

  it("warns when a change targets a package that is not versioned", () => {
    expect(explain([mkChange("change-a", ["pkg-a", "pkg-private"], "minor")])).toEqual([
      { level: "info", message: "Found 1 change description in .chronus/changes." },
      {
        level: "warning",
        message: 'Change "change-a" targets packages that are not versioned: pkg-private (private).',
      },
    ]);
  });
});

describe("explainPrerelease", () => {
  const changes = [mkChange("change-a", "pkg-a", "minor")];

  it("reports when the selected packages have no change descriptions", () => {
    expect(explainPrerelease(changes, workspace, { only: ["pkg-b"] }, ["pkg-b"])).toEqual([
      { level: "info", message: "Filtering packages with --only pkg-b." },
      { level: "info", message: "Found 1 change description in .chronus/changes." },
      {
        level: "info",
        message:
          "No change descriptions for the packages selected by the filters (--only pkg-b); they still get a prerelease version.",
      },
    ]);
  });

  it("lists packages without change descriptions", () => {
    expect(explainPrerelease(changes, workspace, {}, ["pkg-a", "pkg-b"])).toEqual([
      { level: "info", message: "Found 1 change description in .chronus/changes." },
      { level: "info", message: "No change descriptions for pkg-b; it still gets a prerelease version." },
    ]);
  });

  it("reports when no packages match the filters", () => {
    expect(explainPrerelease(changes, workspace, { only: ["pkg-typo"] }, [])).toEqual([
      { level: "info", message: "Filtering packages with --only pkg-typo." },
      { level: "warning", message: '--only "pkg-typo" does not match any package or version policy.' },
      { level: "info", message: "Found 1 change description in .chronus/changes." },
      { level: "info", message: "No packages selected by the filters (--only pkg-typo)." },
    ]);
  });
});
