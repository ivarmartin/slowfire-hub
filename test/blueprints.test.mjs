// Run with: node --test
// The blueprints (blueprints/automation/slowfire_hub): each one an automation that sends
// the hub's slowfire_show event, pointing at itself. (No YAML reader here, no packages: the
// checks are on the text. They were also read with a full YAML reader when written.)
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const DIR = new URL('../blueprints/automation/slowfire_hub/', import.meta.url);
const files = readdirSync(DIR).filter((name) => name.endsWith('.yaml'));

// Two kinds: shows (they send slowfire_show) and lights (they read the hub's sensors through MQTT
// and change only lights, or do what you choose; the hub itself drives nothing).
const LIGHTS = ['glow_on_a_light.yaml', 'room_follows_the_scene.yaml', 'when_a_moment_happens.yaml'];

test('there are blueprints, each an automation from its own address; shows send slowfire_show', () => {
  assert.ok(files.length >= 7);
  for (const name of LIGHTS) assert.ok(files.includes(name), name);
  for (const name of files) {
    const text = readFileSync(new URL(name, DIR), 'utf8');
    assert.match(text, /^blueprint:\n/m, name);
    assert.match(text, /^  domain: automation$/m, name);
    if (!LIGHTS.includes(name)) assert.match(text, /^  - event: slowfire_show\n    event_data:\n      name: !input name$/m, name);
    else {
      assert.match(text, /integration: mqtt/, `${name} picks the hub's entities`);
      for (const [, action] of text.matchAll(/^\s*- action: (\S+)$/gm)) assert.match(action, /^light\.turn_(on|off)$/, `${name}: only lights`);
    }
    assert.ok(
      text.includes(`source_url: https://github.com/ivarmartin/slowfire-hub/blob/main/blueprints/automation/slowfire_hub/${name}\n`),
      `${name} points at itself`,
    );
    assert.doesNotMatch(text, /\t/, `${name}: no tabs in YAML`);
  }
});

test('the room follows the scene: a colour of your own for each of the five scenes, not the fire’s', () => {
  const text = readFileSync(new URL('room_follows_the_scene.yaml', DIR), 'utf8');
  for (const scene of ['night', 'dawn', 'day', 'dusk', 'aurora']) {
    const input = String.raw`^    ${scene}:\n      name: .+\n      description: .+\n      default: \[\d{1,3}, \d{1,3}, \d{1,3}\]\n      selector:\n        color_rgb:$`;
    assert.match(text, new RegExp(input, 'm'), scene);
    assert.match(text, new RegExp(`^  ${scene}: !input ${scene}$`, 'm'), `${scene} is used`);
  }
  assert.doesNotMatch(text, /state_attr\(/, 'the fire’s rgb is one colour today: not read');
});

test('the README lists every blueprint', () => {
  const readme = readFileSync(new URL('../blueprints/README.md', import.meta.url), 'utf8');
  for (const name of files) assert.ok(readme.includes(`(automation/slowfire_hub/${name})`), name);
});
