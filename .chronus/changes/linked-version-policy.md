---
changeKind: feature
packages:
  - "@chronus/chronus"
---

Add a `linked` version policy: packages released together from the same group are bumped to the same version (highest change type applied to the highest current version among them) while unchanged packages are left untouched.
