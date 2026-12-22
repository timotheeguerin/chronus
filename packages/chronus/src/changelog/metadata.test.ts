import { afterEach, describe, expect, it, vi } from "vitest";

import { applyReleasePlan } from "../apply-release-plan/apply-release-plan.js";
import { readChangeDescriptions } from "../change/read.js";
import { changelog } from "../cli/commands/changelog.js";
import type { ChronusUserConfig } from "../config/types.js";
import { assembleReleasePlan } from "../release-plan/assemble-release-plan.js";
import { mkChangeFile, mkChronusConfigFile, mkPnpmWorkspaceFile } from "../testing/test-chronus-workspace.js";
import { createTestHost } from "../testing/test-host.js";
import type { PackageJson } from "../workspace-manager/types.js";
import { loadChronusWorkspace } from "../workspace/load.js";
import { collectPackageMetadataChanges } from "./metadata.js";

afterEach(() => vi.unstubAllGlobals());

function setup(manifest: Partial<PackageJson> = {}, config: Partial<ChronusUserConfig> = {}) {
  const test = createTestHost({
    "proj/pnpm-workspace.yaml": mkPnpmWorkspaceFile(),
    "proj/.chronus/config.yaml": mkChronusConfigFile({ changelogMetadata: true, ...config }),
    "proj/packages/pkg-a/package.json": JSON.stringify({ name: "pkg-a", version: "1.0.0", ...manifest }),
    "proj/.chronus/changes/fix.md": mkChangeFile("pkg-a", "patch", "Fix a bug"),
  });
  return {
    ...test,
    async plan() {
      const workspace = await loadChronusWorkspace(test.host, "proj");
      const changes = await readChangeDescriptions(test.host, workspace);
      return { workspace, plan: assembleReleasePlan(changes, workspace) };
    },
  };
}

