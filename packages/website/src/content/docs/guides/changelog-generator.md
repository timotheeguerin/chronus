---
title: Changelog Generator
description: Configure and extend how Chronus generates changelogs.
---

Chronus provides an extensible changelog generator system.

## Automatic package metadata

Enable registry comparisons in `.chronus/config.yaml` to automatically include consumer-facing npm manifest changes:

```yaml
changelogMetadata: true
```

When running `chronus changelog` or generating changelogs with `chronus version`, Chronus compares each package being released
with its published `latest` version. **Compatibility** covers engines and platform restrictions. **Dependency changes**
covers runtime, peer, and optional dependency ranges. Development dependencies and lockfile-only changes are excluded.
OS/CPU list reordering does not count as a change. Sections only appear when they have changes to report.

For example:

```markdown
### Compatibility

- Node.js: `>=22` → `>=24`

### Dependency changes

- `undici`: `^6.0.0` → `^7.0.0`
```

These notes do not trigger releases, choose version bumps, or replace authored changesets. They include dependency updates
planned by the release, resolve `workspace:*`, `workspace:^`, and `workspace:~` to their published ranges, and resolve pnpm
default and named catalogs. Workspace aliases and relative workspace dependency paths are not currently supported and
produce an error rather than a misleading note.

The feature is disabled by default, so existing workflows do not gain registry requests. When enabled, it uses the public npm
registry unless the package has `publishConfig.registry`. Override the registry or compare a different dist-tag with:

```yaml
changelogMetadata:
  registry: https://registry.example.com
  tag: next
```

Registry requests use Chronus's registry client, which does not currently load `.npmrc` authentication.
Packages returning HTTP 404 are treated as unpublished and receive no automatic notes. Private packages (`"private": true`)
are skipped without contacting the registry, even when a version policy versions them. Other registry errors, including a
missing dist-tag, stop generation before versioning writes any files. Non-npm ecosystems are unaffected.

Both `basic` and `@chronus/github/changelog` render these notes. Custom changelog generators can accept the optional third
argument to `renderPackageVersion` (a `PackageMetadataChanges` object with `compatibility` and `dependencies` arrays of
Markdown notes) and `renderAggregatedChangelog` (the same objects keyed by package name). Existing generators remain
compatible, but must use this argument to display automatic notes.

## Configuration

In `.chronus/config.yaml`:

```yaml
changelog: "<name>" # without options
changelog: # with options
  - "<name>"
  - opt1: val1
```

## Built-in generators

### `basic` (default)

The default `basic` generator includes every change in a bullet list grouped by change kind.

**Example output:**

> ### Features
>
> - Add new feature A
> - Add new feature B
>
> ### Bug fixes
>
> - Fix bug 1
> - Fix bug 3

### `@chronus/github/changelog`

Enhances changelog entries with GitHub information like the PR number and commit SHA.

**Example output:**

> ### Features
>
> - #236 abcdefg Add new feature A
> - #237 abcdefg Add new feature B
>
> ### Bug fixes
>
> - #286 abcdefg Fix bug 1
> - #216 abcdefg Fix bug 3

To use this generator, install the `@chronus/github` package:

```bash
npm install -D @chronus/github
```

Then update your config:

```yaml
changelog: "@chronus/github/changelog"
```
