import { describe, expect, it } from "vitest";

import { ChronusDiagnosticError } from "../utils/errors.js";
import { parseConfig } from "./parse.js";

describe("changelog metadata", () => {
  it("is opt-in and accepts a registry and dist-tag", () => {
    expect(parseConfig("baseBranch: main").changelogMetadata).toBeUndefined();
    expect(parseConfig("baseBranch: main\nchangelogMetadata: true").changelogMetadata).toBe(true);
    expect(
      parseConfig("baseBranch: main\nchangelogMetadata:\n  registry: https://registry.example.com\n  tag: next")
        .changelogMetadata,
    ).toEqual({ registry: "https://registry.example.com", tag: "next" });
  });

  it.each(["registry: not-a-url", 'tag: ""', "unknown: true"])("rejects invalid metadata options: %s", (option) => {
    expect(() => parseConfig(`baseBranch: main\nchangelogMetadata:\n  ${option}`)).toThrow(ChronusDiagnosticError);
  });
});

describe("verification exemptions", () => {
  it("accepts a configured status reporter with optional options", () => {
    expect(parseConfig("baseBranch: main\nverify:\n  reporter: '@chronus/github'").verify).toEqual({
      reporter: "@chronus/github",
    });
    expect(
      parseConfig(`
baseBranch: main
verify:
  reporter: ["@chronus/github", { key: value }]
`).verify?.reporter,
    ).toEqual(["@chronus/github", { key: "value" }]);
  });

  it("accepts explicit branch and title exclusions without adding defaults", () => {
    expect(parseConfig("baseBranch: main").verify).toBeUndefined();
    expect(
      parseConfig(`
baseBranch: main
verify:
  changesetRequirement:
    excludeBranches: ["publish/**"]
    excludeTitleContains: ["[skip chg]"]
`).verify,
    ).toEqual({
      changesetRequirement: {
        excludeBranches: ["publish/**"],
        excludeTitleContains: ["[skip chg]"],
      },
    });
  });

  it.each(['excludeTitleContains: [""]', 'excludeBranches: "publish/**"', "excludeEverything: true"])(
    "rejects invalid exemption settings: %s",
    (setting) => {
      expect(() => parseConfig(`baseBranch: main\nverify:\n  changesetRequirement:\n    ${setting}\n`)).toThrow(
        ChronusDiagnosticError,
      );
    },
  );
});

function expectConfigError(content: string): ChronusDiagnosticError {
  try {
    parseConfig(content);
  } catch (e) {
    return e as ChronusDiagnosticError;
  }
  throw new Error("Expected parseConfig to throw a ChronusDiagnosticError");
}

describe("packages field", () => {
  it("accepts packages as array of strings", () => {
    const config = parseConfig(`
baseBranch: main
packages:
  - "packages/*"
  - "libs/*"
`);
    expect(config.packages).toEqual(["packages/*", "libs/*"]);
  });

  it("accepts packages as array of objects with path and kind", () => {
    const config = parseConfig(`
baseBranch: main
packages:
  - path: "pnpm-workspace.yaml"
    type: "pnpm"
  - path: "other/*"
`);
    expect(config.packages).toEqual([{ path: "pnpm-workspace.yaml", type: "pnpm" }, { path: "other/*" }]);
  });

  it("accepts mixed packages array", () => {
    const config = parseConfig(`
baseBranch: main
packages:
  - path: "pnpm-workspace.yaml"
    type: "pnpm"
  - "additional/*"
`);
    expect(config.packages).toEqual([{ path: "pnpm-workspace.yaml", type: "pnpm" }, "additional/*"]);
  });

  it("accepts packages with standalone flag", () => {
    const config = parseConfig(`
baseBranch: main
packages:
  - path: "other/*"
    type: "npm"
    standalone: true
`);
    expect(config.packages).toEqual([{ path: "other/*", type: "npm", standalone: true }]);
  });
});

describe("linked version policies", () => {
  it("rejects packages that belong to multiple linked policies", () => {
    const error = expectConfigError(`
baseBranch: main
versionPolicies:
  - name: first
    type: linked
    packages: [a, b]
  - name: second
    type: linked
    packages: [b, c]
`);

    expect(error.diagnostics).toHaveLength(1);
    expect(error.diagnostics[0].message).toContain(
      "Package 'b' cannot belong to multiple version policies when one is linked ('first' and 'second')",
    );
  });

  it("rejects packages shared by linked and lockstep policies", () => {
    const error = expectConfigError(`
baseBranch: main
versionPolicies:
  - name: fixed
    type: lockstep
    step: minor
    packages: [a, b]
  - name: shared
    type: linked
    packages: [b, c]
`);

    expect(error.diagnostics).toHaveLength(1);
    expect(error.diagnostics[0].message).toContain(
      "Package 'b' cannot belong to multiple version policies when one is linked ('fixed' and 'shared')",
    );
  });
});

describe("packages with deprecated options", () => {
  it("emits error when both packages and workspaceType are provided", () => {
    const error = expectConfigError(`
baseBranch: main
packages:
  - "packages/*"
workspaceType: pnpm
`);
    expect(error).toBeInstanceOf(ChronusDiagnosticError);
    expect(error.diagnostics).toHaveLength(1);
    expect(error.diagnostics[0].message).toContain("Cannot use 'workspaceType' when 'packages' is defined");
    expect(error.diagnostics[0].message).toContain("Migrate by removing 'workspaceType'");
  });

  it("emits error when both packages and additionalPackages are provided", () => {
    const error = expectConfigError(`
baseBranch: main
packages:
  - "packages/*"
additionalPackages:
  - "extra/*"
`);
    expect(error).toBeInstanceOf(ChronusDiagnosticError);
    expect(error.diagnostics).toHaveLength(1);
    expect(error.diagnostics[0].message).toContain("Cannot use 'additionalPackages' when 'packages' is defined");
    expect(error.diagnostics[0].message).toContain("Migrate by moving all entries from 'additionalPackages'");
  });

  it("emits multiple errors when packages is used with both workspaceType and additionalPackages", () => {
    const error = expectConfigError(`
baseBranch: main
packages:
  - "packages/*"
workspaceType: pnpm
additionalPackages:
  - "extra/*"
`);
    expect(error.diagnostics).toHaveLength(2);
    const messages = error.diagnostics.map((d) => d.message);
    expect(messages.some((m) => m.includes("Cannot use 'workspaceType'"))).toBe(true);
    expect(messages.some((m) => m.includes("Cannot use 'additionalPackages'"))).toBe(true);
  });

  it("allows workspaceType without packages", () => {
    const config = parseConfig(`
baseBranch: main
workspaceType: pnpm
`);
    expect(config.workspaceType).toBe("pnpm");
  });

  it("allows additionalPackages without packages", () => {
    const config = parseConfig(`
baseBranch: main
additionalPackages:
  - "extra/*"
`);
    expect(config.additionalPackages).toEqual(["extra/*"]);
  });
});
