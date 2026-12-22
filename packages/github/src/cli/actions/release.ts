import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  NodeChronusHost,
  loadChronusWorkspace,
  renderReleasePlanAsMarkdown,
  resolveCurrentReleasePlan,
} from "@chronus/chronus";
import { readPublishSummary } from "@chronus/chronus/publish";
import type { Reporter } from "@chronus/chronus/reporters";
import { ChronusError, execAsync } from "@chronus/chronus/utils";
import { Octokit } from "octokit";
import pc from "picocolors";

import type { GithubRepo } from "../../types.js";
import { getGithubToken } from "../../utils/gh-token.js";
import { createRelease } from "./create-release.js";

export type ReleaseMode = "auto" | "version" | "publish";

export interface ReleasePublishOptions {
  readonly access?: "public" | "restricted";
  readonly registry?: string;
  readonly engine?: "npm" | "pnpm";
  readonly tag?: string;
}

export interface ReleasePrOptions {
  /** Branch the release PR is pushed to. */
  readonly branch: string;
  /** Branch the release PR targets. Defaults to the `baseBranch` configured in `.chronus/config.yaml`. */
  readonly baseBranch?: string;
  readonly title: string;
  /** Text shown at the top of the release PR description, above the release plan. */
  readonly body?: string;
  readonly commitMessage: string;
}

const defaultPrBody =
  "This PR was opened by the Chronus release action. When merged, the packages below will be published.";

export interface ReleaseOptions {
  readonly reporter: Reporter;
  readonly workspaceDir: string;
  readonly repo: string;
  readonly mode: ReleaseMode;
  readonly pr: ReleasePrOptions;
  readonly publish?: ReleasePublishOptions;
}

export interface ReleaseResult {
  readonly published: boolean;
  readonly publishedPackages: { readonly name: string; readonly version: string }[];
  readonly hasChangesets: boolean;
  readonly pullRequestNumber?: number;
}

/**
 * Publish packages whose version is not yet in the registry (creating the GitHub releases and tags for them)
 * and open or update the release PR when change descriptions are pending.
 */
export async function release({
  reporter,
  workspaceDir,
  repo,
  mode,
  pr,
  publish,
}: ReleaseOptions): Promise<ReleaseResult> {
  const ghRepo = parseRepo(repo);
  let publishedPackages: ReleaseResult["publishedPackages"] = [];
  if (mode === "auto" || mode === "publish") {
    publishedPackages = await publishPendingPackages(reporter, workspaceDir, repo, publish ?? {});
  }

  let releasePr: ReleasePrResult = { hasChangesets: false };
  if (mode === "auto" || mode === "version") {
    const octokit = new Octokit({ auth: await getGithubToken() });
    releasePr = await openReleasePr(octokit, ghRepo, workspaceDir, pr);
  }

  return {
    published: publishedPackages.length > 0,
    publishedPackages,
    hasChangesets: releasePr.hasChangesets,
    pullRequestNumber: releasePr.pullRequestNumber,
  };
}

