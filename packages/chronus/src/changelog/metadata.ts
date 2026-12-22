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

const dependencyFields = ["dependencies", "peerDependencies", "optionalDependencies"] as const;
const catalogSchema = z.object({
  catalog: z.record(z.string(), z.string()).optional(),
  catalogs: z.record(z.string(), z.record(z.string(), z.string())).optional(),
});

/** Load all registry data before versioning writes any files. */
export async function collectPackageMetadataChanges(
  host: ChronusHost,
  workspace: ChronusWorkspace,
  actions: readonly ReleaseAction[],
  allActions: readonly ReleaseAction[] = actions,
): Promise<Record<string, readonly string[]>> {
  const config = workspace.config.changelogMetadata;
  if (!config) return {};
  const options = typeof config === "object" ? config : {};
  const actionByPackage = new Map(allActions.map((action) => [action.packageName, action]));
  const result: Record<string, readonly string[]> = {};

  for (const action of actions) {
    const pkg = workspace.getPackage(action.packageName);
    if (pkg.state === "private" || pkg.state === "ignored") continue;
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
    for (const field of dependencyFields) {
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

function diffMetadata(previous: Record<string, unknown>, current: PackageJson): string[] {
  const changes: string[] = [];
  for (const field of [...dependencyFields, "engines"] as const) {
    const before = z.record(z.string(), z.string()).parse(previous[field] ?? {});
    const after = current[field] ?? {};
    for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      const oldValue = before[name];
      const newValue = after[name];
      if (oldValue === newValue) continue;
      const label = `\`${field}.${name}\``;
      changes.push(
        oldValue === undefined
          ? `Added ${label}: \`${newValue}\`.`
          : newValue === undefined
            ? `Removed ${label} (was \`${oldValue}\`).`
            : `Changed ${label} from \`${oldValue}\` to \`${newValue}\`.`,
      );
    }
  }
  for (const field of ["os", "cpu"] as const) {
    const before = [...new Set(z.array(z.string()).parse(previous[field] ?? []))].sort();
    const after = [...new Set(current[field] ?? [])].sort();
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push(
        `Changed \`${field}\` from ${before.length ? `\`${before.join(", ")}\`` : "unrestricted"} to ${after.length ? `\`${after.join(", ")}\`` : "unrestricted"}.`,
      );
    }
  }
  return changes;
}
