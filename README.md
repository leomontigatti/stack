# stack

What sibling projects on the same stack (TanStack Start on Cloudflare Workers, Vite+, Drizzle)
share, in one place and at one version: exact dependency versions, scripts, lint rules, TypeScript
settings and CI. Each project pins a release of this repository by commit, so a change reaches it
only through a PR of its own.

| Here                               | What it is                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `versions.json`                    | Node, pnpm, the Vite+ overrides and every shared dependency, each exact        |
| `files/`                           | Files copied unchanged to the same path in each project                        |
| `removed.json`                     | Files once under `files/`, which a sync deletes from a project                 |
| `.github/workflows/project-*.yml`  | The CI each project calls                                                      |
| `sync.mjs`                         | Brings a project in step, or lists where it differs (`--check`)                |
| `bump.mjs`                         | Moves `versions.json` to the newest releases inside each major, three days old |
| `workflows/weekly-update.ts`       | The weekly run that does it, here and then in each project ([how](docs/weekly-update.md)) |

A project uses only the dependencies it lists: `versions.json` sets their version, never adds one.

## In a project

```sh
pnpm check:stack                 # does it match the release it pins? CI runs this first
pnpm stack:sync --to v0.2.0      # move to a release: the pins, the versions and the files
pnpm install
```

Both run `scripts/stack.mjs`, itself a shared file. The pin is the commit in
`uses: leomontigatti/stack/…@<commit>`, so there is no second one to keep in step.

## Exceptions

A project that has to differ says so in its `stack.json`, with the reason:

```json
{
  "versions": { "@cloudflare/vitest-plugin": "1.13 fails a test here; the issue that tracks it" },
  "files": { "scripts/test-lock.sh": "why this project keeps its own" }
}
```

The check fails on an exception with no reason, and on one that no longer excepts anything.

## What a project tells the shared checks

`scripts/checks.json` is the project's own. It says where the migrations are, and what each check
leaves out here, with the reason; `files/scripts/check-settings.ts` describes every key, and a key it
does not know fails the check:

```json
{
  "migrations": [
    { "directory": "src/organization/migrations", "generate": "pnpm organization:generate" }
  ],
  "commentLanguage": { "notSpanish": { "personal": "an English word too" } },
  "fileTokens": { "exemptSources": { "src/components/ui": "shadcn's components, copied in whole" } }
}
```

`scripts/type-assertion-allowlist.json` is the project's too: `pnpm check:type-assertions --write`
writes it from the tree, and `vite.config.ts` builds the lint override from it.

`vite.config.ts` spreads the shared lint settings (`files/scripts/lint-rules.ts`): `sharedRules` into its
rules, and an override each for `testRules` and `untypedRules`. It loads the plugins `scripts/oxlint-object-plugin.mjs`
and `scripts/oxlint-tests-plugin.mjs`, and turns on itself what needs the project's own files:

- `tests/mock-only-boundaries`, for the test code and `src/test-support/`, with the `modules` that own its system
  boundaries: the only ones a test mocks.
- `uiRules` over the whole tree, with `copiedUiRules` over `copiedUiFiles` and `ruleSourceRules` over
  `ruleSourceFiles`. They need the `ui` plugin: `scripts/oxlint-ui-rules.mjs` itself, or a project's own that
  spreads its `sharedUiRules`.
- `tests/no-bare-goto`, for `tests/e2e/`. A page there loads through `visit` (`tests/e2e/visit.test-support.ts`), which waits
  for the `HydrationMark` that each top-level route draws.

It also starts its app plugins with `productionBuild()` (`files/scripts/production-build.ts`), which
refuses a build that `NODE_ENV` would turn into a development one.

`docs/agents/dependencies.md` is the project's own as well: what the shared
`docs/agents/dependency-updates.md` leaves to it, under `## Kept for the owner` and, when it has any,
`## PRs of their own`.

How the interface looks and behaves is shared too, in `files/docs/agents/ui-guide.md` and `ui-forms.md`.
`docs/agents/style-guide.md` is the project's own: the component that plays each part they name, its
own names, and where it differs, each with the reason. The project's `AGENTS.md` routes any UI work to
all three.

## Heavy commands take turns

`files/scripts/test-lock.sh` runs a command under one lock for the whole machine, shared by every
project, and starts it only with enough memory free (`min_available_kb`, there alone). It waits 15 minutes
in all, then exits 75 with the command not run. In CI it runs the command at once, as it does inside a
command that already holds the lock. A signal that ends it (TERM, Ctrl-C) reaches all the command started
once, whether it was sent to the script alone or to its process group, and the lock is held until that
ends; after a Ctrl-C it does not wait for a process that ignores Ctrl-C. SIGKILL to the script alone
frees the lock with the command still running. In the project's `package.json`:

```json
{
  "build": "sh scripts/test-lock.sh vp build",
  "test:unit": "sh scripts/test-lock.sh vp test --run --project unit",
  "test:workers": "sh scripts/test-lock.sh vp test --run --project workers",
  "test:e2e": "playwright install --only-shell chromium && sh scripts/test-lock.sh pnpm test:e2e:run",
  "test:e2e:run": "vp build --mode e2e && playwright test"
}
```

`test:e2e` takes the lock once, over its build and its tests: with one lock each, a `pnpm build` queued
in the same checkout would run between them and replace the build under test. Its second script keeps
`pnpm test:e2e <spec>` working, since pnpm adds the arguments at the end.

## Changing it

1. Edit here, or run `node bump.mjs` for the versions, which the weekly run does
   ([weekly-update.md](docs/weekly-update.md)). The tools pinned in `project-ci.yml` (gitleaks,
   zizmor, actionlint: version and checksum together) move by hand, to releases at least three days
   old, and so does a major.
   A released file that leaves `files/` goes into `removed.json`; a test fails without it.
2. `node --test 'test/*.test.mjs'`.
3. Try it in a project before releasing: `STACK_DIR=<this checkout> pnpm stack:sync`, then
   `pnpm install` and that project's own checks. The shared files' tests run there.
4. Merge, then release (`gh release create v<major>.<minor>.<patch>`). A shared version that moves by
   a major (on `0.x`, by a minor) gets a release of its own, whose number moves by a major too, and
   routine bumps get one that changes `versions.json` alone: that is the kind a project's weekly
   update may merge without its owner. Then `pnpm stack:sync --to <tag>` in each project.

## Adding a project

Copy `files/scripts/stack.mjs`, `.github/workflows/` and the `package.json` scripts from a sibling
project, write its `scripts/checks.json`, run `pnpm stack:sync --to <latest release>`, and settle what
`pnpm check:stack` still lists.
Settings every worktree's `.env.local` starts with, beyond its port, go in a committed `worktree.env`.
The project's own checks go in the `extra-checks` input of `project-ci.yml`, which runs them with
`AGENT_WORKFLOW_DIR` set. The CI calls these scripts by name: `check`, `check:worker-types`,
`check:migrations`, `check:comment-language`, `check:file-tokens`, `check:type-assertions`,
`check:labels`, `check:dependency-audit`, `check:fallow`, `check:dupes`, `test:unit`,
`test:workers`, `build` and `test:e2e`.
