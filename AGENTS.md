# stack: guide for coding agents

[README.md](README.md) says what this repository holds and how to change it.

- **This repository is public**, and so is what it copies into. Name no client, person or phone number.
- **A shared file is generic**: nothing in `files/` names a project or reads a file only one has.
  A rule or script only one project needs stays in that project.
- **Merging and releasing are the owner's**, with one exception: the weekly run merges and releases
  its own bump of `versions.json` when every line of
  [weekly-update.md](docs/weekly-update.md#merging-and-releasing-it) holds. A project moves to a
  release through its own PR.
- **Implementing** (a feature, a fix, any code change): use the `implement` skill before editing.
