---
title: GitHub Action
description: Automate release PRs, publishing and GitHub releases with the Chronus GitHub Action.
---

The Chronus GitHub Action automates releases on every push to your base branch:

- While change descriptions are pending, it runs `chronus version` on a dedicated branch (`chronus/release` by default) and opens or updates a **release PR** listing the version bumps.
- Once that PR is merged, it publishes every package whose version is not yet in the registry and creates a **GitHub release** for each one. GitHub creates the matching `<package>@<version>` git tag (or `<policy>@<version>` for [lockstep policies](./version-policies)) on the published commit.

## Setup

The action runs the `chronus-github` CLI from your workspace, so add `@chronus/github` as a dev dependency:

```bash
npm install -D @chronus/chronus @chronus/github
```

Exclude the release branch from changeset verification in `.chronus/config.yaml`, as the release PR consumes change descriptions rather than adding them:

```yaml
verify:
  changesetRequirement:
    excludeBranches:
      - chronus/**
```

Then add a workflow:

```yaml
name: Release

on:
  push:
    branches: [main]

concurrency: ${{ github.workflow }}-${{ github.ref }}

permissions:
  contents: write # Push the release branch and create GitHub releases
  pull-requests: write # Open the release PR
  id-token: write # npm trusted publishing (OIDC)

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v5
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
      - run: npm ci
      - run: npm run build

      - uses: timotheeguerin/chronus@main
        id: chronus
        with:
          access: public

      - if: steps.chronus.outputs.published == 'true'
        run: echo "Published ${{ steps.chronus.outputs.publishedPackages }}"
```

To publish with a token instead of trusted publishing, set `NODE_AUTH_TOKEN` on the action step:

```yaml
- uses: timotheeguerin/chronus@main
  env:
    NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

:::note
The working tree must be clean when the release PR is prepared: make sure build outputs are gitignored. Pull requests opened with the default `GITHUB_TOKEN` do not trigger other workflows, so pass a personal access token or GitHub App token as `github-token` if CI must run on the release PR. Organizations can also block `GITHUB_TOKEN` from creating PRs ("Allow GitHub Actions to create and approve pull requests").
:::

## Inputs

| Input            | Default                  | Description                                                                                                                 |
| ---------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `mode`           | `auto`                   | `auto` publishes, then opens/updates the release PR. `version` only opens/updates the release PR. `publish` only publishes. |
| `cwd`            | `.`                      | Directory of the Chronus workspace.                                                                                         |
| `github-token`   | `${{ github.token }}`    | Token used to push the release branch, open the PR and create releases.                                                     |
| `branch`         | `chronus/release`        | Branch the release PR is pushed to.                                                                                         |
| `base-branch`    | `baseBranch` from config | Branch the release PR targets.                                                                                              |
| `pr-title`       | `Version Packages`       | Title of the release PR.                                                                                                    |
| `pr-body`        |                          | Text shown at the top of the release PR description, above the release plan.                                                |
| `commit-message` | `Version Packages`       | Commit message of the version bump commit.                                                                                  |
| `access`         |                          | Publish access: `public` or `restricted`.                                                                                   |
| `registry`       |                          | Npm registry to publish to.                                                                                                 |
| `engine`         |                          | Engine used to publish: `npm` or `pnpm`.                                                                                    |
| `tag`            |                          | Npm dist-tag to publish with.                                                                                               |

## Outputs

| Output              | Description                                                                      |
| ------------------- | -------------------------------------------------------------------------------- |
| `published`         | `true` if at least one package was published.                                    |
| `publishedPackages` | JSON array of the published packages: `[{ "name": "pkg", "version": "1.0.0" }]`. |
| `hasChangesets`     | `true` if change descriptions are pending.                                       |
| `pullRequestNumber` | Number of the opened or updated release PR.                                      |

## Running outside GitHub Actions

The action is a thin wrapper around `chronus-github release`, which takes the same options as flags:

```bash
GITHUB_TOKEN=... chronus-github release --repo <owner>/<repo> --mode version
```
