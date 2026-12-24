import { symlink } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { createTestDir, type TestDir } from "../testing/index.js";
import { execAsync } from "../utils/exec-async.js";
import { NodeChronusHost } from "../utils/node-host.js";
import { resolvePath } from "../utils/path-utils.js";
import { createGitSourceControl, type GitRepository } from "./git.js";

describe("git", () => {
  let cwd: string;
  let testDir: TestDir;
  let git: GitRepository;
  beforeEach(async () => {
    testDir = await createTestDir();
    cwd = testDir.path;
    git = createGitSourceControl(cwd);

    // Init mock repo
    await execAsync("git", ["init", "--initial-branch", "main"], { cwd });
    // Need to set fake email and name
    await execAsync("git", ["config", "user.email", "a@b.c"], { cwd });
    await execAsync("git", ["config", "user.name", "abc"], { cwd });
  });

  async function listStaggedFiles(): Promise<string[]> {
    return git.listStagedFiles();
  }

  async function listUntrackedFiles(): Promise<string[]> {
    return git.listUntrackedFiles();
  }

  describe("getRepoRoot", () => {
    beforeEach(async () => {
      await testDir.addFile("packages/pkg-a/src/foo/bar.ts");
    });

    it("finds repo root when located one folder deep", async () => {
      const createdUnderPackages = createGitSourceControl(join(cwd, "packages"));
      expect(await createdUnderPackages.getRepoRoot()).toEqual(cwd);
    });

    it("finds repo root when located multiple folder deep", async () => {
      const createdUnderPackages = createGitSourceControl(join(cwd, "packages/pkg-a/src"));
      expect(await createdUnderPackages.getRepoRoot()).toEqual(cwd);
    });
  });

  describe("get current branch", () => {
    beforeEach(async () => {
      await testDir.addFile("package.json", "{}");
      await git.add("package.json");
      await git.commit("initial");
    });

    describe("getHostAtRef", () => {
      it("reads historical files and globs without exposing working-tree changes", async () => {
        await testDir.addFile("packages/pkg a/package.json", '{"version":"1.0.0"}');
        await testDir.addFile("packages/pkg a/ignored/file.txt", "ignored");
        await testDir.addFile(".chronus/config.yaml", "baseBranch: main");
        await git.add(".");
        await git.commit("Initial workspace");
        const ref = await git.getCurrentCommitId();
        await testDir.writeFile("packages/pkg a/package.json", '{"version":"2.0.0"}');
        await testDir.addFile("packages/new/package.json", "{}");

        const host = await git.getHostAtRef(ref);
        expect((await host.readFile(join(cwd, "packages/pkg a/package.json"))).content).toBe('{"version":"1.0.0"}');
        expect(await host.glob("packages/*", { baseDir: cwd, onlyDirectories: true })).toEqual(["packages/pkg a"]);
        expect(await host.glob("packages/pkg a/", { baseDir: cwd, onlyDirectories: true })).toEqual(["packages/pkg a"]);
        expect(await host.glob("packages/pkg a///", { baseDir: cwd, onlyDirectories: true })).toEqual([
          "packages/pkg a",
        ]);
        expect(await host.glob(".chronus/*.yaml", { baseDir: cwd })).toEqual([".chronus/config.yaml"]);
        expect(await host.glob("**/*", { baseDir: join(cwd, "packages/pkg a"), ignore: ["ignored/**"] })).toEqual([
          "package.json",
        ]);
        await expect(host.access(join(cwd, "packages/pkg a"))).resolves.toBeUndefined();
        await expect(host.readFile(join(cwd, "packages/new/package.json"))).rejects.toMatchObject({ code: "ENOENT" });
        await expect(host.access(join(cwd, "packages/new"))).rejects.toMatchObject({ code: "ENOENT" });
        await expect(host.writeFile(join(cwd, "packages/pkg a/package.json"), "{}")).rejects.toThrow(/Cannot modify/);
      });

      it("normalizes directory access and includes directory glob roots", async () => {
        await testDir.addFile("packages/pkg-a/package.json", "{}");
        await git.add(".");
        await git.commit("Add package");
        const host = await git.getHostAtRef("HEAD");
        await expect(host.access(resolvePath(cwd, "./"))).resolves.toBeUndefined();
        await expect(host.access(`${cwd}/packages/pkg-a/`)).resolves.toBeUndefined();
        expect(await host.glob(".", { baseDir: `${cwd}/packages/pkg-a/`, onlyDirectories: true })).toEqual(["."]);
        for (const h of [host, NodeChronusHost]) {
          for (const baseDir of [`${cwd}/packages/pkg-a/package.json`, `${cwd}/missing`]) {
            expect(await h.glob(".", { baseDir, onlyDirectories: true })).toEqual([]);
          }
        }
        for (const baseDir of [`${cwd}/`, `${cwd.replaceAll("/", "\\")}\\`]) {
          expect(await host.glob("packages/*", { baseDir, onlyDirectories: true })).toEqual(["packages/pkg-a"]);
        }
      });

      it("matches filesystem glob behavior for hidden directories and explicit dot paths", async () => {
        await testDir.addFile("packages/pkg-a/package.json", "{}");
        await testDir.addFile("packages/.fixtures/package.json", "not-json");
        await testDir.addFile(".chronus/config.yaml", "baseBranch: main");
        await git.add(".");
        await git.commit("Add hidden fixtures");
        const host = await git.getHostAtRef("HEAD");
        const options = { baseDir: cwd, onlyDirectories: true };
        for (const patterns of [
          ["packages/**"],
          ["packages/**", "!packages/pkg-a/**"],
          ["packages/**", "!packages/pkg-a/**", "packages/pkg-a"],
        ]) {
          expect((await host.glob(patterns, options)).sort()).toEqual(
            (await NodeChronusHost.glob(patterns, options)).sort(),
          );
        }
        expect(await host.glob("**/*.yaml", { baseDir: cwd })).toEqual([]);
        expect(await host.glob(".chronus/*.yaml", { baseDir: cwd })).toEqual([".chronus/config.yaml"]);
      });

      it("doesn't match files with directory-only patterns", async () => {
        await testDir.addFile("packages/manifest", "");
        await git.add(".");
        await git.commit("Add file");
        const host = await git.getHostAtRef("HEAD");
        for (const h of [host, NodeChronusHost]) {
          expect(await h.glob("packages/*/", { baseDir: cwd })).toEqual([]);
        }
      });

      it("follows historical symlinks without reading live targets, but doesn't glob through them", async () => {
        await testDir.addFile("manifests/package.json", '{"version":"1.0.0"}');
        await testDir.addFile("packages/linked/README.md", "Linked package");
        await symlink("../../manifests/package.json", join(cwd, "packages/linked/package.json"));
        await symlink("linked", join(cwd, "packages/alias"), "dir");
        await git.add(".");
        await git.commit("Add links");
        const host = await git.getHostAtRef("HEAD");
        await testDir.writeFile("manifests/package.json", '{"version":"2.0.0"}');
        expect((await host.readFile(join(cwd, "packages/alias/package.json"))).content).toBe('{"version":"1.0.0"}');
        await expect(host.access(join(cwd, "packages/alias"))).resolves.toBeUndefined();
        for (const h of [host, NodeChronusHost]) {
          expect(await h.glob("packages/*", { baseDir: cwd, onlyDirectories: true })).toEqual(["packages/linked"]);
          expect(await h.glob("packages/alias/*", { baseDir: cwd })).toEqual([]);
        }
      });

      it("reports cyclic and dangling links instead of returning link target text", async () => {
        await symlink("cycle-b", join(cwd, "cycle-a"));
        await symlink("cycle-a", join(cwd, "cycle-b"));
        await symlink("missing.json", join(cwd, "dangling"));
        await git.add(".");
        await git.commit("Add broken links");
        const host = await git.getHostAtRef("HEAD");
        await expect(host.readFile(join(cwd, "cycle-a"))).rejects.toMatchObject({ code: "ELOOP" });
        await expect(host.access(join(cwd, "cycle-a"))).rejects.toMatchObject({ code: "ELOOP" });
        await expect(host.readFile(join(cwd, "dangling"))).rejects.toMatchObject({ code: "ENOENT" });
        expect(await host.glob("*", { baseDir: cwd })).toEqual(await NodeChronusHost.glob("*", { baseDir: cwd }));
      });
    });

    it("main default branch", async () => {
      const git = createGitSourceControl(cwd);
      expect(await git.getCurrentBranch()).toEqual("main");
    });

    it("picks up current branch", async () => {
      const git = createGitSourceControl(cwd);
      await execAsync("git", ["checkout", "-b", "test-branch"], { cwd });

      expect(await git.getCurrentBranch()).toEqual("test-branch");
    });
  });

  describe("add", () => {
    beforeEach(async () => {
      await testDir.addFile("packages/pkg-a/package.json", "{}");
      await testDir.addFile("packages/pkg-a/src/index.ts");
      await testDir.addFile("packages/pkg-a/src/index.test.ts");

      await testDir.addFile("packages/pkg-b/package.json", "{}");
      await testDir.addFile("packages/pkg-b/src/index.ts");
      await testDir.addFile("packages/pkg-b/src/index.test.ts");
    });

    it("should stage a single file", async () => {
      await git.add("packages/pkg-a/src/index.ts");

      expect(await listStaggedFiles()).toEqual(["packages/pkg-a/src/index.ts"]);
    });

    it("should stage a directory", async () => {
      await git.add("packages/pkg-a");

      expect(await listStaggedFiles()).toEqual([
        "packages/pkg-a/package.json",
        "packages/pkg-a/src/index.test.ts",
        "packages/pkg-a/src/index.ts",
      ]);
    });
  });

  describe("commit", () => {
    beforeEach(async () => {
      await testDir.addFile("packages/pkg-a/package.json", "{}");
      await testDir.addFile("packages/pkg-a/src/index.ts");
      await testDir.addFile("packages/pkg-a/src/index.test.ts");
    });

    it("should commit only staged files", async () => {
      await git.add("packages/pkg-a/src/index.ts");
      await git.commit("Adding pkg-a index.ts only");

      const gitCmd = await execAsync("git", ["log", "-1", "--pretty=%B"], {
        cwd,
      });
      const commitMessage = gitCmd.stdout.toString().trim();
      expect(commitMessage).toEqual("Adding pkg-a index.ts only");

      expect(await listUntrackedFiles()).toEqual(["packages/pkg-a/package.json", "packages/pkg-a/src/index.test.ts"]);
    });
  });

  describe("list files", () => {
    beforeEach(async () => {
      await testDir.addFile("packages/pkg-a/tracked-not-modified.ts");
      await testDir.addFile("packages/pkg-a/tracked-modified.ts");
      await testDir.addFile("packages/pkg-a/staged.ts");
      await testDir.addFile("packages/pkg-a/not-tracked.ts");

      await git.add("packages/pkg-a/tracked-not-modified.ts");
      await git.add("packages/pkg-a/tracked-modified.ts");
      await git.commit("Adding pkg-a index.ts only");

      await git.add("packages/pkg-a/staged.ts");

      await testDir.writeFile("packages/pkg-a/tracked-modified.ts", "export default {};");
    });

    describe("listUntrackedFiles", () => {
      it("should only list untracked files", async () => {
        expect(await git.listUntrackedFiles()).toEqual(["packages/pkg-a/not-tracked.ts"]);
      });
    });

    describe("listModifiedFiles", () => {
      it("should only tracked files that are modified", async () => {
        expect(await git.listModifiedFiles()).toEqual(["packages/pkg-a/tracked-modified.ts"]);
      });
    });

    describe("listUntrackedOrModifiedFiles", () => {
      it("should list untracked and modified files that are not staged", async () => {
        expect(await git.listUntrackedOrModifiedFiles()).toEqual([
          "packages/pkg-a/not-tracked.ts",
          "packages/pkg-a/tracked-modified.ts",
        ]);
      });
    });

    describe("listStagedFiles", () => {
      it("should only list staged files", async () => {
        expect(await git.listStagedFiles()).toEqual(["packages/pkg-a/staged.ts"]);
      });
    });
  });

  describe("getChangedFilesSince", () => {
    let initialCommit: string;
    let secondCommit: string;
    let thirdCommit: string;

    async function addFileAndCommit(message: string, paths: string[]) {
      for (const path of paths) {
        await testDir.addFile(path);
        await git.add(path);
      }
      await git.commit(message);
      return await git.getCurrentCommitId();
    }

    /**
     * Initial Commit -> Second Commit -> Third Commit
     *                            |-> Feat commit
     *
     */
    beforeEach(async () => {
      initialCommit = await addFileAndCommit("Initial commit", ["initial.ts"]);
      secondCommit = await addFileAndCommit("Second commit", ["second-1.ts", "test/second-2.ts"]);
      thirdCommit = await addFileAndCommit("Third commit", ["third.ts"]);

      // Branch of a the 2nd commit
      await execAsync("git", ["checkout", secondCommit], { cwd });
      await execAsync("git", ["checkout", "-b", "feat-1"], { cwd });
      await addFileAndCommit("Feat commit", ["feat-1.ts", "feat-2.ts"]);

      await testDir.addFile("uncommitted.ts");
      await git.add("uncommitted.ts");
      await testDir.addFile("untracked.ts");
    });

    it("shows every change since the initial commit", async () => {
      expect(await git.listChangedFilesSince(initialCommit)).toEqual([
        "feat-1.ts",
        "feat-2.ts",
        "second-1.ts",
        "test/second-2.ts",
      ]);
    });

    it("shows every change since the second commit", async () => {
      expect(await git.listChangedFilesSince(secondCommit)).toEqual(["feat-1.ts", "feat-2.ts"]);
    });

    it("resolve common base and only shows change in current branch", async () => {
      expect(await git.listChangedFilesSince(thirdCommit)).toEqual(["feat-1.ts", "feat-2.ts"]);
      expect(await git.listChangedFilesSince("main")).toEqual(["feat-1.ts", "feat-2.ts"]);
    });

    it("returns committed and staged paths relative to a nested workspace", async () => {
      await addFileAndCommit("Add nested workspace", ["workspace/package.json"]);
      const base = await git.getCurrentCommitId();
      await addFileAndCommit("Change nested and external files", ["workspace/index.ts", "outside.ts"]);
      await testDir.addFile("workspace/staged.ts");
      await testDir.addFile("outside-staged.ts");
      await git.add("workspace/staged.ts");
      await git.add("outside-staged.ts");

      const nestedGit = createGitSourceControl(join(cwd, "workspace"));
      expect(await nestedGit.listChangedFilesSince(base)).toEqual(["index.ts"]);
      expect(await nestedGit.listStagedFiles()).toEqual(["staged.ts"]);
    });
  });

  describe("getCommitCountForPath", () => {
    async function addFileAndCommit(message: string, paths: string[]) {
      for (const path of paths) {
        await testDir.addFile(path);
      }
      await git.add(".");
      await git.commit(message);
    }

    beforeEach(async () => {
      await addFileAndCommit("c1: add pkg-a", ["packages/pkg-a/a.ts"]);
      await addFileAndCommit("c2: add pkg-b", ["packages/pkg-b/b.ts"]);
      await addFileAndCommit("c3: touch pkg-a again", ["packages/pkg-a/a2.ts"]);
    });

    it("counts only commits touching the given folder", async () => {
      expect(await git.getCommitCountForPath("packages/pkg-a")).toBe(2);
      expect(await git.getCommitCountForPath("packages/pkg-b")).toBe(1);
    });

    it("returns 0 for a path with no commits", async () => {
      expect(await git.getCommitCountForPath("packages/pkg-does-not-exist")).toBe(0);
    });

    it("only grows when a commit reverts a previous one", async () => {
      const before = await git.getCommitCountForPath("packages/pkg-a");
      await execAsync("git", ["revert", "--no-edit", "HEAD"], { cwd });
      const after = await git.getCommitCountForPath("packages/pkg-a");
      expect(after).toBe(before + 1);
    });
  });
});