function mockRegistry(manifest: Partial<PackageJson> = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
    Response.json({
      "dist-tags": { latest: "1.0.0", next: "1.0.0" },
      "versions": { "1.0.0": { name: "pkg-a", version: "1.0.0", ...manifest } },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("automatic changelog metadata", () => {
  it("renders consumer-facing additions, removals and updates identically in preview and versioning", async () => {
    const test = setup({
      dependencies: { dotenv: "^16.0.0", undici: "^7.0.0" },
      peerDependencies: { "@example/peer": "^2.0.0 || ^3.0.0" },
      engines: { node: ">=24" },
      os: ["linux"],
      cpu: ["arm64"],
      devDependencies: { tool: "^2.0.0" },
    });
    mockRegistry({
      dependencies: { "node-fetch": "^3.0.0", "undici": "^6.0.0" },
      peerDependencies: { "@example/peer": "^2.0.0" },
      optionalDependencies: { fsevents: "^2.0.0" },
      engines: { node: ">=22", npm: ">=10" },
      cpu: ["x64", "arm64"],
      devDependencies: { tool: "^1.0.0" },
    });
    const output: string[] = [];
    await changelog(test.host, {
      dir: "proj",
      package: "pkg-a",
      reporter: { log: (text) => output.push(text), task: async () => {} },
    });
    const { workspace, plan } = await test.plan();
    expect(plan.actions).toMatchObject([{ newVersion: "1.0.1", changes: [{ content: "Fix a bug" }] }]);
    await applyReleasePlan(test.host, workspace, plan, false);

    expect(output[0]).toContain("Fix a bug");
    expect(output[0]).toContain(
      [
        "### Compatibility",
        "",
        "- Node.js: `>=22` → `>=24`",
        "- `npm`: `>=10` → no requirement",
        "- Operating systems: unrestricted → `linux`",
        "- CPU architectures: `arm64`, `x64` → `arm64`",
        "",
        "### Dependency changes",
        "",
        "- `dotenv`: added at `^16.0.0`",
        "- `node-fetch`: removed (was `^3.0.0`)",
        "- `undici`: `^6.0.0` → `^7.0.0`",
        "- `@example/peer` (peer): `^2.0.0` → `^2.0.0 || ^3.0.0`",
        "- `fsevents` (optional): removed (was `^2.0.0`)",
      ].join("\n"),
    );
    expect(output[0]).not.toContain("devDependencies");
    expect(test.fs["proj/packages/pkg-a/CHANGELOG.md"]).toContain(output[0]);
    expect(test.fs["proj/.chronus/changes/fix.md"]).toBeUndefined();
  });

  it("compares publishable workspace and catalog ranges, including planned internal version bumps", async () => {
    const test = setup({
      dependencies: { "pkg-b": "workspace:^", "catalog-dep": "catalog:", "named-dep": "catalog:tools" },
      os: ["linux", "darwin"],
      cpu: ["x64", "arm64"],
    });
    test.addFile(
      "proj/pnpm-workspace.yaml",
      `${mkPnpmWorkspaceFile()}\ncatalog:\n  catalog-dep: ^2.0.0\ncatalogs:\n  tools:\n    named-dep: ^4.0.0\n`,
    );
    test.addFile("proj/packages/pkg-b/package.json", JSON.stringify({ name: "pkg-b", version: "1.0.0" }));
    test.addFile("proj/.chronus/changes/dep.md", mkChangeFile("pkg-b", "patch"));
    mockRegistry({
      dependencies: { "pkg-b": "^1.0.0", "catalog-dep": "^2.0.0", "named-dep": "^3.0.0" },
      os: ["darwin", "linux"],
      cpu: ["arm64", "x64"],
    });
    const { workspace, plan } = await test.plan();
    const metadata = await collectPackageMetadataChanges(
      test.host,
      workspace,
      plan.actions.filter((action) => action.packageName === "pkg-a"),
      plan.actions,
    );
    expect(metadata["pkg-a"]).toEqual({
      compatibility: [],
      dependencies: ["`named-dep`: `^3.0.0` → `^4.0.0`", "`pkg-b`: `^1.0.0` → `^1.0.1`"],
    });
  });

  it("includes metadata-only lockstep members in aggregated changelogs", async () => {
    const test = setup(
      {},
      {
        versionPolicies: [{ name: "stable", type: "lockstep", step: "patch", packages: ["pkg-a", "pkg-b"] }],
      },
    );
    test.addFile(
      "proj/packages/pkg-b/package.json",
      JSON.stringify({
        name: "pkg-b",
        version: "1.0.0",
        engines: { node: ">=24" },
        dependencies: { "pkg-c": "^2.0.0" },
      }),
    );
    mockRegistry({ engines: { node: ">=22" } });
    const output: string[] = [];
    await changelog(test.host, {
      dir: "proj",
      policy: "stable",
      reporter: { log: (text) => output.push(text), task: async () => {} },
    });
    expect(output[0]).toContain(
      [
        "## Compatibility",
        "",
        "### pkg-a",
        "",
        "- Node.js: `>=22` → no requirement",
        "",
        "### pkg-b",
        "",
        "- Node.js: `>=22` → `>=24`",
        "",
        "## Dependency changes",
        "",
        "### pkg-b",
        "",
        "- `pkg-c`: added at `^2.0.0`",
        "",
      ].join("\n"),
    );
    expect(output[0]).not.toContain("No changes, version bump only.");
  });

  it("uses the configured registry and dist-tag, overriding publishConfig.registry", async () => {
    const test = setup(
      { engines: { node: ">=24" }, publishConfig: { registry: "https://publish.example.com" } },
      { changelogMetadata: { registry: "https://registry.example.com", tag: "next" } },
    );
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        "dist-tags": { latest: "1.0.0", next: "2.0.0-beta.1" },
        "versions": {
          "1.0.0": { name: "pkg-a", version: "1.0.0", engines: { node: ">=22" } },
          "2.0.0-beta.1": { name: "pkg-a", version: "2.0.0-beta.1", engines: { node: ">=24" } },
        },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const { workspace, plan } = await test.plan();
    expect(await collectPackageMetadataChanges(test.host, workspace, plan.actions)).toEqual({
      "pkg-a": { compatibility: [], dependencies: [] },
    });
    expect(fetch).toHaveBeenCalledWith("https://registry.example.com/pkg-a");
  });

  it("does not fetch when disabled or create releases for metadata changes alone", async () => {
    const test = setup({ engines: { node: ">=24" } }, { changelogMetadata: false });
    const fetch = mockRegistry();
    let { workspace, plan } = await test.plan();
    expect(await collectPackageMetadataChanges(test.host, workspace, plan.actions)).toEqual({});
    test.addFile("proj/.chronus/config.yaml", mkChronusConfigFile({ changelogMetadata: true }));
    await test.host.rm("proj/.chronus/changes/fix.md");
    ({ workspace, plan } = await test.plan());
    expect(plan.actions).toEqual([]);
    expect(await collectPackageMetadataChanges(test.host, workspace, plan.actions)).toEqual({});
    expect(fetch).not.toHaveBeenCalled();
  });

  it("skips private packages versioned through a policy without querying the registry", async () => {
    const test = setup(
      { private: true, engines: { node: ">=24" } },
      { versionPolicies: [{ name: "stable", type: "lockstep", step: "patch", packages: ["pkg-a"] }] },
    );
    const fetch = mockRegistry({ engines: { node: ">=22" } });
    const { workspace, plan } = await test.plan();
    expect(plan.actions).toMatchObject([{ packageName: "pkg-a" }]);
    expect(await collectPackageMetadataChanges(test.host, workspace, plan.actions)).toEqual({});
    expect(fetch).not.toHaveBeenCalled();
  });

  it("omits metadata for a package that has never been published", async () => {
    const test = setup({ engines: { node: ">=24" }, publishConfig: { registry: "https://registry.example.com" } });
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    const { workspace, plan } = await test.plan();
    expect(await collectPackageMetadataChanges(test.host, workspace, plan.actions)).toEqual({});
    expect(fetch).toHaveBeenCalledWith("https://registry.example.com/pkg-a");
  });

  it.each([
    ["network", "Network unavailable"],
    ["unauthorized", "401"],
    ["missing tag", "No matching version found"],
  ])("fails before writing files on %s errors", async (failure, message) => {
    const test = setup();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => {
      if (failure === "network") throw new Error("Network unavailable");
      if (failure === "unauthorized") return new Response(null, { status: 401 });
      return Response.json({ versions: {} });
    });
    vi.stubGlobal("fetch", fetch);
    const { workspace, plan } = await test.plan();
    const before = { ...test.fs };
    await expect(applyReleasePlan(test.host, workspace, plan, false)).rejects.toThrow(message);
    expect(test.fs).toEqual(before);
  });
});
