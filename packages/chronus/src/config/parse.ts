import z from "zod";

import type { TextFile } from "../file/types.js";
import { parseYaml, validateYamlFile } from "../yaml/index.js";
import type { ChronusUserConfig, VersionPolicyType } from "./types.js";

const versionPolicySchema = z.union([
  z
    .object({
      type: z.literal("lockstep"),
      name: z.string(),
      packages: z.array(z.string()),
      step: z.enum(["major", "minor", "patch"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("independent"),
      name: z.string(),
      packages: z.array(z.string()),
    })
    .strict(),
  z
    .object({
      type: z.literal("linked"),
      name: z.string(),
      packages: z.array(z.string()),
    })
    .strict(),
]);

const changeKindsSchema = z.object({
  versionType: z.enum(["none", "patch", "minor", "major"]),
  title: z.string().optional(),
  description: z.string().optional(),
});

const packageOrWorkspaceSchema = z.union([
  z.string(),
  z.object({
    path: z.string(),
    type: z.string().optional(),
    standalone: z.boolean().optional(),
  }),
]);

const releaseNotesSchema = z
  .object({
    prompt: z.string().optional(),
    output: z.string().optional(),
    enrichers: z.array(z.union([z.string(), z.tuple([z.string(), z.record(z.string(), z.unknown())])])).optional(),
    tool: z.enum(["copilot", "claude", "none"]).optional(),
  })
  .strict();

const verifySchema = z
  .object({
    reporter: z.union([z.string(), z.tuple([z.string(), z.record(z.string(), z.unknown())])]).optional(),
    changesetRequirement: z
      .object({
        excludeBranches: z.array(z.string().min(1)).optional(),
        excludeTitleContains: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const schema = z
  .object({
    baseBranch: z.string(),
    baseRemote: z.string().url().optional(),
    packages: z.array(packageOrWorkspaceSchema).optional(),
    workspaceType: z.string().optional(),
    additionalPackages: z.array(z.string()).optional(),
    versionPolicies: z.array(versionPolicySchema).optional(),
    ignore: z.array(z.string()).optional(),
    changeKinds: z.record(z.string(), changeKindsSchema).optional(),
    changelog: z.union([z.string(), z.tuple([z.string(), z.record(z.string(), z.unknown())])]).optional(),
    changelogMetadata: z
      .union([
        z.boolean(),
        z.object({ registry: z.string().url().optional(), tag: z.string().min(1).optional() }).strict(),
      ])
      .optional(),
    changedFiles: z.array(z.string()).optional(),
    verify: verifySchema.optional(),
    releaseNotes: releaseNotesSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.packages !== undefined) {
      if (data.workspaceType !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["workspaceType"],
          message: `Cannot use 'workspaceType' when 'packages' is defined. Migrate by removing 'workspaceType' and adding a workspace entry to 'packages' instead. For example: packages: [{path: "pnpm-workspace.yaml", type: "pnpm"}, ...additionalPackages]`,
        });
      }
      if (data.additionalPackages !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["additionalPackages"],
          message: `Cannot use 'additionalPackages' when 'packages' is defined. Migrate by moving all entries from 'additionalPackages' directly into the 'packages' array. For example: packages: [{path: "pnpm-workspace.yaml", type: "pnpm"}, ...additionalPackages]`,
        });
      }
    }

    const packagePolicies = new Map<
      string,
      { policyIndex: number; policyName: string; policyType: VersionPolicyType }
    >();
    for (const [policyIndex, policy] of (data.versionPolicies ?? []).entries()) {
      for (const [packageIndex, packageName] of policy.packages.entries()) {
        const existing = packagePolicies.get(packageName);
        if (
          existing &&
          existing.policyIndex !== policyIndex &&
          (existing.policyType === "linked" || policy.type === "linked")
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["versionPolicies", policyIndex, "packages", packageIndex],
            message: `Package '${packageName}' cannot belong to multiple version policies when one is linked ('${existing.policyName}' and '${policy.name}')`,
          });
        } else if (!existing) {
          packagePolicies.set(packageName, {
            policyIndex,
            policyName: policy.name,
            policyType: policy.type,
          });
        }
      }
    }
  });

export function parseConfig(content: string | TextFile): ChronusUserConfig {
  const parsed = parseYaml(content);
  return { ...validateYamlFile(parsed, schema), source: parsed };
}
