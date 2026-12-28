import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// Moves `versions.json` to the newest release of each package that stays inside its major
// (its minor, on `0.x`) and is at least three days old, the window the projects'
// `minimumReleaseAge` sets. Node and pnpm move the same way, and Vite and Vitest follow the
// copies Vite+ bundles. It also prints each major that waits, which moves by hand, and never
// touches a package pinned to a prerelease (UI SDK's betas), which does too.
//
//   node bump.mjs

const minimumAge = 3 * 24 * 60 * 60 * 1000;

/** @param {string} version */
const parts = (version) => version.split(".").map(Number);

/** @param {string} a @param {string} b */
function compare(a, b) {
  const [left, right] = [parts(a), parts(b)];
  const at = left.findIndex((part, index) => part !== right[index]);
  return at === -1 ? 0 : (left[at] ?? 0) - (right[at] ?? 0);
}

/** @param {string} from @param {string} to */
function sameLine(from, to) {
  const [left, right] = [parts(from), parts(to)];
  return left[0] === right[0] && (left[0] !== 0 || left[1] === right[1]);
}

/**
 * `current` when nothing newer is allowed, or `undefined` when npm no longer has it nor
 * an allowed one to take its place.
 *
 * @param {string} current
 * @param {Record<string, string>} times each version npm has, and when it was published
 * @param {number} now
 * @returns {string | undefined}
 */
export function newestAllowed(current, times, now) {
  return Object.entries(times)
    .filter(([version]) => /^\d+\.\d+\.\d+$/.test(version) && sameLine(current, version))
    .filter(([, time]) => now - Date.parse(time) >= minimumAge)
    .map(([version]) => version)
    .concat(current in times ? [current] : [])
    .sort(compare)
    .at(-1);
}

/**
 * `latest` when it is a major above `current` (a minor, on `0.x`) and old enough.
 *
 * @param {string} current
 * @param {string | undefined} latest the version npm tags `latest`
 * @param {Record<string, string>} times
 * @param {number} now
 * @returns {string | undefined}
 */
export function waitingMajor(current, latest, times, now) {
  if (latest === undefined || sameLine(current, latest) || compare(latest, current) <= 0) return undefined;
  return now - Date.parse(times[latest] ?? "") >= minimumAge ? latest : undefined;
}

/**
 * Whether the weekly bump may move this pin: any release of a prerelease can break, so one
 * pinned there moves by hand.
 *
 * @param {string} current
 */
export const movesWeekly = (current) => !current.includes("-");

/** @param {string} url */
async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return response.json();
}

/** @param {string} name */
async function published(name) {
  const { time, versions, "dist-tags": tags } = await json(`https://registry.npmjs.org/${name.replace("/", "%2F")}`);
  // `time` keeps unpublished versions, which cannot be installed.
  const times = Object.fromEntries(Object.entries(time).filter(([version]) => version in versions));
  return { times, versions, latest: tags.latest };
}

async function nodeReleases() {
  /** @type {{ version: string, date: string, lts: string | false }[]} */
  const releases = await json("https://nodejs.org/dist/index.json");
  const times = Object.fromEntries(releases.map(({ version, date }) => [version.slice(1), date]));
  return { times, versions: {}, latest: releases.find(({ lts }) => lts !== false)?.version.slice(1) };
}

async function main() {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "versions.json");
  const versions = JSON.parse(readFileSync(file, "utf8"));
  const now = Date.now();
  const names = Object.keys(versions.dependencies).filter((name) => movesWeekly(versions.dependencies[name]));
  const [node, pnpm, ...packages] = await Promise.all([nodeReleases(), published("pnpm"), ...names.map(published)]);

  /** @param {string} name @param {string} current @param {{ times: Record<string, string>, latest?: string }} release */
  const move = (name, current, { times, latest }) => {
    const next = newestAllowed(current, times, now);
    if (next === undefined) throw new Error(`${name} ${current} is gone, and there is no release to replace it.`);
    if (next !== current) console.log(`${name}: ${current} to ${next}`);
    const major = waitingMajor(next, latest, times, now);
    if (major !== undefined) console.log(`${name}: ${major} waits, a major above ${next}`);
    return next;
  };

  versions.node = move("node", versions.node, node);
  versions.packageManager = `pnpm@${move("pnpm", versions.packageManager.replace("pnpm@", ""), pnpm)}`;
  names.forEach((name, index) => {
    const next = move(name, versions.dependencies[name], packages[index]);
    versions.dependencies[name] = next;
    if (name !== "vite-plus") return;
    const { vite, vitest } = packages[index].versions[next].dependencies;
    versions.overrides = { "vite@*": vite, "vitest@*": vitest };
  });
  writeFileSync(file, `${JSON.stringify(versions, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
