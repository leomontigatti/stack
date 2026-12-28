import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { newestAllowed, waitingMajor } from "../bump.mjs";

const sync = fileURLToPath(new URL("../sync.mjs", import.meta.url));
const versions = JSON.parse(readFileSync(new URL("../versions.json", import.meta.url), "utf8"));
let project = "";

const write = (file, content) => writeFileSync(path.join(project, file), content);
const read = (file) => readFileSync(path.join(project, file), "utf8");
const run = (...flags) => spawnSync(process.execPath, [sync, project, ...flags], { encoding: "utf8" });

beforeEach(() => {
  project = mkdtempSync(path.join(tmpdir(), "stack-test-"));
  write(
    "package.json",
    JSON.stringify({ dependencies: { react: "^18.0.0", "only-here": "^1.0.0" }, engines: { node: "^20.0.0" } }),
  );
  write(
    "pnpm-workspace.yaml",
    "# why\noverrides:\n  vite@*: old\n  # kept\n  vitest@*: 1.0.0\n  ws@>=8: ^8.1.0\n",
  );
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

test("a check lists what differs and changes nothing", () => {
  const before = read("package.json");
  const { status, stderr } = run("--check");
  assert.equal(status, 1);
  assert.match(stderr, /package\.json: react is \^18\.0\.0/);
  assert.match(stderr, /scripts\/stack\.mjs: it is missing/);
  assert.equal(read("package.json"), before);
});

test("a sync brings a project in step and leaves its own entries alone", () => {
  assert.equal(run().status, 0);
  const manifest = JSON.parse(read("package.json"));
  assert.deepEqual(manifest.dependencies, { react: versions.dependencies.react, "only-here": "^1.0.0" });
  const workspace = read("pnpm-workspace.yaml");
  assert.ok(workspace.includes(`vite@*: ${versions.overrides["vite@*"]}\n  # kept\n`));
  assert.ok(workspace.startsWith("# why\n") && workspace.endsWith("ws@>=8: ^8.1.0\n"));
  assert.equal(run("--check").status, 0);
});

test("the component library goes only to a project that has UI SDK", () => {
  const button = "src/components/ui/button.tsx";
  run();
  assert.equal(existsSync(path.join(project, button)), false);

  const manifest = JSON.parse(read("package.json"));
  write("package.json", JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, "@ui-sdk/react": "0.0.1" } }));
  assert.match(run("--check").stderr, /src\/components\/ui\/button\.tsx: it is missing/);
  assert.equal(run().status, 0);
  assert.equal(existsSync(path.join(project, button)), true);
  assert.equal(run("--check").status, 0);
});

test("an edited shared file fails the check", () => {
  run();
  write("scripts/test-lock.sh", "echo mine\n");
  const { status, stderr } = run("--check");
  assert.equal(status, 1);
  assert.match(stderr, /scripts\/test-lock\.sh: it differs/);
});

