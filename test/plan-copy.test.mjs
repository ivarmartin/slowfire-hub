// Run with: node --test
// The calendar's rules (web/planner/plan.mjs) are a copy of slowfire's src/story/calendar.mjs,
// one module for the hub, the TV and the Companion app, written here by slowfire's `pnpm hub`.
// Its first two lines say so and give the sha256 of the rest: a change made here, not there,
// fails this test (make it in slowfire and copy it again).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test("the calendar's rules are slowfire's, as copied, unchanged", () => {
  const text = readFileSync(new URL('../slowfire_hub/web/planner/plan.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const [from, sum, ...rest] = text.split('\n');
  assert.equal(from, "// Copied from slowfire's src/story/calendar.mjs by `pnpm hub`: change it there, never here.");
  const hash = /^\/\/ sha256 ([0-9a-f]{64}) \(of everything below this line\)$/.exec(sum)?.[1];
  assert.ok(hash, 'the second line gives the sha256 of the rest');
  assert.equal(createHash('sha256').update(rest.join('\n')).digest('hex'), hash, 'plan.mjs was changed here: change src/story/calendar.mjs in slowfire and run pnpm hub');
});

// The ground's rules (server/ground.mjs) likewise: slowfire's src/ground.ts, types stripped.
test("the ground's rules are slowfire's, as copied, unchanged", () => {
  const text = readFileSync(new URL('../slowfire_hub/server/ground.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const [from, sum, ...rest] = text.split('\n');
  assert.equal(from, "// Copied from slowfire's src/ground.ts (types stripped) by `pnpm hub`: change it there, never here.");
  const hash = /^\/\/ sha256 ([0-9a-f]{64}) \(of everything below this line\)$/.exec(sum)?.[1];
  assert.ok(hash, 'the second line gives the sha256 of the rest');
  assert.equal(createHash('sha256').update(rest.join('\n')).digest('hex'), hash, 'ground.mjs was changed here: change src/ground.ts in slowfire and run pnpm hub');
});
