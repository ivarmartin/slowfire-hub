// Run with: node --test
// The blueprints (drafts, blueprints/automation/slowfire_hub): each one an automation that sends
// the hub's slowfire_show event, pointing at itself. (No YAML reader here, no packages: the
// checks are on the text. They were also read with a full YAML reader when written.)
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const DIR = new URL('../blueprints/automation/slowfire_hub/', import.meta.url);
const files = readdirSync(DIR).filter((name) => name.endsWith('.yaml'));

test('there are blueprints, each an automation that sends slowfire_show, from its own address', () => {
  assert.ok(files.length >= 4);
  for (const name of files) {
    const text = readFileSync(new URL(name, DIR), 'utf8');
    assert.match(text, /^blueprint:\n/m, name);
    assert.match(text, /^  domain: automation$/m, name);
    assert.match(text, /^  - event: slowfire_show\n    event_data:\n      name: !input name$/m, name);
    assert.ok(
      text.includes(`source_url: https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/${name}\n`),
      `${name} points at itself`,
    );
    assert.doesNotMatch(text, /\t/, `${name}: no tabs in YAML`);
  }
});

test('the README lists every blueprint', () => {
  const readme = readFileSync(new URL('../blueprints/README.md', import.meta.url), 'utf8');
  for (const name of files) assert.ok(readme.includes(`(automation/slowfire_hub/${name})`), name);
});
