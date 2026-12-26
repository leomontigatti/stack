import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// Moves `versions.json` to the newest release of each package that stays inside its major
// (its minor, on `0.x`) and is at least three days old, the window the projects'
// `minimumReleaseAge` sets. Vite and Vitest follow the copies Vite+ bundles. Node and pnpm
// move by hand.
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
 * @param {string} current
 * @param {Record<string, string>} times each published version and when
 * @param {number} now
 */
export function newestAllowed(current, times, now) {
  return Object.entries(times)
    .filter(([version]) => /^\d+\.\d+\.\d+$/.test(version) && sameLine(current, version))
    .filter(([, time]) => now - Date.parse(time) >= minimumAge)
    .map(([version]) => version)
    .reduce((best, version) => (compare(version, best) > 0 ? version : best), current);
}

/** @param {string} name */
async function registry(name) {
  const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2F")}`);
  if (!response.ok) throw new Error(`npm answered ${response.status} for ${name}.`);
  return response.json();
}

async function main() {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "versions.json");
  const versions = JSON.parse(readFileSync(file, "utf8"));
  const now = Date.now();
  const names = Object.keys(versions.dependencies);
  const packages = await Promise.all(names.map(registry));
  names.forEach((name, index) => {
    const current = versions.dependencies[name];
    const { time, versions: published } = packages[index];
    // `time` keeps unpublished versions, which cannot be installed.
    const times = Object.fromEntries(Object.entries(time).filter(([version]) => version in published));
    const next = newestAllowed(current, times, now);
    if (next !== current) console.log(`${name}: ${current} to ${next}`);
    versions.dependencies[name] = next;
    if (name !== "vite-plus") return;
    const { vite, vitest } = published[next].dependencies;
    versions.overrides = { "vite@*": vite, "vitest@*": vitest };
  });
  writeFileSync(file, `${JSON.stringify(versions, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
