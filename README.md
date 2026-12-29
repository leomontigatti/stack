# stack

What sibling projects on the same stack (TanStack Start on Cloudflare Workers, Vite+, Drizzle)
share, in one place and at one version: exact dependency versions, scripts, lint rules, TypeScript
settings and CI. Each project pins a release of this repository by commit, so a change reaches it
only through a PR of its own.

| Here                               | What it is                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `versions.json`                    | Node, pnpm, the Vite+ overrides and every shared dependency, each exact        |
| `files/`                           | Files copied unchanged to the same path in each project                        |
| `files-ui-sdk/`                    | The component library, copied the same way to each project that lists `@ui-sdk/react` |
| `removed.json`                     | Files once under either folder, which a sync deletes from a project that got them |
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

## The component library

`files-ui-sdk/` holds the shared components, added a group at a time. A project gets all of them when it
lists `@ui-sdk/react`; one it has to keep as its own is an exception in its `stack.json`. Each one:

- **is built on UI SDK** (Apache-2.0), with looks that start from shadcn/ui (MIT) and what the
  projects already decided. Nothing is copied from shadcn.io, whose terms contradict each other. A
  copied part keeps its licence notice;
- **enters after the owner has compared the projects' versions** and picked;
- **has only the variants a project uses**;
- **comes with a test** of what it wires: its names, values, callbacks and keys. A part built from
  UI SDK's core, rather than from one of its components, is also checked with `@ui-sdk/core/testing`,
  and anything with a popup, a layout or motion in a real browser.

A project that takes the library also lists what its components import: `libphonenumber-js`,
`class-variance-authority`, `cn`, `lucide-react` and TanStack Router and Start. The form controls know no form library: each takes a
value and reports the next, and the `Field` around it takes the label and the problem, so a project
binds them to its own forms.

Its look is `src/theme.css`, which a project's own `src/styles.css` imports before anything of its own; the
project lists `tailwindcss`, `tw-animate-css` and `@fontsource-variable/inter` for it.

The project's root renders `<Toaster />` once, and `toast` then works from anywhere. A form in a
`Dialog` calls `useDialogForm` with what it holds, which is what makes closing it, or leaving the page, ask first;
an app that reloads itself, as when the session ends, calls `leaveWithoutAsking` (`src/lib/leaving.ts`) before. A
`DataTable` shows a list's page and reports what is pressed: `useList` keeps that for a list that is in
the browser whole, and one the server searches or pages keeps its own.

`@ui-sdk/core` and `@ui-sdk/react` move together, by hand: they are a beta, where any version can
break, and `bump.mjs` leaves a prerelease alone. A project that takes them also copies their guide for agents:
`DISABLE_TELEMETRY=1 pnpm exec skills add ./node_modules/@ui-sdk/core -s ui-sdk -a codex -a claude-code -y`.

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
   A released file that leaves `files/` or `files-ui-sdk/` goes into `removed.json`, with its folder;
   a test fails without it.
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
