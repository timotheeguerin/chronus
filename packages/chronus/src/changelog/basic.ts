import pluralize from "pluralize";

import type { ChangeDescription } from "../change/types.js";
import type { ChronusWorkspace } from "../workspace/index.js";

export class BasicChangelogGenerator {
  constructor(protected workspace: ChronusWorkspace) {}

  renderPackageVersion(newVersion: string, changes: ChangeDescription[], metadataChanges: readonly string[] = []) {
    const changesByKind = new Map<string, ChangeDescription[]>();

    for (const change of changes) {
      const kind = change.changeKind.name;
      const existing = changesByKind.get(kind);
      if (existing) {
        existing.push(change);
      } else {
        changesByKind.set(kind, [change]);
      }
    }

    const lines = [`## ${newVersion}`, ""];
    let hasChange = false;
    for (const changeKind of Object.values(this.workspace.config.changeKinds).reverse()) {
      const changes = changesByKind.get(changeKind.name);
      if (changes && changes.length > 0) {
        hasChange = true;
        lines.push(`### ${changeKind.title ? pluralize(changeKind.title) : capitalize(changeKind.name)}`);
        lines.push("");
        for (const change of changes) {
          lines.push(this.renderEntry(change));
        }
        lines.push("");
      }
    }
    if (metadataChanges.length > 0) {
      hasChange = true;
      lines.push("### Package metadata", "", ...metadataChanges.map((change) => `- ${change}`), "");
    }
    if (!hasChange) {
      lines.push("No changes, version bump only.");
    }
    return lines.join("\n");
  }

  renderAggregatedChangelog(
    newVersion: string,
    allPackagesChanges: Record<string, ChangeDescription[]>,
    metadataChanges: Readonly<Record<string, readonly string[]>> = {},
  ) {
    const changesByKindAndPackages = new Map<string, Map<string, ChangeDescription[]>>();

    for (const [pkg, changes] of Object.entries(allPackagesChanges)) {
      for (const change of changes) {
        const kind = change.changeKind.name;
        let existingKind = changesByKindAndPackages.get(kind);
        if (!existingKind) {
          existingKind = new Map();
          changesByKindAndPackages.set(kind, existingKind);
        }
        const existing = existingKind.get(pkg);
        if (existing) {
          existing.push(change);
        } else {
          existingKind.set(pkg, [change]);
        }
      }
    }

    const lines = [`# ${newVersion}`, ""];
    let hasChange = false;
    for (const changeKind of Object.values(this.workspace.config.changeKinds).reverse()) {
      const changes = changesByKindAndPackages.get(changeKind.name);
      if (changes && changes.size > 0) {
        hasChange = true;
        lines.push(`## ${changeKind.title ? pluralize(changeKind.title) : capitalize(changeKind.name)}`);
        lines.push("");
        for (const [pkg, packageChanges] of changes.entries()) {
          lines.push(`### ${pkg}`);
          lines.push("");
          for (const change of packageChanges) {
            lines.push(this.renderEntry(change));
          }
          lines.push("");
        }
      }
    }
    const packagesWithMetadata = Object.entries(metadataChanges).filter(([, changes]) => changes.length > 0);
    if (packagesWithMetadata.length > 0) {
      hasChange = true;
      lines.push("## Package metadata", "");
      for (const [pkg, changes] of packagesWithMetadata) {
        lines.push(`### ${pkg}`, "", ...changes.map((change) => `- ${change}`), "");
      }
    }
    if (!hasChange) {
      lines.push("No changes, version bump only.");
    }
    return lines.join("\n");
  }

  renderEntry(change: ChangeDescription) {
    return `- ${this.renderContent(change.content)}`;
  }

  renderContent(content: string) {
    const [first, ...lines] = content.split("\n");
    const transformedLines = lines.map((line) => `  ${line}`);
    return [first, ...transformedLines].join("\n");
  }
}

function capitalize(str: string): string {
  return str[0].toUpperCase() + str.slice(1);
}
