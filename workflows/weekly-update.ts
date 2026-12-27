// The weekly update of stack, of every project that follows it and of those that keep their own
// versions, as one T3 Labs workflow.
// Linked at ~/.t3/workflows/weekly-update.ts. The procedures are docs/weekly-update.md here and, in
// each project, docs/agents/dependency-updates.md: this file only orders their steps and
// checkpoints them.
//
// Why `every("1 hour")` and not `daily`: `daily` skips a slot missed by more than 10 minutes, so a
// sleeping laptop loses the week. The `claim` step lets one tick a week through, the first from
// Wednesday 09:00 on, and `skip` keeps the other ticks out of run lists.

import { homedir } from "node:os";

const { workflow, step, agent, skip, title, tags, every, store, pullRequests, Tick } = T3;

const HOME = homedir();
const STACK = `${HOME}/.t3/projects/stack`;
// Projects that follow stack: its bump is tried in each before its release.
const PROJECTS = ["ringmaster", "clockwerk", "mirana"];
// Projects that keep their own versions, by a dependency-updates.md of their own.
const OWN_VERSIONS = ["underthing"];
const STACK_DOC = "docs/weekly-update.md";
const DOC = "docs/agents/dependency-updates.md";
const UNATTENDED =
  "This run is unattended: there is no user to ask, so make every call yourself. " +
  "When you are done, submit your result with t3_submit_output.";
const WAITING = "While you wait on checks or review, end your turn without submitting a result. ";

// The ISO week ("2026-W52") a week's run is claimed under.
const claimed = store.entry("weekly-update/claimed-week", Schema.String);

const StackBump = Schema.Struct({
  prUrl: Schema.NullOr(Schema.String),
  moved: Schema.Array(Schema.String),
  leftOut: Schema.Array(Schema.String),
  waiting: Schema.Array(Schema.String),
});
const StackBabysat = Schema.Struct({
  merged: Schema.Boolean,
  release: Schema.NullOr(Schema.String),
  note: Schema.String,
});
const Update = Schema.Struct({
  prUrl: Schema.NullOr(Schema.String),
  moved: Schema.Array(Schema.String),
  heldBack: Schema.Array(Schema.String),
  auditFindings: Schema.Array(Schema.String),
  stackRelease: Schema.NullOr(Schema.String),
  ownPrs: Schema.Array(Schema.Struct({ package: Schema.String, version: Schema.String })),
  majors: Schema.Array(
    Schema.Struct({
      package: Schema.String,
      version: Schema.String,
      issueUrl: Schema.String,
      hasOpenPr: Schema.Boolean,
    }),
  ),
});
const Opened = Schema.Struct({ prUrl: Schema.NullOr(Schema.String), note: Schema.String });
const Babysat = Schema.Struct({ merged: Schema.Boolean, ready: Schema.Boolean, note: Schema.String });

type ForOwner = { what: string; prUrl: string | null; ready: boolean; note: string };
type Merged = { what: string; prUrl: string; note: string };

