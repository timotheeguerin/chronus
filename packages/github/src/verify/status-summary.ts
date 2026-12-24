import { appendFile } from "node:fs/promises";

import { defineVerifyReporter, type VerifyReporterInit } from "@chronus/chronus/verify";

import { getChangeStatusComment } from "../pull-requests/comment-markdown.js";

export type GitHubStatusSummaryOptions = Record<string, unknown>;

async function writeGitHubStatusSummary({
  workspace,
  status,
  context,
  exemption,
  releasedPackages,
}: VerifyReporterInit<GitHubStatusSummaryOptions>): Promise<void> {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath === undefined) {
    log("Skipping GitHub status summary: $GITHUB_STEP_SUMMARY is not set.");
    return;
  }
  if (context.repo === undefined || context.prNumber === undefined || context.headRef === undefined) {
    log("Skipping GitHub status summary: no pull request context found.");
    return;
  }

  const [owner, name] = context.repo.split("/");
  if (!owner || !name) {
    log("Skipping GitHub status summary: repository context must be in owner/name format.");
    return;
  }
  const headRepoUrl = context.headRepoUrl ?? `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${context.repo}`;
  const content = getChangeStatusComment(
    workspace,
    status,
    {
      repo: { owner, name },
      prNumber: context.prNumber,
      headRef: context.headRef,
      prTitle: context.prTitle ?? "",
      headRepoUrl,
    },
    exemption,
    releasedPackages,
  );
  await appendFile(summaryPath, `${content}\n`);
}

function log(message: string): void {
  // eslint-disable-next-line no-console
  console.log(message);
}

export default defineVerifyReporter(writeGitHubStatusSummary);
