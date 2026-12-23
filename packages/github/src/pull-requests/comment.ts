import {
  NodeChronusHost,
  getWorkspaceStatus,
  loadChronusWorkspace,
  type ChangeStatus,
  type ChronusWorkspace,
  type PackageStatus,
} from "@chronus/chronus";
import {
  getChangesetRequirementExemption,
  printChangeDescription,
  resolveChangeRelativePath,
  type ChangeDescription,
} from "@chronus/chronus/change";
import { Octokit } from "octokit";

import { getGithubToken } from "../utils/gh-token.js";
import type { PullRequestContext } from "./context/types.js";
import { collapsibleSection } from "./markdown.js";
import type { ChangeStatusComment } from "./types.js";

const magicString = "<!--chronus-github-change-commenter-->";

interface ChangeStatusArtifact {
  readonly name: string;
  readonly content: string;
  /** Commit the artifact describes. */
  readonly commitOid: string;
}

export interface ResolveChangeStatusCommentOptions {
  /**
   * Also publish the change status comment as a pull request artifact.
   * Requires a token allowed to write to the pull request, so it does not work for PRs from forks.
   */
  readonly publishArtifact?: boolean;
}

/**
 * Resolve the github comment markdown for the current PR.
 */
export async function resolveChangeStatusCommentForPr(
  context: PullRequestContext,
  options: ResolveChangeStatusCommentOptions = {},
): Promise<ChangeStatusComment> {
  const token = await getGithubToken();
  const github = new Octokit({
    auth: `token ${token}`,
  });

  const pr = await github.rest.pulls.get({
    pull_number: context.prNumber,
    owner: context.repo.owner,
    repo: context.repo.name,
  });
  const host = NodeChronusHost;
  const workspace = await loadChronusWorkspace(host, process.cwd());
  const status = await getWorkspaceStatus(host, workspace);

  if (!context.prTitle) {
    context.prTitle = pr.data.title;
  }

  const exemption = await getChangesetRequirementExemption(workspace, context);
  const content = getChangeStatusComment(workspace, status, pr.data, context as any, exemption);
  if (options.publishArtifact) {
    await publishChangeStatusArtifact(github, context, getChangeStatusArtifact(content, pr.data.head.sha));
  }
  return {
    content,
    prNumber: context.prNumber,
    repo: context.repo,
  };
}

/**
 * Resolve an artifact containing the exact status comment content.
 */
export function getChangeStatusArtifact(content: string, commitOid: string): ChangeStatusArtifact {
  return {
    name: "Change status",
    content,
    commitOid,
  };
}

/**
 * Pull request artifacts are in public preview, so a failure to publish is reported as a warning
 * instead of failing the job.
 */
async function publishChangeStatusArtifact(
  github: Octokit,
  context: PullRequestContext,
  artifact: ChangeStatusArtifact,
) {
  try {
    await github.request("PUT /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{name}", {
      owner: context.repo.owner,
      repo: context.repo.name,
      pull_number: context.prNumber,
      name: artifact.name,
      body: artifact.content,
      commit_oid: artifact.commitOid,
      headers: { "X-GitHub-Api-Version": "2026-03-10" },
    });
    // eslint-disable-next-line no-console
    console.log(`Published pull request artifact "${artifact.name}".`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // eslint-disable-next-line no-console
    console.log(`::warning::Failed to publish pull request artifact "${artifact.name}": ${message}`);
  }
}

export function getChangeStatusComment(
  workspace: ChronusWorkspace,
  status: ChangeStatus,
  pr: any,
  context: Required<PullRequestContext>,
  exemption?: string,
): string {
  const undocummentedPackages = [...status.packages.values()].filter((x) => x.changed && !x.documented);
  const documentedPackages = [...status.packages.values()].filter((x) => x.changed && x.documented);

  const content = [magicString];

  if (exemption !== undefined) {
    content.push(`No new changeset is required: ${exemption}.`);
    if (status.all.changeDescriptions.length > 0) {
      content.push("", showChanges(status, pr, context));
    }
    return content.join("\n");
  }

  if (undocummentedPackages.length > 0) {
    content.push(
      `:x: There is undocummented changes. Run \`chronus add\` to add a changeset or [click here](${newChangeDescriptionUrl(workspace, undocummentedPackages, pr, context)}).`,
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
    content.push(showChanges(status, pr, context));
  } else if (documentedPackages.length > 0) {
    content.push(`All changed packages have been documented.`);
    for (const pkg of documentedPackages) {
      content.push(` - :white_check_mark: \`${pkg.package.name}\``);
    }
    content.push("");
    content.push(showChanges(status, pr, context));
  } else {
    content.push(`No changes needing a change description found.`);
  }
  return content.join("\n");
}

function showChanges(status: ChangeStatus, pr: any, context: PullRequestContext) {
  return collapsibleSection("Show changes", formatChanges(status, pr, context));
}

function formatChanges(status: ChangeStatus, pr: any, context: PullRequestContext) {
  return status.all.changeDescriptions
    .flatMap((change) => {
      return change.packages.flatMap((pkgName) => {
        const editLink = `[✏️](${editChangeDescriptionUrl(change, pr, context)})`;
        return [
          `### \`${pkgName}\` - _${change.changeKind.name}_ ${editLink}`,
          change.content.split("\n").map((x) => `> ${x}`),
        ];
      });
    })
    .join("\n");
}

function newChangeDescriptionUrl(
  workspace: ChronusWorkspace,
  undocummentedPackages: PackageStatus[],
  pr: any,
  context: Required<PullRequestContext>,
): string {
  const repoUrl = pr.head.repo.html_url;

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
  return `${repoUrl}/new/${context.headRef}?filename=${filename}&value=${encodeURIComponent(content)}`;
}

function editChangeDescriptionUrl(change: ChangeDescription, pr: any, context: PullRequestContext) {
  const repoUrl = pr.head.repo.html_url;
  const prRef = `/${context.repo.owner}/${context.repo.name}/pull/${context.prNumber}`;

  return `${repoUrl}/edit/${context.headRef}/.chronus/changes/${change.id}.md?pr=${prRef}`;
}

function getDefaultChangeKind(workspace: ChronusWorkspace): any {
  const changeKinds = Object.values(workspace.config.changeKinds);
  const patch = changeKinds.find((x) => x.versionType === "patch");
  if (patch) return patch;
  const none = changeKinds.find((x) => x.versionType === "none");
  if (none) return none;
  return changeKinds[0];
}
