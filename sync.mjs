import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// Brings a project to this commit of stack, or with `--check` lists where it differs.
//
//   node sync.mjs <project directory> [--check]
//
// What it sets: the shared versions in `package.json`, `.nvmrc` and the overrides of
// `pnpm-workspace.yaml`, and every file under `files/`, copied to the same path; a file
// `removed.json` names, once shared, is deleted. A project's `stack.json` holds its exceptions,
// each with its reason (README.md § Exceptions).

const stackRoot = path.dirname(fileURLToPath(import.meta.url));

/** @param {string} file */
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** @param {string} directory @returns {string[]} */
function filesUnder(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)))
    .sort();
}

/** @param {string} project */
function readExceptions(project) {
  const file = path.join(project, "stack.json");
  /** @type {{ versions?: Record<string, string>, files?: Record<string, string> }} */
  const { versions = {}, files = {} } = existsSync(file) ? readJson(file) : {};
  return { versions, files };
}

/**
 * The project's files as this commit of stack wants them, and the exceptions that no
 * longer except anything.
 *
 * @param {string} project
 * @param {string} [stack]
 */
export function plan(project, stack = stackRoot) {
  const versions = readJson(path.join(stack, "versions.json"));
  const exceptions = readExceptions(project);
  const problems = [];
  /** @type {{ path: string, content: string | null, mode?: number, what: string[] }[]} */
  const writes = [];

  for (const [kind, entries] of Object.entries(exceptions)) {
    for (const [name, reason] of Object.entries(entries)) {
      if (typeof reason !== "string" || reason.trim() === "") {
        problems.push(`stack.json: the exception for ${name} in "${kind}" gives no reason.`);
      }
    }
  }

  const packagePath = path.join(project, "package.json");
  const packageText = readFileSync(packagePath, "utf8");
  const manifest = JSON.parse(packageText);
  const changed = [];
  const seen = new Set();
  /** @param {Record<string, unknown>} owner @param {string} key @param {string} wanted @param {string} name */
  const set = (owner, key, wanted, name) => {
    const differs = owner[key] !== wanted;
    if (name in exceptions.versions) {
      seen.add(name);
      if (!differs) problems.push(`stack.json: ${name} matches stack again: drop its exception.`);
      return;
    }
    if (!differs) return;
    changed.push(`${name} is ${String(owner[key])}, stack has ${wanted}`);
    owner[key] = wanted;
  };
  set(manifest, "packageManager", versions.packageManager, "packageManager");
  manifest.engines ??= {};
  set(manifest.engines, "node", `^${versions.node}`, "node");
  for (const group of ["dependencies", "devDependencies"]) {
    for (const name of Object.keys(manifest[group] ?? {})) {
      const wanted = versions.dependencies[name];
      if (wanted !== undefined) set(manifest[group], name, wanted, name);
    }
  }
  if (changed.length > 0) {
    writes.push({
      path: "package.json",
      content: `${JSON.stringify(manifest, null, 2)}\n`,
      what: changed,
    });
  }

  const nvmrc = path.join(project, ".nvmrc");
  const node = existsSync(nvmrc) ? readFileSync(nvmrc, "utf8").trim() : "missing";
  if (!("node" in exceptions.versions) && node !== versions.node) {
    writes.push({
      path: ".nvmrc",
      content: `${versions.node}\n`,
      what: [`it is ${node}, stack has ${versions.node}`],
    });
  }

  // Edited as text: a YAML round trip would drop the comments that explain each entry.
  const workspacePath = path.join(project, "pnpm-workspace.yaml");
  const before = existsSync(workspacePath) ? readFileSync(workspacePath, "utf8") : "";
  const lines = before.split("\n");
  const start = lines.findIndex((line) => /^overrides:\s*(#.*)?$/.test(line));
  const next = lines.findIndex((line, index) => index > start && /^[^\s#]/.test(line));
  const end = next === -1 ? lines.length : next;
  const overridden = [];
  for (const [name, wanted] of Object.entries(versions.overrides)) {
    const at = lines.findIndex(
      (line, index) => start !== -1 && index > start && index < end && line.startsWith(`  ${name}: `),
    );
    const [, current, comment = ""] = /^(.*?)(\s+#.*)?$/.exec(lines[at]?.slice(name.length + 4) ?? "") ?? [];
    if (name in exceptions.versions) {
      seen.add(name);
      if (current === wanted) problems.push(`stack.json: ${name} matches stack again: drop its exception.`);
    } else if (at === -1) {
      problems.push(`pnpm-workspace.yaml: add \`${name}: ${wanted}\` under \`overrides\`.`);
    } else if (current !== wanted) {
      overridden.push(`${name} is ${current}, stack has ${wanted}`);
      lines[at] = `  ${name}: ${wanted}${comment}`;
    }
  }
  const workspace = lines.join("\n");
  if (workspace !== before) {
    writes.push({ path: "pnpm-workspace.yaml", content: workspace, what: overridden });
  }

  // The component library is only for a project that has UI SDK, which it is built on.
  const folders = "@ui-sdk/react" in { ...manifest.dependencies } ? ["files", "files-ui-sdk"] : ["files"];
  const sources = new Map(
    folders.flatMap((folder) =>
      filesUnder(path.join(stack, folder)).map((file) => [file, path.join(stack, folder, file)]),
    ),
  );
  for (const [file, source] of sources) {
    if (file in exceptions.files) continue;
    const target = path.join(project, file);
    const content = readFileSync(source, "utf8");
    if (existsSync(target) && readFileSync(target, "utf8") === content) continue;
    writes.push({
      path: file,
      content,
      mode: statSync(source).mode & 0o777,
      what: [existsSync(target) ? "it differs from stack's copy" : "it is missing"],
    });
  }

  /** @type {string[]} */
  const retired = readJson(path.join(stack, "removed.json"));
  // Only what this project was sent: a path of the library is its own file in one without UI SDK.
  const removed = folders
    .flatMap((folder) => retired.filter((file) => file.startsWith(`${folder}/`)).map((file) => file.slice(folder.length + 1)))
    .filter((file) => !sources.has(file) && existsSync(path.join(project, file)));
  for (const file of removed) {
    if (file in exceptions.files) continue;
    writes.push({ path: file, content: null, what: ["stack no longer shares it: delete it, or except it"] });
  }

  for (const name of Object.keys(exceptions.versions)) {
    if (!seen.has(name)) problems.push(`stack.json: ${name} is no shared version used here: drop its exception.`);
  }
  for (const file of Object.keys(exceptions.files)) {
    if (!sources.has(file) && !removed.includes(file)) problems.push(`stack.json: ${file} is no shared file: drop its exception.`);
  }
  return { problems, writes };
}

function main() {
  const [project, ...flags] = process.argv.slice(2);
  if (project === undefined || flags.some((flag) => flag !== "--check")) {
    console.error("Usage: node sync.mjs <project directory> [--check]");
    process.exitCode = 2;
    return;
  }
  const check = flags.includes("--check");
  const { problems, writes } = plan(project);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0 && !check) {
    console.error("Nothing was synced: settle these first.");
    process.exitCode = 1;
    return;
  }
  for (const write of writes) {
    for (const what of write.what) (check ? console.error : console.log)(`${write.path}: ${what}`);
    if (check) continue;
    const target = path.join(project, write.path);
    if (write.content === null) {
      rmSync(target);
      continue;
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, write.content);
    if (write.mode !== undefined) chmodSync(target, write.mode);
  }
  if (check && problems.length + writes.length > 0) {
    console.error("Run `pnpm stack:sync`, then `pnpm install`. A shared file or version changes in stack, never here.");
    process.exitCode = 1;
    return;
  }
  console.log(check || writes.length === 0 ? "In step with stack." : "Synced. Run `pnpm install`.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
