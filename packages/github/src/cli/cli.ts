import { DynamicReporter } from "@chronus/chronus/reporters";
import { resolvePath } from "@chronus/chronus/utils";
import yargs from "yargs";

import { createRelease } from "./actions/create-release.js";
import { getPrComment } from "./actions/get-pr-comment.js";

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
      "get-pr-comment",
      "Get PR comment",
      (cmd) =>
        cmd
          .option("out", { type: "string", description: "Output file" })
          .demandOption("out")
          .option("publish-artifact", {
            type: "boolean",
            description: "Also publish the change status comment as a pull request artifact.",
            default: false,
          }),
      (args) => getPrComment({ out: resolvePath(process.cwd(), args.out), publishArtifact: args["publish-artifact"] }),
    )

    .demandCommand(1, "You need at least one command before moving on")
    .parse();
}

function resolveCliPath(path: string) {
  return resolvePath(process.cwd(), path);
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
