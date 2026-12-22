import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openReleasePr } from "./release.js";

const repo = { owner: "owner", repo: "repo" };
const prOptions = { branch: "chronus/release", title: "Version Packages", commitMessage: "Version Packages" };

describe("openReleasePr", () => {
  let root: string;
  let workspaceDir: string;
  let remoteDir: string;

  const git = (...args: string[]) => execFileSync("git", args, { cwd: workspaceDir, encoding: "utf8" }).trim();
  const remoteGit = (...args: string[]) =>
    execFileSync("git", [`--git-dir=${remoteDir}`, ...args], { encoding: "utf8" });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "chronus-release-test-"));
    workspaceDir = join(root, "workspace");
    remoteDir = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "-b", "main", remoteDir]);
    await mkdir(join(workspaceDir, ".chronus/changes"), { recursive: true });
    await mkdir(join(workspaceDir, "packages/pkg-a"), { recursive: true });
    await writeFile(
      join(workspaceDir, "package.json"),
      JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
    );
    await writeFile(
      join(workspaceDir, "packages/pkg-a/package.json"),
      JSON.stringify({ name: "pkg-a", version: "1.0.0" }),
    );
    await writeFile(join(workspaceDir, ".chronus/config.yaml"), "baseBranch: main\nworkspaceType: npm\n");
    await writeFile(
      join(workspaceDir, ".chronus/changes/feature.md"),
      "---\nchangeKind: minor\npackages:\n  - pkg-a\n---\n\nAdd a feature\n",
    );
    git("init", "-b", "main");
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "init");
    git("add", "-A");
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "add workspace");
    git("remote", "add", "origin", remoteDir);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function createOctokit(existingPrNumber?: number) {
    const pulls = {
      list: vi
        .fn<(params: object) => Promise<{ data: { number: number }[] }>>()
        .mockResolvedValue({ data: existingPrNumber ? [{ number: existingPrNumber }] : [] }),
      create: vi
        .fn<(params: { body: string }) => Promise<{ data: { number: number } }>>()
        .mockResolvedValue({ data: { number: 42 } }),
      update: vi.fn<(params: { body: string }) => Promise<{ data: object }>>().mockResolvedValue({ data: {} }),
    };
    return { octokit: { rest: { pulls } } as any, pulls };
  }

  it("pushes the bumped versions to the release branch and opens a PR", async () => {
    const { octokit, pulls } = createOctokit();

    const result = await openReleasePr(octokit, repo, workspaceDir, prOptions);

    expect(result).toEqual({ hasChangesets: true, pullRequestNumber: 42 });
    expect(pulls.create).toHaveBeenCalledWith(
      expect.objectContaining({ ...repo, head: "chronus/release", base: "main", title: "Version Packages" }),
    );
    expect(pulls.create.mock.calls[0][0].body).toContain("pkg-a `1.0.0` → `1.1.0`");

    const pushedPkg = remoteGit("show", "chronus/release:packages/pkg-a/package.json");
    expect(JSON.parse(pushedPkg).version).toBe("1.1.0");
    // Leaves the original checkout untouched
    expect(git("rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    expect(JSON.parse(await readFile(join(workspaceDir, "packages/pkg-a/package.json"), "utf8")).version).toBe("1.0.0");
  });

  it("updates the existing release PR with a custom body above the release plan", async () => {
    const { octokit, pulls } = createOctokit(7);

    const result = await openReleasePr(octokit, repo, workspaceDir, { ...prOptions, body: "Custom intro" });

    expect(result).toEqual({ hasChangesets: true, pullRequestNumber: 7 });
    expect(pulls.create).not.toHaveBeenCalled();
    expect(pulls.update).toHaveBeenCalledWith(expect.objectContaining({ ...repo, pull_number: 7 }));
    const body: string = pulls.update.mock.calls[0][0].body;
    expect(body.startsWith("Custom intro\n")).toBe(true);
    expect(body).toContain("pkg-a `1.0.0` → `1.1.0`");
  });

  it("refuses to run on a dirty working tree", async () => {
    await writeFile(join(workspaceDir, "stray.txt"), "uncommitted");
    const { octokit } = createOctokit();

    await expect(openReleasePr(octokit, repo, workspaceDir, prOptions)).rejects.toThrow(/Working tree must be clean/);
    expect(await readFile(join(workspaceDir, "stray.txt"), "utf8")).toBe("uncommitted");
  });

  it("does nothing when there are no pending changes", async () => {
    await rm(join(workspaceDir, ".chronus/changes/feature.md"));
    const { octokit, pulls } = createOctokit();

    const result = await openReleasePr(octokit, repo, workspaceDir, prOptions);

    expect(result).toEqual({ hasChangesets: false });
    expect(pulls.list).not.toHaveBeenCalled();
    expect(remoteGit("branch", "--list", "chronus/release")).toBe("");
  });
});
