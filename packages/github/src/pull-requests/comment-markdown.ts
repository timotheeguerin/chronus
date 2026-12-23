import type { ChangeStatus, ChronusWorkspace, PackageStatus } from "@chronus/chronus";
import { printChangeDescription, resolveChangeRelativePath, type ChangeDescription } from "@chronus/chronus/change";

import { collapsibleSection } from "./markdown.js";

export interface ChangeStatusMarkdownContext {
  readonly repo: {
    readonly owner: string;
    readonly name: string;
  };
  readonly prNumber: number;
  readonly headRef: string;
  readonly prTitle: string;
  /** URL of the repository containing the PR head branch, used for the links to add or edit changesets. */
  readonly headRepoUrl: string;
}

const magicString = "<!--chronus-github-change-commenter-->";

/**
 * Render the Markdown report of which changed packages are documented in a pull request.
 */
export function getChangeStatusComment(
  workspace: ChronusWorkspace,
  status: ChangeStatus,
  context: ChangeStatusMarkdownContext,
  exemption?: string,
  releasedPackages: ReadonlySet<string> = new Set(),
): string {
  const isDocumented = (x: PackageStatus) => x.documented || releasedPackages.has(x.package.name);
  const undocummentedPackages = [...status.packages.values()].filter((x) => x.changed && !isDocumented(x));
  const documentedPackages = [...status.packages.values()].filter((x) => x.changed && isDocumented(x));

  const content: string[] = [magicString];

  if (exemption !== undefined) {
    content.push(`No new changeset is required: ${exemption}.`);
    if (status.all.changeDescriptions.length > 0) {
      content.push("", showChanges(status, context));
    }
    return content.join("\n");
  }

  if (undocummentedPackages.length > 0) {
    content.push(
      `:x: There is undocummented changes. Run \`chronus add\` to add a changeset or [click here](${newChangeDescriptionUrl(workspace, undocummentedPackages, context)}).`,
    );
    content.push("");
    content.push(`**The following packages have changes but are not documented.**`);
    for (const pkg of undocummentedPackages) {
      content.push(` - :x:\`${pkg.package.name}\``);
    }

    if (documentedPackages.length > 0) {
      content.push("");
      content.push(`The following packages have already been documented:`);

      for (const pkg of documentedPackages) {
        content.push(` - :white_check_mark: \`${pkg.package.name}\``);
      }
    }
    content.push("");
    content.push(showChanges(status, context));
  } else if (documentedPackages.length > 0) {
    content.push(`All changed packages have been documented.`);
    for (const pkg of documentedPackages) {
      content.push(` - :white_check_mark: \`${pkg.package.name}\``);
    }
    content.push("");
    content.push(showChanges(status, context));
  } else {
    content.push(`No changes needing a change description found.`);
  }
  return content.join("\n");
}

function showChanges(status: ChangeStatus, context: ChangeStatusMarkdownContext) {
  const summaries = status.all.changeDescriptions
    .flatMap((change) => {
      return change.packages.flatMap((pkgName) => {
        const editLink = `[✏️](${editChangeDescriptionUrl(change, context)})`;
        return [
          `### \`${pkgName}\` - _${change.changeKind.name}_ ${editLink}`,
          change.content.split("\n").map((x) => `> ${x}`),
        ];
      });
    })
    .join("\n");
  return collapsibleSection("Show changes", summaries);
}

function newChangeDescriptionUrl(
  workspace: ChronusWorkspace,
  undocummentedPackages: PackageStatus[],
  context: ChangeStatusMarkdownContext,
): string {
  const date = new Date();
  const id = [
    context.headRef.replace(/\//g, "-"),
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  ].join("-");
  const filename = resolveChangeRelativePath(id);
  const content = printChangeDescription(
    {
      changeKind: getDefaultChangeKind(workspace),
      packages: undocummentedPackages.map((x) => x.package.name),
      content: context.prTitle,
    },
    {
      frontMatterComment: `Change versionKind to one of: ${Object.keys(workspace.config.changeKinds).join(", ")}`,
    },
  );
  return `${context.headRepoUrl}/new/${context.headRef}?filename=${filename}&value=${encodeURIComponent(content)}`;
}

function editChangeDescriptionUrl(change: ChangeDescription, context: ChangeStatusMarkdownContext) {
  const prRef = `/${context.repo.owner}/${context.repo.name}/pull/${context.prNumber}`;

  return `${context.headRepoUrl}/edit/${context.headRef}/.chronus/changes/${change.id}.md?pr=${prRef}`;
}

function getDefaultChangeKind(workspace: ChronusWorkspace): any {
  const changeKinds = Object.values(workspace.config.changeKinds);
  const patch = changeKinds.find((x) => x.versionType === "patch");
  if (patch) return patch;
  const none = changeKinds.find((x) => x.versionType === "none");
  if (none) return none;
  return changeKinds[0];
}
