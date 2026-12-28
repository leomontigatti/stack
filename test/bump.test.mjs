import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { movesWeekly } from "../bump.mjs";

test("the weekly bump leaves the UI SDK pair alone while it is a beta, and moves the rest", () => {
  const { dependencies } = JSON.parse(readFileSync(new URL("../versions.json", import.meta.url), "utf8"));
  const kept = Object.keys(dependencies).filter((name) => !movesWeekly(dependencies[name]));

  assert.deepEqual(kept, ["@ui-sdk/core", "@ui-sdk/react"]);
  assert.equal(dependencies["@ui-sdk/core"], dependencies["@ui-sdk/react"]);
});
