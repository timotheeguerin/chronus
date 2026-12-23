import { readFile, rm } from "node:fs/promises";

import type { ChangeStatus, ChronusWorkspace } from "@chronus/chronus";
import { createTestChronusWorkspace, createTestDir, type TestDir } from "@chronus/chronus/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getChangeStatusComment, type ChangeStatusMarkdownContext } from "../pull-requests/comment-markdown.js";
import writeGitHubStatusSummary from "./status-summary.js";

let testDir: TestDir;

beforeEach(async () => {
  testDir = await createTestDir();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-02T03:04:05Z") });
  vi.stubEnv("GITHUB_STEP_SUMMARY", undefined);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await rm(testDir.path, { recursive: true, force: true });
});

it("writes the existing PR status Markdown to the configured job summary", async () => {
  const workspace = createTestChronusWorkspace({ packages: { "pkg-a": {} } });
  const status = undocumentedStatus(workspace);
  const context: ChangeStatusMarkdownContext = {
    repo: { owner: "owner", name: "repo" },
    prNumber: 123,
    headRef: "feature",
    prTitle: "Feature",
    headRepoUrl: "https://github.com/fork-owner/repo",
  };
  const summaryPath = `${testDir.path}/summary.md`;
  await testDir.addFile("summary.md");
  vi.stubEnv("GITHUB_STEP_SUMMARY", summaryPath);

  await writeGitHubStatusSummary({
    workspace,
    status,
    context: { ...context, repo: "owner/repo" },
    releasedPackages: new Set(),
    options: {},
  });

  expect(await readFile(summaryPath, "utf8")).toBe(`${getChangeStatusComment(workspace, status, context)}\n`);
});

function undocumentedStatus(workspace: ChronusWorkspace): ChangeStatus {
  const pkg = workspace.getPackage("pkg-a");
  const area = {
    changeDescriptions: [],
    filesChanged: ["packages/pkg-a/index.ts"],
    packageChanged: [pkg],
    packagesDocumented: [],
  };
  return {
    packages: new Map([[pkg.name, { package: pkg, changed: "committed" }]]),
    committed: area,
    staged: area,
    untrackedOrModified: area,
    all: area,
  };
}
