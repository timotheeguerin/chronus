import { parse } from "yaml";
import z from "zod";

import { getManifestPatchRequest } from "../apply-release-plan/get-manifest-patch-request.js";
import type { ReleaseAction } from "../release-plan/types.js";
import { ChronusError } from "../utils/errors.js";
import type { ChronusHost } from "../utils/host.js";
import { isPathAccessible, lookup, resolvePath } from "../utils/index.js";
import { fetchPackageManifest, RegistryError } from "../utils/npm-registry.js";
import { getNewPackageJson } from "../workspace-manager/node/node.js";
import type { PackageJson } from "../workspace-manager/types.js";
import type { ChronusWorkspace } from "../workspace/types.js";
import type { PackageMetadataChanges } from "./types.js";

const dependencyFields = [
  ["dependencies", ""],
  ["peerDependencies", " (peer)"],
  ["optionalDependencies", " (optional)"],
] as const;
const platformFields = [
  ["os", "Operating systems"],
  ["cpu", "CPU architectures"],
] as const;
const stringRecord = z.record(z.string(), z.string());
const catalogSchema = z.object({
  catalog: stringRecord.optional(),
  catalogs: z.record(z.string(), stringRecord).optional(),
});

/** Load all registry data before versioning writes any files. */
export async function collectPackageMetadataChanges(
  host: ChronusHost,
  workspace: ChronusWorkspace,
  actions: readonly ReleaseAction[],
  allActions: readonly ReleaseAction[] = actions,
): Promise<Record<string, PackageMetadataChanges>> {
  const config = workspace.config.changelogMetadata;
  if (!config) return {};
  const options = typeof config === "object" ? config : {};
  const actionByPackage = new Map(allActions.map((action) => [action.packageName, action]));
  const result: Record<string, PackageMetadataChanges> = {};

  for (const action of actions) {
    const pkg = workspace.getPackage(action.packageName);
    // Private packages can still be versioned through a policy, but are never published.
    if (pkg.private || pkg.state === "ignored") continue;
    if (!["npm", "pnpm", "rush", "node:npm", "node:pnpm", "node:rush"].includes(pkg.ecosystem)) continue;

    const file = await host.readFile(resolvePath(workspace.path, pkg.relativePath, "package.json"));
    const manifest: PackageJson = JSON.parse(file.content);
    let published;
    try {
      published = await fetchPackageManifest(`${pkg.name}@${options.tag ?? "latest"}`, {
        registry: options.registry ?? manifest.publishConfig?.registry,
      });
    } catch (error) {
      // A package with no published versions has no previous consumer contract to compare.
      if (error instanceof RegistryError && error.code === "E404") continue;
      throw error;
    }

    const current = getNewPackageJson({ ...pkg, manifest }, getManifestPatchRequest(workspace, pkg, actionByPackage));
    const normalized = { ...current };
    let catalogs: z.infer<typeof catalogSchema> | undefined;
    for (const [field] of dependencyFields) {
      if (!current[field]) continue;
      const entries: [string, string][] = [];
      for (const [name, requirement] of Object.entries(current[field])) {
        let version = requirement;
        if (version.startsWith("catalog:")) {
          if (!catalogs) {
            const root = await lookup(resolvePath(workspace.path, pkg.relativePath), (dir) =>
              isPathAccessible(host, resolvePath(dir, "pnpm-workspace.yaml")),
            );
            if (!root) throw new ChronusError(`Cannot resolve ${name}@${version}: no pnpm-workspace.yaml found.`);
            catalogs = catalogSchema.parse(
              parse((await host.readFile(resolvePath(root, "pnpm-workspace.yaml"))).content),
            );
          }
          const catalogName = version.slice("catalog:".length);
          const catalog =
            catalogName && catalogName !== "default" ? catalogs.catalogs?.[catalogName] : catalogs.catalog;
          const resolved = catalog?.[name];
          if (!resolved) throw new ChronusError(`Cannot resolve ${name}@${version} in the catalog for ${pkg.name}.`);
          version = resolved;
        }
        if (version.startsWith("workspace:")) {
          const range = version.slice("workspace:".length);
          const dependency = workspace.allPackages.find((dependency) => dependency.name === name);
          if (!dependency) throw new ChronusError(`Cannot resolve workspace dependency ${name} in ${pkg.name}.`);
          const dependencyVersion = actionByPackage.get(name)?.newVersion ?? dependency.version;
          if (range === "*" || range === "^" || range === "~") {
            version = `${range === "*" ? "" : range}${dependencyVersion}`;
          } else if (range.startsWith(".") || range.includes("@")) {
            throw new ChronusError(`Cannot resolve workspace dependency ${name}@${range} in ${pkg.name}.`);
          } else {
            version = range;
          }
        }
        entries.push([name, version]);
      }
      normalized[field] = Object.fromEntries(entries);
    }
    result[pkg.name] = diffMetadata(published, normalized);
  }
  return result;
}

function diffMetadata(previous: Record<string, unknown>, current: PackageJson): PackageMetadataChanges {
  const compatibility: string[] = [];
  for (const { name, from, to } of diffRecord(previous.engines, current.engines)) {
    const label = name === "node" ? "Node.js" : codeSpan(name);
    compatibility.push(`${label}: ${formatRequirement(from)} → ${formatRequirement(to)}`);
  }
  for (const [field, label] of platformFields) {
    const before = [...new Set(z.array(z.string()).parse(previous[field] ?? []))].sort();
    const after = [...new Set(current[field] ?? [])].sort();
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      compatibility.push(`${label}: ${formatPlatforms(before)} → ${formatPlatforms(after)}`);
    }
  }

  const dependencies: string[] = [];
  for (const [field, qualifier] of dependencyFields) {
    for (const { name, from, to } of diffRecord(previous[field], current[field])) {
      const change =
        from === undefined
          ? `added at ${codeSpan(to)}`
          : to === undefined
            ? `removed (was ${codeSpan(from)})`
            : `${codeSpan(from)} → ${codeSpan(to)}`;
      dependencies.push(`${codeSpan(name)}${qualifier}: ${change}`);
    }
  }
  return { compatibility, dependencies };
}

type RecordChange = { name: string } & ({ from: undefined; to: string } | { from: string; to: string | undefined });

function* diffRecord(previous: unknown, current: Record<string, string> = {}): Generator<RecordChange> {
  const before = new Map(Object.entries(stringRecord.parse(previous ?? {})));
  const after = new Map(Object.entries(current));
  for (const name of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const from = before.get(name);
    const to = after.get(name);
    if (from === to) continue;
    if (from !== undefined) {
      yield { name, from, to };
    } else if (to !== undefined) {
      yield { name, from, to };
    }
  }
}

function formatRequirement(value: string | undefined): string {
  return value === undefined ? "no requirement" : codeSpan(value);
}

function formatPlatforms(platforms: string[]): string {
  return platforms.length ? platforms.map(codeSpan).join(", ") : "unrestricted";
}

function codeSpan(value: string): string {
  const text = value.replace(/[\r\n]+/g, " ") || '""';
  const delimiter = "`".repeat(1 + Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)));
  const pad = text.startsWith("`") || text.endsWith("`") || (text.startsWith(" ") && text.endsWith(" ")) ? " " : "";
  return `${delimiter}${pad}${text}${pad}${delimiter}`;
}
