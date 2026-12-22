import { appendFile } from "node:fs/promises";

import { DynamicReporter } from "@chronus/chronus/reporters";
import { resolvePath } from "@chronus/chronus/utils";
import yargs from "yargs";

import { createRelease } from "./actions/create-release.js";
import { getPrComment } from "./actions/get-pr-comment.js";
import { release } from "./actions/release.js";

process.setSourceMapsEnabled(true);

export const DEFAULT_PORT = 3000;

async function main() {
  await yargs(process.argv.slice(2))
    .scriptName("chronus")
    .strict()
    .help()
    .showHelpOnFail(false)
    .parserConfiguration({
      "greedy-arrays": false,
      "boolean-negation": false,
    })
    .option("debug", {
      type: "boolean",
      description: "Output debug log messages.",
      default: false,
    })
    .command(
      "create-releases",
      "Create github releases from publish report",
      (cmd) =>
        cmd
          .option("repo", {
            type: "string",
            description: "Github repository",
          })
          .demandOption("repo")
          .option("publish-summary", {
            type: "string",
            description: "Path to the report summary",
          })
          .option("package", {
            type: "string",
            description: "Name of the package",
          })
          .option("policy", {
            type: "string",
            description: "Name of the policy to publish",
          })
          .option("release-version", {
            type: "string",
            description: "Version to release",
          })
          .option("commit", {
            type: "string",
            description: "Sha of the commit to create the release. Default to latest.",
          })
          .option("dry-run", {
            type: "boolean",
            description: "Dry run",
          }),
      (args) =>
        createRelease({
          reporter: new DynamicReporter(),
          publishSummary: args.publishSummary && resolveCliPath(args.publishSummary),
          package: args.package,
          policy: args.policy,
          version: args["release-version"],
          commit: args.commit,
          repo: args.repo,
          dryRun: args["dry-run"],
          workspaceDir: process.cwd(),
        }),
    )
    .command(
      "release",
      "Publish unpublished packages (creating their github releases) and open or update the release PR for pending changes. Used by the Chronus GitHub Action.",
      (cmd) =>
        cmd
          .option("repo", {
            type: "string",
            description: "Github repository. Default to the GITHUB_REPOSITORY environment variable.",
            default: process.env.GITHUB_REPOSITORY,
          })
          .demandOption("repo")
          .option("mode", {
            type: "string",
            choices: ["auto", "version", "publish"] as const,
            default: "auto" as const,
            description:
              "`version` only opens the release PR, `publish` only publishes unpublished packages, `auto` does both.",
          })
          .option("branch", {
            type: "string",
            default: "chronus/release",
            description: "Branch to push the release PR to.",
          })
          .option("base-branch", {
            type: "string",
            description: "Branch the release PR targets. Default to the baseBranch configured in .chronus/config.yaml",
          })
          .option("pr-title", {
            type: "string",
            default: "Version Packages",
            description: "Title of the release PR.",
          })
          .option("pr-body", {
            type: "string",
            description: "Text shown at the top of the release PR description, above the release plan.",
          })
          .option("commit-message", {
            type: "string",
            default: "Version Packages",
            description: "Commit message of the version bump commit.",
          })
          .option("access", {
            type: "string",
            choices: ["public", "restricted"] as const,
            description: "Tells the registry whether this package should be published as public or restricted",
          })
          .option("registry", {
            type: "string",
            description: "Npm registry to use for publishing",
          })
          .option("engine", {
            type: "string",
            choices: ["npm", "pnpm"] as const,
            description: "Engine to use (npm or pnpm, default to use pnpm in a pnpm workspace and npm otherwise)",
          })
          .option("tag", {
            type: "string",
            description: "Npm dist-tag to use when publishing the package.",
          }),
      async (args) => {
        const result = await release({
          reporter: new DynamicReporter(),
          workspaceDir: process.cwd(),
          repo: args.repo,
          mode: args.mode,
          pr: {
            branch: args.branch,
            baseBranch: args.baseBranch,
            title: args.prTitle,
            body: args.prBody,
            commitMessage: args.commitMessage,
          },
          publish: { access: args.access, registry: args.registry, engine: args.engine, tag: args.tag },
        });
        await writeGithubOutputs({
          published: String(result.published),
          publishedPackages: JSON.stringify(result.publishedPackages),
          hasChangesets: String(result.hasChangesets),
          pullRequestNumber: result.pullRequestNumber?.toString() ?? "",
        });
      },
    )
    .command(
      "get-pr-comment",
      "Get PR comment",
      (cmd) => cmd.option("out", { type: "string", description: "Output file" }).demandOption("out"),
      (args) => getPrComment({ out: resolvePath(process.cwd(), args.out) }),
    )

    .demandCommand(1, "You need at least one command before moving on")
    .parse();
}

function resolveCliPath(path: string) {
  return resolvePath(process.cwd(), path);
}

/** Expose values as step outputs when running in a GitHub Actions workflow. */
async function writeGithubOutputs(outputs: Record<string, string>) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) return;
  await appendFile(
    outputFile,
    Object.entries(outputs)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(""),
  );
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.log("Error", error);
  process.exit(1);
});

process.on("unhandledRejection", (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error("Unhandled promise rejection!", error);
  process.exit(1);
});

process.on("SIGTERM", () => process.exit(2));
process.on("SIGINT", () => process.exit(2));
process.on("SIGUSR1", () => process.exit(2));
process.on("SIGUSR2", () => process.exit(2));