test("an exception with a reason holds a version and a file", () => {
  run();
  write("stack.json", JSON.stringify({ versions: { react: "18 until the port" }, files: { "scripts/test-lock.sh": "own lock" } }));
  write("package.json", read("package.json").replace(/"react": "[^"]+"/, '"react": "18.0.0"'));
  write("scripts/test-lock.sh", "echo mine\n");
  assert.equal(run("--check").status, 0);
  run();
  assert.match(read("package.json"), /"react": "18\.0\.0"/);
  assert.equal(read("scripts/test-lock.sh"), "echo mine\n");
});

test("an exception with no reason, or that excepts nothing, fails the check", () => {
  run();
  write("stack.json", JSON.stringify({ versions: { react: "", "left-pad": "gone", "vitest@*": "a reason" } }));
  const { status, stderr } = run("--check");
  assert.equal(status, 1);
  assert.match(stderr, /react.*gives no reason/);
  assert.match(stderr, /react matches stack again/);
  assert.match(stderr, /vitest@\* matches stack again/);
  assert.match(stderr, /left-pad is no shared version/);
});

test("a missing override is reported, never guessed at", () => {
  write("pnpm-workspace.yaml", "overrides:\n  vite@*: old\n");
  const { status, stderr } = run();
  assert.equal(status, 1);
  assert.match(stderr, /add `vitest@\*/);
  // Refused whole: nothing half-synced is left behind.
  assert.match(read("package.json"), /"react":"\^18\.0\.0"/);
  assert.equal(existsSync(path.join(project, "scripts")), false);
});

test("comments beside the overrides are kept, and are no part of a version", () => {
  write("pnpm-workspace.yaml", `overrides: # shared\n  vite@*: old # why # really\n  vitest@*: ${versions.overrides["vitest@*"]} # pin\n`);
  assert.equal(run().status, 0);
  assert.equal(
    read("pnpm-workspace.yaml"),
    `overrides: # shared\n  vite@*: ${versions.overrides["vite@*"]} # why # really\n  vitest@*: ${versions.overrides["vitest@*"]} # pin\n`,
  );
  write("stack.json", JSON.stringify({ versions: { "vitest@*": "a reason" } }));
  assert.match(run("--check").stderr, /vitest@\* matches stack again/);
});

test("an override counts only under `overrides`", () => {
  run();
  write("pnpm-workspace.yaml", read("pnpm-workspace.yaml").replace("overrides:", "overrides: {}\ncatalog:"));
  const { status, stderr } = run("--check");
  assert.equal(status, 1);
  assert.match(stderr, /add `vite@\*/);
});

for (const [name, other, message] of [
  ["two commits, one quoted", `${"b".repeat(40)}"`, /pin 2 commits/],
  ["a commit and a tag", "v0.1.0", /v0\.1\.0, which is no commit/],
]) {
  test(`workflows that pin ${name} fail the project's check`, () => {
    run();
    mkdirSync(path.join(project, ".github/workflows"), { recursive: true });
    const uses = (ref) => `    uses: ${ref.endsWith('"') ? '"' : ""}leomontigatti/stack/.github/workflows/x.yml@${ref}\n`;
    write(".github/workflows/a.yml", uses("a".repeat(40)));
    write(".github/workflows/b.yml", uses(other));
    const { status, stderr } = spawnSync(process.execPath, ["scripts/stack.mjs", "--check"], {
      cwd: project,
      encoding: "utf8",
      env: { ...process.env, STACK_DIR: "" },
    });
    assert.notEqual(status, 0);
    assert.match(stderr, message);
  });
}

test("a bump stays in the major, on 0.x in the minor, and waits three days", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const old = "2026-01-01T00:00:00Z";
  const times = { "1.2.0": old, "1.10.0": old, "1.11.0": "2026-01-08T00:00:00Z", "2.0.0": old, "1.12.0-beta.1": old };
  assert.equal(newestAllowed("1.2.0", times, now), "1.10.0");
  assert.equal(newestAllowed("0.3.1", { "0.3.1": old, "0.3.2": old, "0.4.0": old }, now), "0.3.2");
});

test("a bump leaves an unpublished version for the newest one npm still has", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const old = "2026-01-01T00:00:00Z";
  assert.equal(newestAllowed("1.3.0", { "1.1.0": old, "1.2.0": old }, now), "1.2.0");
  assert.equal(newestAllowed("1.3.0", { "2.0.0": old }, now), undefined);
});

test("a major waits once it is three days old, on 0.x a minor, and an older line never does", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  const old = "2026-01-01T00:00:00Z";
  assert.equal(waitingMajor("1.2.0", "2.0.0", { "2.0.0": old }, now), "2.0.0");
  assert.equal(waitingMajor("1.2.0", "2.0.0", { "2.0.0": "2026-01-08T00:00:00Z" }, now), undefined);
  assert.equal(waitingMajor("0.3.1", "0.4.0", { "0.4.0": old }, now), "0.4.0");
  assert.equal(waitingMajor("1.2.0", "1.10.0", { "1.10.0": old }, now), undefined);
  assert.equal(waitingMajor("2.0.0", "1.9.0", { "1.9.0": old }, now), undefined);
});