async function publishPendingPackages(
  reporter: Reporter,
  workspaceDir: string,
  repo: string,
  options: ReleasePublishOptions,
): Promise<ReleaseResult["publishedPackages"]> {
  const tempDir = await mkdtemp(join(tmpdir(), "chronus-release-"));
  try {
    const summaryPath = join(tempDir, "publish-summary.json");
    const args = ["publish", "--report-summary", summaryPath];
    if (options.access) args.push("--access", options.access);
    if (options.registry) args.push("--registry", options.registry);
    if (options.engine) args.push("--engine", options.engine);
    if (options.tag) args.push("--tag", options.tag);
    const publishSucceeded = (await runChronusCli(args, workspaceDir)) === 0;

    const summary = await readPublishSummary(NodeChronusHost, summaryPath);
    const published = Object.values(summary.packages)
      .filter((x) => x.published)
      .map((x) => ({ name: x.name, version: x.version }));

    if (published.length > 0) {
      const commit = (await git(["rev-parse", "HEAD"], workspaceDir)).trim();
      await createRelease({ reporter, workspaceDir, repo, publishSummary: summaryPath, commit });
    }
    if (!publishSucceeded) {
      throw new ChronusError("Failed to publish some packages.");
    }
    return published;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export interface ReleasePrResult {
  readonly hasChangesets: boolean;
  readonly pullRequestNumber?: number;
}

/**
 * Run `chronus version` on a dedicated branch, push it and create or update the release PR.
 */
export async function openReleasePr(
  octokit: Pick<Octokit, "rest">,
  repo: GithubRepo,
  workspaceDir: string,
  { branch, baseBranch, title, body: intro = defaultPrBody, commitMessage }: ReleasePrOptions,
): Promise<ReleasePrResult> {
  const host = NodeChronusHost;
  const plan = await resolveCurrentReleasePlan(host, workspaceDir);
  if (plan.changes.length === 0) {
    log(pc.green("No pending change descriptions, skipping release PR."));
    return { hasChangesets: false };
  }
  const workspace = await loadChronusWorkspace(host, workspaceDir);
  const base = baseBranch ?? workspace.config.baseBranch;
  const body = [intro, await renderReleasePlanAsMarkdown(plan)].join("\n");

  // The version commit stages everything, and the original checkout is force-restored afterward,
  // so any pre-existing change would either leak into the release PR or be lost.
  const status = (await git(["status", "--porcelain"], workspaceDir)).trim();
  if (status !== "") {
    throw new ChronusError(
      `Working tree must be clean to prepare the release PR. Commit or gitignore these files:\n${status}`,
    );
  }

  const originalRef = await getCurrentRef(workspaceDir);
  await git(["checkout", "-B", branch], workspaceDir);
  try {
    if ((await runChronusCli(["version"], workspaceDir)) !== 0) {
      throw new ChronusError("`chronus version` failed.");
    }
    if ((await git(["status", "--porcelain"], workspaceDir)).trim() === "") {
      log(pc.yellow("`chronus version` did not produce any changes, skipping release PR."));
      return { hasChangesets: true };
    }
    await git(["add", "-A"], workspaceDir);
    await git(
      [
        "-c",
        "user.name=github-actions[bot]",
        "-c",
        "user.email=41898282+github-actions[bot]@users.noreply.github.com",
        "commit",
        "-m",
        commitMessage,
      ],
      workspaceDir,
    );
    await git(["push", "--force", "origin", `HEAD:refs/heads/${branch}`], workspaceDir);
  } finally {
    await git(["checkout", "--force", originalRef], workspaceDir);
  }

  const { data: existingPrs } = await octokit.rest.pulls.list({
    ...repo,
    head: `${repo.owner}:${branch}`,
    base,
    state: "open",
  });
  const existing = existingPrs[0];
  if (existing) {
    await octokit.rest.pulls.update({ ...repo, pull_number: existing.number, title, body });
    log(`Updated release PR #${existing.number}`);
    return { hasChangesets: true, pullRequestNumber: existing.number };
  }
  const { data: created } = await octokit.rest.pulls.create({ ...repo, title, head: branch, base, body });
  log(`Created release PR #${created.number}`);
  return { hasChangesets: true, pullRequestNumber: created.number };
}

function parseRepo(repo: string): GithubRepo {
  const [owner, name] = repo.split("/");
  if (!owner || !name) {
    throw new ChronusError(`Invalid repo '${repo}', expected '<owner>/<repo>'.`);
  }
  return { owner, repo: name };
}

async function getCurrentRef(cwd: string): Promise<string> {
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"], cwd)).trim();
  return branch === "HEAD" ? (await git(["rev-parse", "HEAD"], cwd)).trim() : branch;
}

async function git(args: string[], cwd: string): Promise<string> {
  const result = await execAsync("git", args, { cwd });
  if (result.code !== 0) {
    throw new ChronusError(`Command 'git ${args.join(" ")}' failed:\n${result.stdall.toString()}`);
  }
  return result.stdout.toString();
}

/** Run the chronus CLI this package depends on, streaming its output. */
function runChronusCli(args: string[], cwd: string): Promise<number | null> {
  const chronusEntry = fileURLToPath(import.meta.resolve("@chronus/chronus"));
  const cli = resolve(dirname(chronusEntry), "../cmd/cli.mjs");
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("close", resolvePromise);
  });
}

function log(message: string) {
  // eslint-disable-next-line no-console
  console.log(message);
}
