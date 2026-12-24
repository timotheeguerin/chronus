# Chronus

Chronus is a tool to help manage the versioning of a monorepo. Each PR can be setup to require a change description for each package with `chronus verify`.
At release time `chronus version` will bump the version of the packages and generate a changelog based on the change descriptions.

## Installation

Requires Node.js 22.20 or later.

```bash
# Locally (recommended)
npm install -D @chronus/chronus
# Or globally
npm install -g @chronus/chronus
```

## Usage

| Npm           | Pnpm           | Yarn           | Global    |
| ------------- | -------------- | -------------- | --------- |
| `npx chronus` | `pnpx chronus` | `yarn chronus` | `chronus` |

### `chronus add [packages...]`

Add a new change description. Optionally specify the packages that the change applies to. By default it will prompt for which package to apply the change to.

Options:

- `--since` Only compute changes since the specified branch.

### `chronus verify`

Verify that the packages with changes from the `baseBranch` have all been described.

Configuration and pending changesets are validated on every run. Existing packages whose version changed since the merge base do not need a new changeset for the release itself. Stable versions must have consumed all of their pending changesets; prerelease version changes may retain or consume them. New packages and packages whose version did not change still follow the normal changeset requirement. The same command can run on ordinary and release PRs without extra flags; it does not inspect generated `CHANGELOG.md` content.

Configure verification options in `.chronus/config.yaml`. For example, install `@chronus/github` and use its status reporter to publish the PR status report to a GitHub Actions job summary, alongside any changeset exemptions:

```yaml
verify:
  reporter: "@chronus/github"
  changesetRequirement:
    excludeBranches:
      - publish/**
      - dependabot/**
    excludeTitleContains:
      - "[skip chg]"
```

Branch patterns match the source branch, or the current local branch outside CI. Title fragments are literal, case-insensitive matches using PR metadata; unavailable titles do not match. There are no built-in exemptions. Matching an exemption skips only the new-changeset requirement, and the command still validates configuration and existing changesets. Keep `verify` running in CI rather than skipping the entire step.

Exemptions never suppress the stable-version changeset consumption check.

Options:

- `--since` Compare against the merge base with the specified ref instead of the configured base branch. The ref and its common history with `HEAD` must be available locally.

### `chronus status`

This command will show the current status of the changes in the workspace. This is basically a summary of what `chronus version` will do if run.

This command takes the same options as [`chronus version`](#chronus-version).

### `chronus version`

Apply the change description and bump version of packages. By default this will respect the version policies configured(see [version policies](version-policies.md)).

### `chronus changelog`

Generate the changelog to stdout without bumping the version of the packages.

Options:

- `--package` to generate the changelog for a specific package.
- `--policy` to generate an aggregated changelog for a specific policy.

### Options

##### `--ignore-policies`

This allows to ignore the [version policies](version-policies.md) and bump the packages independently. This can be useful in the `lockStep` policies when doing a hotfix.

##### `--only`

Only bumps the packages specified. This can be useful if wanting to only release certain packages. This command will extract the change descriptions for the specified packages and bump the version of those packages. If a change applied to a package is not specified in the `--only` option it will be ignored. If a change is specified in both it will be applied and the packages included in the `only` array will be removed from the change description file.

```bash
$ chronus version --only @my-scope/my-package1 --only @my-scope/my-package2
```

### `chronus pack`

Pack all the packages configured for the workspace.

By default it will have the same effect as `npm pack` run in each package directory.

### Options

##### `--pack-destination`

Directory where the packed packages will be placed. By default each tar file will be placed in the package directory.

```bash
$ chronus pack --pack-destination /temp/artifacts

✔ @chronus/chronus packed in chronus-chronus-0.7.0.tgz (94.5 kB)
✔ @chronus/github-pr-commenter packed in chronus-github-pr-commenter-0.3.0.tgz (5.49 kB)
```
