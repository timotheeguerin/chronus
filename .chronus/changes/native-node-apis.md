---
changeKind: feature
packages:
  - "@chronus/chronus"
  - "@chronus/github"
  - "@chronus/github-pr-commenter"
---

Replace the `globby` and `micromatch` dependencies with the native Node.js `fs.glob` and `path.matchesGlob` APIs. The packages now require Node.js 22.20 or later.

Glob patterns no longer match or search symbolically linked directories, so changes to a package are detected at its real location. Reference a linked package by its real path. `!` exclusions in `changedFiles` now apply regardless of their position in the list.
