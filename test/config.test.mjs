// Run with: node --test
// The add-on's config.yaml must stay readable YAML: Home Assistant's store skips an add-on whose
// config.yaml it cannot read, so no update is ever offered (0.8.0 to 0.9.0 were lost this way,
// by a description with an unquoted ": " in it). No YAML reader here, no packages: the check is
// on the text, for the mistakes a plain value can make.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const text = readFileSync(new URL('../slowfire_hub/config.yaml', import.meta.url), 'utf8');

test('config.yaml: every plain top-level value is one a YAML reader accepts', () => {
  for (const line of text.split('\n')) {
    const match = /^([a-z_]+):[ ]+(.+)$/.exec(line);
    if (!match) continue;
    const value = match[2];
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) continue;
    assert.ok(!value.includes(': '), `${match[1]}: quote a value with ": " in it`);
    assert.ok(!value.includes(' #'), `${match[1]}: quote a value with " #" in it`);
    assert.ok(!/^[&*!|>%@`"'{[]/.test(value) || /^[[{]/.test(value), `${match[1]}: quote this value`);
  }
});

test('config.yaml: version is quoted and matches the CHANGELOG\'s newest release', () => {
  const version = /^version: "(\d+\.\d+\.\d+)"$/m.exec(text);
  assert.ok(version, 'version: "x.y.z"');
  const changelog = readFileSync(new URL('../slowfire_hub/CHANGELOG.md', import.meta.url), 'utf8');
  const newest = /^## (\d+\.\d+\.\d+)$/m.exec(changelog);
  assert.ok(newest);
  const next = /^## Next/m.test(changelog.split(/^## \d/m)[0]);
  if (!next) assert.equal(version[1], newest[1]);
});