// Local-time ISO week and whether its slot (Wednesday 09:00) has passed. The days are counted in
// UTC, so a daylight-saving change cannot put two Mondays in one week.
const weekOf = (now: number) => {
  const at = new Date(now);
  const day = at.getDay() === 0 ? 7 : at.getDay(); // Monday 1 … Sunday 7
  const thursday = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate() + 4 - day);
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.ceil(((thursday - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return {
    week: `${year}-W${String(week).padStart(2, "0")}`,
    due: day > 3 || (day === 3 && at.getHours() >= 9),
  };
};

const worktreeOf = (project: string) => ({
  project,
  workspace: { type: "worktree", baseRef: "origin/main", startFromOrigin: true } as const,
  runtimeMode: "full-access" as const,
});

// GitHub decides whether a PR merged, whatever its agent reports: what branches next must start
// after it.
const isMerged = (name: string, project: string, url: string, reported: boolean) =>
  Effect.map(
    pullRequests.wait(name, { project, url }, { until: "merged", timeout: reported ? "15 minutes" : "2 minutes" }),
    (shown) => Option.isSome(shown) && shown.value.state === "merged",
  );

const updateStack = Effect.fn(function* (week: string) {
  const projects = PROJECTS.map((name) => `${HOME}/.t3/projects/${name}`).join(", ");
  const bump = yield* agent.try("stack", {
    ...worktreeOf(STACK),
    title: `shared versions ${week}`,
    timeout: "6 hours",
    returns: StackBump,
    brief:
      `Bump the shared versions by ${STACK_DOC} § The week's release, every step, and stop once the PR ` +
      `is open: do not babysit, merge or release it; a later step does. The projects are ${projects}. ` +
      `Return prUrl (null when nothing moved), moved (each "<name> <from> → <to>"), leftOut (each ` +
      `version step 3 left out, with what breaks and its issue), and waiting (each major, tool and ` +
      `Dependabot PR of step 5, with its URL). ${UNATTENDED}`,
  });
  if (bump.outcome !== "done") return { moved: [], leftOut: [], waiting: [], release: null, note: `agent failed: ${bump.reason}` };
  const { prUrl, ...found } = bump.value;
  if (prUrl === null) return { ...found, prUrl, release: null, note: "nothing moved" };

  const babysat = yield* agent.try("stack-babysit", {
    thread: bump.thread,
    timeout: "4 hours",
    quiet: "45 minutes",
    returns: StackBabysat,
    brief:
      `See ${prUrl} through CI and review by the babysit-pr skill. Then merge and release it when every ` +
      `line of ${STACK_DOC} § Merging and releasing it holds: check each one. Otherwise leave it ready ` +
      `for the owner. ${WAITING}Submit { merged, release, note }: release is the tag you made, or null; ` +
      `note says which line fails, or what blocks the merge or the release. ${UNATTENDED}`,
  });
  return babysat.outcome === "done"
    ? { ...found, prUrl, ...babysat.value }
    : { ...found, prUrl, merged: null, release: null, note: `babysit failed: ${babysat.reason}` };
});

const updateProject = Effect.fn(function* (name: string, week: string) {
  const project = `${HOME}/.t3/projects/${name}`;
  const forOwner: Array<ForOwner> = [];
  const merged: Array<Merged> = [];

  // § The week's PR.
  const update = yield* agent.try(`${name}-update`, {
    ...worktreeOf(project),
    title: `deps ${week}`,
    timeout: "3 hours",
    returns: Update,
    brief:
      `Update this project's dependencies by ${DOC} § The week's PR, every step, and stop once the PR ` +
      `is open: do not babysit or merge it, and open none of the other PRs; later steps do that. ` +
      `Return prUrl (null when nothing differs from origin/main), moved (each "<name> <from> → <to>"), ` +
      `heldBack (each package and pin held back, with why and its issue, and each one an open PR already ` +
      `moves, stack included, with that PR's URL), auditFindings, stackRelease (a release of ` +
      `stack left waiting for its own PR, or null, also when an open PR moves to it), ownPrs (each package ` +
      `found waiting for a PR of its own; packages that move together are one entry), and majors: ` +
      `every other major waiting, with its issue URL and whether that issue already links an open ` +
      `PR. ${UNATTENDED}`,
  });
  if (update.outcome !== "done") {
    forOwner.push({ what: "the week's PR", prUrl: null, ready: false, note: `agent failed: ${update.reason}` });
    return { project: name, moved: [], heldBack: [], auditFindings: [], merged, forOwner };
  }
  const { prUrl: weekPr, moved, heldBack, auditFindings, stackRelease, ownPrs, majors } = update.value;
  const found = { project: name, moved, heldBack, auditFindings, merged, forOwner };
  // Listed only: an earlier run's agent may have failed before it reported that PR.
  for (const major of majors.filter(({ hasOpenPr }) => hasOpenPr)) {
    const note = `an earlier run's PR is still open, linked from ${major.issueUrl}`;
    forOwner.push({ what: `${major.package} ${major.version}`, prUrl: null, ready: false, note });
  }

  // Brings a PR to its merge, or to ready for the owner. True when GitHub shows it merged.
  const settle = Effect.fn(function* (
    pr: { step: string; what: string; prUrl: string; note: string; thread: typeof update.thread },
    how: string,
  ) {
    const babysat = yield* agent.try(`${pr.step}-babysit`, {
      thread: pr.thread,
      timeout: "4 hours",
      quiet: "45 minutes",
      returns: Babysat,
      brief:
        `See ${pr.prUrl} through CI and review by the babysit-pr skill until it is ready to merge. ${how} ` +
        `${WAITING}Submit { merged, ready, note }: merged true only once the PR shows as merged; ready ` +
        `true when it is left ready for the owner; note says why it was left, or what blocks it. ${UNATTENDED}`,
    });
    const done = babysat.outcome === "done";
    const reported = done && babysat.value.merged;
    const outcome = done ? babysat.value.note : `babysit failed: ${babysat.reason}`;
    const entry = { what: pr.what, prUrl: pr.prUrl, note: [pr.note, outcome].filter(Boolean).join(" · ") };
    if (yield* isMerged(`${pr.step}-merged`, project, pr.prUrl, reported)) {
      merged.push(entry);
      return true;
    }
    const doubt = reported ? " · reported merged, but GitHub does not show it" : "";
    forOwner.push({ ...entry, ready: done && babysat.value.ready, note: `${entry.note}${doubt}` });
    return false;
  });

  if (weekPr !== null) {
    const landed = yield* settle(
      { step: name, what: "the week's PR", prUrl: weekPr, note: "", thread: update.thread },
      `Merge it once it meets every condition of the shared merge grant AGENTS.md names and every limit ` +
        `${DOC} § The week's PR puts on it; one that fails a line stays ready for the owner.`,
    );
    // Every PR below branches from the week's `main`.
    if (!landed) {
      const later = [
        ...(stackRelease === null ? [] : [`stack ${stackRelease}`]),
        ...ownPrs.map((own) => `${own.package} ${own.version}`),
        ...majors.filter(({ hasOpenPr }) => !hasOpenPr).map((major) => `${major.package} ${major.version}`),
      ];
      const note = "not started: the week's PR did not merge";
      forOwner.push(...later.map((what) => ({ what, prUrl: null, ready: false, note })));
      return found;
    }
  }

  // The rest, one at a time: each validates the whole tree, and a merged one should be on `main`
  // before the next branches. One that fails does not stop the next.
  const slug = (text: string) => text.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const leave = "Leave it there: this merge is the owner's, always.";
  const queue = [
    ...(stackRelease === null
      ? []
      : [
          {
            step: `${name}-stack`,
            what: `stack ${stackRelease}`,
            open: `Move stack to ${stackRelease} by ${DOC} § stack's PR.`,
            how: leave,
          },
        ]),
    ...ownPrs.map((own) => ({
      step: `${name}-own-${slug(own.package)}`,
      what: `${own.package} ${own.version}`,
      open: `Move ${own.package} to ${own.version} by docs/agents/dependencies.md § PRs of their own.`,
      how: leave,
    })),
    ...majors
      .filter(({ hasOpenPr }) => !hasOpenPr)
      .map((major) => ({
        step: `${name}-major-${slug(major.package)}`,
        what: `${major.package} ${major.version}`,
        open:
          `Bump ${major.package} to its new major by ${DOC} § A major's PR, for this one package only ` +
          `(issue: ${major.issueUrl}).`,
        how:
          `Then merge it when the shared merge grant AGENTS.md names allows: read its lines for a major's ` +
          `own PR and its conditions, and ${DOC} § Kept for the owner, and check each one. Otherwise ` +
          `leave it ready for the owner, and say which line it fails.`,
      })),
  ];
  for (const { step: at, what, open, how } of queue) {
    const opened = yield* agent.try(at, {
      ...worktreeOf(project),
      title: `deps ${what}`,
      timeout: "3 hours",
      returns: Opened,
      brief:
        `${open} Open its PR, or, when the tree cannot pass, leave what the section asks for and open ` +
        `none. Do not babysit or merge it yet: a later step does. Return { prUrl (null if none), note: ` +
        `one line on what it touched, or why there is no PR }. ${UNATTENDED}`,
    });
    if (opened.outcome !== "done") {
      forOwner.push({ what, prUrl: null, ready: false, note: `agent failed: ${opened.reason}` });
    } else if (opened.value.prUrl === null) {
      forOwner.push({ what, prUrl: null, ready: false, note: opened.value.note });
    } else {
      const { prUrl, note } = opened.value;
      yield* settle({ step: at, what, prUrl, note, thread: opened.thread }, how);
    }
  }
  return found;
});

workflow(
  "weekly-update",
  { version: 1, payload: Tick, triggers: [every("1 hour")], concurrency: 1 },
  Effect.fn(function* () {
    // Claims the week, atomically, so a paused run is not started again next hour.
    const claim = yield* step(
      "claim",
      { returns: Schema.Struct({ week: Schema.String, mine: Schema.Boolean }) },
      Effect.gen(function* () {
        // The clock, not the tick's `scheduledAt`: a tick caught up on after a sleep carries the
        // hour it was due, which can lie in the week before.
        const { week, due } = weekOf(Date.now());
        if (!due) return { week, mine: false };
        return yield* store.transaction(
          Effect.gen(function* () {
            const current = yield* claimed.get;
            if (Option.isSome(current) && current.value === week) return { week, mine: false };
            yield* claimed.set(week);
            return { week, mine: true };
          }),
        );
      }),
    );
    if (!claim.mine) return yield* skip(`not due, or ${claim.week} already claimed`);

    yield* title(`weekly update ${claim.week}`);
    yield* tags(["deps"]);

    // stack first, so every project takes the same release in the same run.
    const stack = yield* updateStack(claim.week);
    const projects = [];
    for (const name of [...PROJECTS, ...OWN_VERSIONS]) projects.push(yield* updateProject(name, claim.week));
    return { week: claim.week, stack, projects };
  }),
);
