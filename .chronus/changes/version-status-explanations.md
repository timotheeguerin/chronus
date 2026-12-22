---
changeKind: feature
packages:
  - "@chronus/chronus"
---

`chronus version` and `chronus status` now explain what they did: how many change descriptions were found, which filters were applied, filter values that match no package or version policy, change descriptions skipped by the filters or targeting non-versioned packages, selected packages that have no change description, and why each package is bumped.
