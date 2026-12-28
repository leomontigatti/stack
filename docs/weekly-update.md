# The weekly update

One T3 Labs workflow, [`workflows/weekly-update.ts`](../workflows/weekly-update.ts), moves stack and
then every project that follows it, so all of them get the same versions in the same week. Last come the
projects that keep their own versions, each by a `docs/agents/dependency-updates.md` of its own. This file
is its procedure for stack; each project's is the shared `docs/agents/dependency-updates.md`
([source](../files/docs/agents/dependency-updates.md)).

## The week's release

A **major** is a higher first number, or, on `0.x`, a higher second one. The **projects** are the ones
the workflow lists in `PROJECTS`; their main checkouts are `~/.t3/projects/<name>`.

1. **Bump**: from `origin/main`, `node bump.mjs`. It moves `versions.json` inside each major, to
   releases at least three days old, and prints what moved and which majors wait. A package pinned to
   a prerelease (UI SDK) stays, for the owner to move by hand. When an override
   moved by a major (Vite+ can bring a new Vite), put `vite-plus` and the overrides back, and list it
   with the majors. Nothing moved: go to step 5.
2. **Try it in each project**, one at a time, since the suites are heavy and share ports. Make a
   worktree of your own (`git -C ~/.t3/projects/<name> fetch origin`, then
   `git -C ~/.t3/projects/<name> worktree add --detach <new directory> origin/main`). In it, run
   `STACK_DIR=<this checkout> pnpm stack:sync`, `pnpm install` and `pnpm types:generate`, then every
   command of the project's `docs/agents/dependency-updates.md` § Every PR of a run, "Validate the
   whole tree", with `STACK_DIR` set for `check:stack` and with `pnpm test:e2e` run here and with
   nothing beside it. A failure that `origin/main` shows too is not the bump's: say so in the PR.
   Remove the worktree when you are done.
   A project not yet on the release before this one is tried the same way, and so gets both.
3. **Leave out what breaks a project.** Find the package, put its old version back in
   `versions.json` (the overrides with `vite-plus`), and try again. Open an issue here for it, or
   comment on the open one, with the project, what breaks and where. Next week's bump tries it
   again: nothing else holds it back.
4. **Open the PR**, titled `build(deps): update the shared versions for the week of <date>`, with
   what moved (from, to), what was left out and its issue, and the result of each command in each
   project. Review by the tier `review.py tier` prints, as the `implement` skill's step 5 says. An
   earlier week's PR still open is replaced: close it with a comment linking the new one.
5. **List what waits**, whether or not a PR opened:
   - each shared **major** `bump.mjs` prints that no open issue here tracks gets one, titled
     `Update <package> to <version>`: its release notes read against every project, and for each
     breaking change where it touches one (`file:line`) or that none is touched;
   - a newer gitleaks, zizmor or actionlint (`project-ci.yml`, `ci.yml`), three days old, and each
     open Dependabot PR: name them in the result.
   Both are the owner's to start: a major is a release of its own, and a tool is a workflow's edit.

### Merging and releasing it

The agent merges the week's PR and releases it, without asking, when every line holds. One that
fails leaves the PR ready for the owner, and the agent says which:

- `git diff origin/main...HEAD` changes `versions.json` alone, and in it no version by a major: a
  dependency, an override, Node or pnpm;
- the last try of step 3 passed in every project, on the versions in the PR;
- every check on the head commit passed, the review left no open finding or **ask**, and it merges
  clean (`gh pr merge <n> --squash --match-head-commit <head sha>`);
- `git diff <newest release> origin/main` is empty before the merge: nothing the owner merged waits
  for a release.

Once merged, `git diff <the PR's head sha> <the merge commit>` is empty when the merge holds what the
projects were tried with, and nothing the owner merged in between. Then
`gh release create v<next patch> --target <the merge commit's full sha>`, its notes what moved.
Otherwise the release is the owner's: say what else it would carry. A release that fails is the
owner's too, and the result says that the PR merged without one. The projects take the release in the
same run, each through its own week's PR and CI.

## The workflow

- **Where**: linked, not copied, on the owner's laptop, with T3's Labs → Workflows on and stack added
  to T3 as a project: `ln -s ~/.t3/projects/stack/workflows/weekly-update.ts ~/.t3/workflows/`. A
  merged change takes effect once that checkout is updated: `git -C ~/.t3/projects/stack pull --ff-only`.
- **When**: it ticks every hour while the laptop and T3 are up, and the first tick from Wednesday
  09:00 local time through Sunday claims the ISO week, under the store key `weekly-update/claimed-week`. A
  `daily` trigger would skip a slot missed by more than ten minutes. A week missed whole is caught up
  by the next, since every run moves to the newest versions.
- **Order**: `stack` opens the week's PR here, and `stack-babysit` merges and releases it. Then the
  projects, one after another, each with steps named after it: `<project>-update` opens its week's PR
  and `<project>-babysit` merges it; `<project>-stack`, `<project>-own-<package>` and
  `<project>-major-<package>` each open a PR in a worktree of its own, brought to ready, and merged
  for a major the shared merge grant allows. A merge an agent reports is confirmed on GitHub before
  the next branches from it. What fails in stack or in one project is reported and stops no other;
  a project whose week's PR does not merge gets no other PR that week, since those branch from it.
- **Result**: per project, what moved, what was held back, the audit's findings, what merged and
  what waits for the owner. `t3 workflow list`, then `t3 workflow show <run>`.
- **A project off stack** joins by its name in `OWN_VERSIONS`, once its own
  `docs/agents/dependency-updates.md` has the sections the workflow's briefs name: § The week's PR,
  § A major's PR and § Kept for the owner.
- **A new project** on stack joins by its name in `PROJECTS`, once it follows a release of stack and has a
  `docs/agents/dependencies.md`.
