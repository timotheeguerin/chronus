import { describe, expect, it } from "vitest";

import type { ChangeDescription } from "../change/types.js";
import { addNameToChangeKinds, defaultChangeKinds } from "../config/resolve.js";
import type { ChronusResolvedConfig } from "../config/types.js";
import type { VersionType } from "../types.js";
import { createPackageFromPackageJson } from "../workspace-manager/node/utils.js";
import type { Package, PackageJson } from "../workspace-manager/types.js";
import { createChronusWorkspace } from "../workspace/load.js";
import { assembleReleasePlan } from "./assemble-release-plan.js";

describe("Assemble Release Plan", () => {
  let idCounter = 0;
  const changeKinds = addNameToChangeKinds(defaultChangeKinds);
  function mkChange(pkg: string | string[], type: VersionType): ChangeDescription {
    const id = String(idCounter++);
    return {
      id,
      content: `Changeset ${id}`,
      changeKind: changeKinds[type],
      packages: Array.isArray(pkg) ? pkg : [pkg],
    };
  }

  function mkPkg(name: string, manifest: PackageJson): Package {
    const version = manifest.version ?? "1.0.0";
    return {
      relativePath: `packages/${name}`,
      ...createPackageFromPackageJson({ ...manifest, name, version }, "npm"),
    };
  }
  const workspace: Package[] = [
    mkPkg("pkg-a", {}),
    mkPkg("pkg-b", {}),
    mkPkg("pkg-c", {}),
    mkPkg("pkg-private-d", { private: true }),
    mkPkg("pkg-private-e", { private: true }),
  ];

  const baseConfig: ChronusResolvedConfig = {
    workspaceRoot: "proj",
    baseBranch: "main",
    changeKinds,
    resolvedPackages: [{ path: "." }],
  };

  describe("bumps package independently", () => {
    it("only packages with changeset", () => {
      const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig));
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });
    describe("picks the heighest version type", () => {
      it("major", () => {
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", "patch"), mkChange("pkg-a", "minor"), mkChange("pkg-a", "major")],
          createChronusWorkspace(workspace, baseConfig),
        );
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0",
          newVersion: "2.0.0",
        });
      });
      it("minor", () => {
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", "patch"), mkChange("pkg-a", "minor")],
          createChronusWorkspace(workspace, baseConfig),
        );
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0",
          newVersion: "1.1.0",
        });
      });
    });

    it("each package with changeset gets bumped accordingly", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-b", "patch")],
        createChronusWorkspace(workspace, baseConfig),
      );
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
      expect(plan.actions[1]).toMatchObject({
        packageName: "pkg-b",
        oldVersion: "1.0.0",
        newVersion: "1.0.1",
      });
    });

    describe("bumps dependencies", () => {
      it("if package depends on a package getting bumped and the version is incompatible it will also get bumped", () => {
        const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", { dependencies: { "pkg-a": "1.0.0" } })];
        const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(2);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0",
          newVersion: "1.1.0",
        });
        expect(plan.actions[1]).toMatchObject({
          packageName: "pkg-b",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });

      it("dependency with workspace: requirement are only bumped if the new version will be incompatible with last release", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", {}),
          mkPkg("pkg-b", { dependencies: { "pkg-a": "workspace:~" } }),
          mkPkg("pkg-c", { dependencies: { "pkg-a": "workspace:^" } }),
        ];
        const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(2);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0",
          newVersion: "1.1.0",
        });
        expect(plan.actions[1]).toMatchObject({
          packageName: "pkg-b",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });

      it("workspace:^ dependency on a 0.x package is bumped when the dependency gets a minor bump (0.x minor is breaking)", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", { version: "0.2.0" }),
          mkPkg("pkg-b", { dependencies: { "pkg-a": "workspace:^" } }),
        ];
        const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(2);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "0.2.0",
          newVersion: "0.3.0",
        });
        expect(plan.actions[1]).toMatchObject({
          packageName: "pkg-b",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });

      it("workspace:^ dependency on a 0.x package is NOT bumped for a patch bump (still within range)", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", { version: "0.2.0" }),
          mkPkg("pkg-b", { dependencies: { "pkg-a": "workspace:^" } }),
        ];
        const plan = assembleReleasePlan([mkChange("pkg-a", "patch")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "0.2.0",
          newVersion: "0.2.1",
        });
      });

      it("peerDependency with an incompatible range gets bumped", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", {}),
          mkPkg("pkg-b", { peerDependencies: { "pkg-a": "workspace:^" } }),
        ];
        const plan = assembleReleasePlan([mkChange("pkg-a", "major")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(2);
        expect(plan.actions[1]).toMatchObject({
          packageName: "pkg-b",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });

      it("peerDependency also listed as a devDependency is still treated as a prod dependency", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", {}),
          mkPkg("pkg-b", {
            peerDependencies: { "pkg-a": "workspace:^" },
            devDependencies: { "pkg-a": "workspace:^" },
          }),
        ];
        const plan = assembleReleasePlan([mkChange("pkg-a", "major")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(2);
        expect(plan.actions[1]).toMatchObject({
          packageName: "pkg-b",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });

      it("devDependency only is not bumped", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", {}),
          mkPkg("pkg-b", { devDependencies: { "pkg-a": "workspace:^" } }),
        ];
        const plan = assembleReleasePlan([mkChange("pkg-a", "major")], createChronusWorkspace(workspace, baseConfig));
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({ packageName: "pkg-a" });
      });
    });

    describe("prerelease version (x.y.z-foo.n) only increase the n regardless of the change type", () => {
      const prereleaseWorkspace: Package[] = [mkPkg("pkg-a", { version: "1.0.0-alpha.1" })];
      it.each(["patch", "minor", "major"] as const)("%s", (type) => {
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", type)],
          createChronusWorkspace(prereleaseWorkspace, baseConfig),
        );
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0-alpha.1",
          newVersion: "1.0.0-alpha.2",
        });
      });
    });

    it("doesn't include action if package only has none changes", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {})];
      const plan = assembleReleasePlan([mkChange(["pkg-a"], "none")], createChronusWorkspace(workspace, baseConfig), {
        only: ["pkg-a"],
      });
      expect(plan.actions).toHaveLength(0);
    });
  });

  describe("lockStepVersioning", () => {
    const lockStepConfig: ChronusResolvedConfig = {
      ...baseConfig,
      versionPolicies: [{ name: "lockStep", type: "lockstep", step: "minor", packages: ["pkg-a", "pkg-b"] }],
    };

    it("bumps all packages in the lockstep if one changed", () => {
      const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, lockStepConfig));
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
      expect(plan.actions[1]).toMatchObject({
        packageName: "pkg-b",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("bumps all packages in the lockstep of the step regardless of what changesets says (higher)", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-a", "major")],
        createChronusWorkspace(workspace, lockStepConfig),
      );
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
      expect(plan.actions[1]).toMatchObject({
        packageName: "pkg-b",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("bumps all packages in the lockstep of the step regardless of what changesets says (lower)", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "patch"), mkChange("pkg-a", "patch")],
        createChronusWorkspace(workspace, lockStepConfig),
      );
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
      expect(plan.actions[1]).toMatchObject({
        packageName: "pkg-b",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("ignore policy when options.ignorePolicies: true", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "patch"), mkChange("pkg-c", "patch")],
        createChronusWorkspace(workspace, lockStepConfig),
        { ignorePolicies: true },
      );
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.0.1",
      });
      expect(plan.actions[1]).toMatchObject({
        packageName: "pkg-c",
        oldVersion: "1.0.0",
        newVersion: "1.0.1",
      });
    });
  });

  describe("linked versioning", () => {
    const linkedWorkspace: Package[] = [
      mkPkg("pkg-a", { version: "1.2.0" }),
      mkPkg("pkg-b", { version: "1.0.0" }),
      mkPkg("pkg-c", { version: "1.5.0" }),
      mkPkg("pkg-d", { version: "1.0.0", dependencies: { "pkg-b": "workspace:~" } }),
    ];
    const linkedConfig: ChronusResolvedConfig = {
      ...baseConfig,
      versionPolicies: [{ name: "linked", type: "linked", packages: ["pkg-a", "pkg-b", "pkg-c"] }],
    };

    function getVersions(plan: ReturnType<typeof assembleReleasePlan>) {
      return Object.fromEntries(plan.actions.map((x) => [x.packageName, `${x.oldVersion} -> ${x.newVersion}`]));
    }

    it("bumps changed members to the same version using the highest change type and highest version among them", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-b", "patch")],
        createChronusWorkspace(linkedWorkspace, linkedConfig),
      );
      expect(getVersions(plan)).toEqual({
        "pkg-a": "1.2.0 -> 1.3.0",
        "pkg-b": "1.0.0 -> 1.3.0",
        "pkg-d": "1.0.0 -> 1.0.1",
      });
      expect(plan.actions.find((x) => x.packageName === "pkg-b")?.type).toBe("minor");
    });

    it("bumps a single changed member independently", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-b", "patch")],
        createChronusWorkspace(linkedWorkspace, linkedConfig),
      );
      expect(getVersions(plan)).toEqual({ "pkg-b": "1.0.0 -> 1.0.1" });
    });

    it("links members pulled into the release as dependents", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor")],
        createChronusWorkspace(
          [...linkedWorkspace.slice(0, 2), mkPkg("pkg-c", { version: "1.5.0", dependencies: { "pkg-a": "~1.2.0" } })],
          linkedConfig,
        ),
      );
      expect(getVersions(plan)).toEqual({
        "pkg-a": "1.2.0 -> 1.6.0",
        "pkg-c": "1.5.0 -> 1.6.0",
      });
    });

    it("resolves newly linked dependent members before checking other dependents", () => {
      const workspace: Package[] = [
        mkPkg("pkg-a", { version: "1.0.0" }),
        mkPkg("pkg-b", {
          version: "2.0.0",
          dependencies: { "pkg-a": "^1.0.0 || ^3.0.0" },
        }),
        mkPkg("pkg-c", { dependencies: { "pkg-a": "^1.0.0 || ^3.0.0" } }),
      ];
      const config: ChronusResolvedConfig = {
        ...baseConfig,
        versionPolicies: [{ name: "linked", type: "linked", packages: ["pkg-a", "pkg-b"] }],
      };

      const plan = assembleReleasePlan([mkChange("pkg-a", "major")], createChronusWorkspace(workspace, config));

      expect(getVersions(plan)).toEqual({
        "pkg-a": "1.0.0 -> 3.0.0",
        "pkg-b": "2.0.0 -> 3.0.0",
      });
    });

    it("ignore policy when options.ignorePolicies: true", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-b", "patch")],
        createChronusWorkspace(linkedWorkspace, linkedConfig),
        { ignorePolicies: true },
      );
      expect(getVersions(plan)).toEqual({ "pkg-a": "1.2.0 -> 1.3.0", "pkg-b": "1.0.0 -> 1.0.1" });
    });

    it("only links members included with --only", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-b", "patch")],
        createChronusWorkspace(linkedWorkspace, linkedConfig),
        { only: ["pkg-b"] },
      );
      expect(getVersions(plan)).toEqual({ "pkg-b": "1.0.0 -> 1.0.1" });
    });
  });

  describe("private packages that are part of a version policy", () => {
    const lockStepWithPrivateConfig: ChronusResolvedConfig = {
      ...baseConfig,
      versionPolicies: [{ name: "lockStep", type: "lockstep", step: "minor", packages: ["pkg-a", "pkg-private-d"] }],
    };

    it("bumps the private package as part of the lockstep", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor")],
        createChronusWorkspace(workspace, lockStepWithPrivateConfig),
      );
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ packageName: "pkg-a", oldVersion: "1.0.0", newVersion: "1.1.0" }),
          expect.objectContaining({ packageName: "pkg-private-d", oldVersion: "1.0.0", newVersion: "1.1.0" }),
        ]),
      );
    });

    it("bumps the private package from its changeset when using --ignore-policies (hotfix flow)", () => {
      const plan = assembleReleasePlan(
        [mkChange("pkg-private-d", "patch")],
        createChronusWorkspace(workspace, lockStepWithPrivateConfig),
        { ignorePolicies: true },
      );
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-private-d",
        oldVersion: "1.0.0",
        newVersion: "1.0.1",
      });
    });

    it("bumps the private package as a dependent when a dependency changes", () => {
      const workspace: Package[] = [
        mkPkg("pkg-a", {}),
        mkPkg("pkg-private-b", { private: true, dependencies: { "pkg-a": "1.0.0" } }),
      ];
      const config: ChronusResolvedConfig = {
        ...baseConfig,
        versionPolicies: [{ name: "grouped", type: "independent", packages: ["pkg-a", "pkg-private-b"] }],
      };
      const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, config));
      expect(plan.actions).toHaveLength(2);
      expect(plan.actions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ packageName: "pkg-a", oldVersion: "1.0.0", newVersion: "1.1.0" }),
          expect.objectContaining({ packageName: "pkg-private-b", oldVersion: "1.0.0", newVersion: "1.0.1" }),
        ]),
      );
    });
  });

  describe("ignoring packages", () => {
    it("package that have private: true will not get versioned even if a changelog exist", () => {
      const workspace: Package[] = [
        mkPkg("pkg-private-b", { private: true }),
        mkPkg("pkg-private-c", { private: true }),
      ];
      const plan = assembleReleasePlan(
        [mkChange("pkg-private-b", "minor")],
        createChronusWorkspace(workspace, baseConfig),
      );
      expect(plan.actions).toHaveLength(0);
    });

    it("package marked as ignore will also not get versioned even if a changelog exist", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {})];
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor")],
        createChronusWorkspace(workspace, { ...baseConfig, ignore: ["pkg-a"] }),
      );
      expect(plan.actions).toHaveLength(0);
    });

    it("package marked as private: true will not get versioned when a dependency need to change version", () => {
      const workspace: Package[] = [
        mkPkg("pkg-a", {}),
        mkPkg("pkg-private-b", { private: true, dependencies: { "pkg-a": "1.0.0" } }),
      ];
      const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig));
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });
  });

  describe("partial release plan using only option", () => {
    it("ignore other packages with changes", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", {})];
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-b", "minor")],
        createChronusWorkspace(workspace, baseConfig),
        { only: ["pkg-a"] },
      );
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("ignore packages that would need to be bumped as dependent", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", { dependencies: { "pkg-a": "1.0.0" } })];
      const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig), {
        only: ["pkg-a"],
      });
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("report changes as fully used if bumping all packages tagged in it", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", {}), mkPkg("pkg-c", {})];
      const plan = assembleReleasePlan(
        [mkChange(["pkg-a", "pkg-b"], "minor")],
        createChronusWorkspace(workspace, baseConfig),
        {
          only: ["pkg-a", "pkg-b"],
        },
      );
      expect(plan.changes).toHaveLength(1);
      expect(plan.changes[0]).toMatchObject({ usage: "used", packages: ["pkg-a", "pkg-b"] });
    });
    it("report changes as partially used if only bumping some packages tagged in it", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", {})];
      const plan = assembleReleasePlan(
        [mkChange(["pkg-a", "pkg-b"], "minor")],
        createChronusWorkspace(workspace, baseConfig),
        {
          only: ["pkg-a"],
        },
      );
      expect(plan.changes).toHaveLength(1);
      expect(plan.changes[0]).toMatchObject({ usage: "partial", packages: ["pkg-a"] });
    });

    describe("with lockstep policies", () => {
      const lockStepConfig: ChronusResolvedConfig = {
        ...baseConfig,
        versionPolicies: [{ name: "lockStep", type: "lockstep", step: "minor", packages: ["pkg-a", "pkg-b"] }],
      };

      it("includes only packages in a lockstep policy when using --only with policy name", () => {
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", "minor"), mkChange("pkg-c", "patch")],
          createChronusWorkspace(workspace, lockStepConfig),
          { only: ["lockStep"] },
        );
        expect(plan.actions).toHaveLength(2);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0",
          newVersion: "1.1.0",
        });
        expect(plan.actions[1]).toMatchObject({
          packageName: "pkg-b",
          oldVersion: "1.0.0",
          newVersion: "1.1.0",
        });
      });
    });
  });

  describe("partial release plan using exclude option", () => {
    it("ignore packages with changes", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", {})];
      const plan = assembleReleasePlan(
        [mkChange("pkg-a", "minor"), mkChange("pkg-b", "minor")],
        createChronusWorkspace(workspace, baseConfig),
        { exclude: ["pkg-b"] },
      );
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("ignore packages that would need to be bumped as dependent", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", { dependencies: { "pkg-a": "1.0.0" } })];
      const plan = assembleReleasePlan([mkChange("pkg-a", "minor")], createChronusWorkspace(workspace, baseConfig), {
        exclude: ["pkg-b"],
      });
      expect(plan.actions).toHaveLength(1);
      expect(plan.actions[0]).toMatchObject({
        packageName: "pkg-a",
        oldVersion: "1.0.0",
        newVersion: "1.1.0",
      });
    });

    it("report changes as partially used if only bumping some packages tagged in it", () => {
      const workspace: Package[] = [mkPkg("pkg-a", {}), mkPkg("pkg-b", {})];
      const plan = assembleReleasePlan(
        [mkChange(["pkg-a", "pkg-b"], "minor")],
        createChronusWorkspace(workspace, baseConfig),
        {
          exclude: ["pkg-b"],
        },
      );
      expect(plan.changes).toHaveLength(1);
      expect(plan.changes[0]).toMatchObject({ usage: "partial", packages: ["pkg-a"] });
    });

    describe("with lockstep policies", () => {
      const lockStepConfig: ChronusResolvedConfig = {
        ...baseConfig,
        versionPolicies: [{ name: "lockStep", type: "lockstep", step: "minor", packages: ["pkg-a", "pkg-b"] }],
      };

      it("excludes all packages in a lockstep policy when excluding by policy name", () => {
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", "minor"), mkChange("pkg-c", "patch")],
          createChronusWorkspace(workspace, lockStepConfig),
          { exclude: ["lockStep"] },
        );
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-c",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });

      it("excludes individual package within a lockstep policy by package name", () => {
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", "minor")],
          createChronusWorkspace(workspace, lockStepConfig),
          { exclude: ["pkg-b"] },
        );
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-a",
          oldVersion: "1.0.0",
          newVersion: "1.1.0",
        });
      });

      it("excludes packages in a policy from being added as dependents", () => {
        const workspace: Package[] = [
          mkPkg("pkg-a", {}),
          mkPkg("pkg-b", { dependencies: { "pkg-a": "1.0.0" } }),
          mkPkg("pkg-c", {}),
        ];
        const plan = assembleReleasePlan(
          [mkChange("pkg-a", "major"), mkChange("pkg-c", "patch")],
          createChronusWorkspace(workspace, lockStepConfig),
          { exclude: ["lockStep"] },
        );
        // pkg-b depends on pkg-a with incompatible range, but is excluded via policy
        // pkg-a is also excluded via policy, so only pkg-c should have an action
        expect(plan.actions).toHaveLength(1);
        expect(plan.actions[0]).toMatchObject({
          packageName: "pkg-c",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
        });
      });
    });
  });
});