test("a check refuses a release to move to", () => {
  const script = fileURLToPath(new URL("../files/scripts/stack.mjs", import.meta.url));
  const { status, stderr } = spawnSync(process.execPath, [script, "--check", "--to", "v0.1.0"], {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, STACK_DIR: fileURLToPath(new URL("..", import.meta.url)) },
  });
  assert.equal(status, 1);
  assert.match(stderr, /takes no --to/);
});

test("a file stack stopped sharing is reported, then removed, unless the project keeps it with a reason", () => {
  const stack = mkdtempSync(path.join(tmpdir(), "stack-copy-"));
  try {
    for (const entry of ["sync.mjs", "versions.json", "files", "files-ui-sdk"]) {
      cpSync(fileURLToPath(new URL(`../${entry}`, import.meta.url)), path.join(stack, entry), { recursive: true });
    }
    writeFileSync(path.join(stack, "removed.json"), JSON.stringify(["files/scripts/gone.ts", "files/scripts/kept.ts", "files-ui-sdk/scripts/widget.tsx"]));
    const from = (...flags) =>
      spawnSync(process.execPath, [path.join(stack, "sync.mjs"), project, ...flags], { encoding: "utf8" });
    assert.equal(from().status, 0);
    write("scripts/gone.ts", "old");
    write("scripts/kept.ts", "old");
    write("scripts/widget.tsx", "a project without UI SDK never got this one: it is its own");
    write("stack.json", JSON.stringify({ files: { "scripts/kept.ts": "a reason" } }));

    const { status, stderr } = from("--check");
    assert.equal(status, 1);
    assert.match(stderr, /scripts\/gone\.ts: stack no longer shares it/);
    assert.doesNotMatch(stderr, /kept/);
    assert.equal(existsSync(path.join(project, "scripts/gone.ts")), true);

    assert.equal(from().status, 0);
    assert.equal(existsSync(path.join(project, "scripts/gone.ts")), false);
    assert.equal(existsSync(path.join(project, "scripts/kept.ts")), true);
    assert.equal(from("--check").status, 0);

    const manifest = JSON.parse(read("package.json"));
    write("package.json", JSON.stringify({ ...manifest, dependencies: { ...manifest.dependencies, "@ui-sdk/react": versions.dependencies["@ui-sdk/react"] } }));
    assert.equal(existsSync(path.join(project, "scripts/widget.tsx")), true);
    assert.equal(from().status, 0);
    assert.equal(existsSync(path.join(project, "scripts/widget.tsx")), false);

    rmSync(path.join(project, "scripts/kept.ts"));
    assert.match(from("--check").stderr, /scripts\/kept\.ts is no shared file: drop its exception/);
  } finally {
    rmSync(stack, { recursive: true, force: true });
  }
});

test("removed.json names the files a release shared and stack no longer has, and no other", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const git = (...args) => {
    const { status, stdout, stderr } = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    return stdout.split("\n").filter((line) => line !== "");
  };
  // Releases, not commits: only a release reaches a project, whose own file a sync must not delete.
  const releases = git("tag", "--list", "v*", "--merged", "HEAD");
  assert.notEqual(releases.length, 0, "this test needs the tags and the whole history");
  const released = releases.flatMap((tag) => git("ls-tree", "-r", "--name-only", tag, "files/", "files-ui-sdk/"));
  const removed = JSON.parse(readFileSync(path.join(root, "removed.json"), "utf8"));
  assert.deepEqual(
    removed.toSorted(),
    [...new Set(released)].filter((file) => !existsSync(path.join(root, file))).sort(),
  );
});
