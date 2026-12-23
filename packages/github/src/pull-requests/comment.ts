import { NodeChronusHost, getWorkspaceStatus, loadChronusWorkspace } from "@chronus/chronus";
import { getChangesetRequirementExemption } from "@chronus/chronus/change";
import { Octokit } from "octokit";

import { getGithubToken } from "../utils/gh-token.js";
import { getChangeStatusComment } from "./comment-markdown.js";
import type { PullRequestContext } from "./context/types.js";
import type { ChangeStatusComment } from "./types.js";

/**
 * Resolve the github comment markdown for the current PR.
 */
export async function resolveChangeStatusCommentForPr(context: PullRequestContext): Promise<ChangeStatusComment> {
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
  const content = getChangeStatusComment(
    workspace,
    status,
    {
      repo: context.repo,
      prNumber: context.prNumber,
      headRef: context.headRef,
      prTitle: context.prTitle,
      headRepoUrl: (pr.data.head.repo ?? pr.data.base.repo).html_url,
    },
    exemption,
  );
  return {
    content,
    prNumber: context.prNumber,
    repo: context.repo,
  };
}
