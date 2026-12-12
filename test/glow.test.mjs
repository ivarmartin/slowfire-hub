// Run with: node --test
// Each TV's glow, scene and colour (server/glow.mjs): read from its fire poll, smoothed, faded
// when the TV goes quiet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUIET_MS, TAU_MS, createGlow, glowOf } from '../slowfire_hub/server/glow.mjs';

const q = (s) => new URLSearchParams(s);

test('from a fire poll: only what is well formed', () => {
  assert.equal(glowOf(q('since=3&app=0.45.0')), null);
  assert.deepEqual(glowOf(q('glow=0.42&scene=dusk&rgb=FFaa00')), { glow: 0.42, scene: 'dusk', rgb: 'ffaa00' });
  assert.deepEqual(glowOf(q('glow=1')), { glow: 1 });
  assert.deepEqual(glowOf(q('glow=0')), { glow: 0 });
  for (const bad of ['glow=1.5', 'glow=-0.1', 'glow=.5', 'glow=0.12345', 'glow=NaN', 'scene=Dusk', 'scene=a_b', 'scene=' + 'a'.repeat(21), 'rgb=12345', 'rgb=gg0000']) {
    assert.equal(glowOf(q(bad)), null, bad);
  }
});

test('smoothed: it moves toward what the TV says, about 63 % in 4 seconds', () => {
  const clock = { t: 0 };
  const glow = createGlow({ now: () => clock.t });
  glow.report('tv', { glow: 0 });
  glow.report('tv', { glow: 1 });
  clock.t = TAU_MS;
  assert.ok(Math.abs(glow.of('tv').glow - (1 - Math.exp(-1))) < 1e-9);
  for (clock.t = TAU_MS; clock.t <= TAU_MS * 10; clock.t += 2000) glow.report('tv', { glow: 1 }); // (polls go on)
  assert.equal(glow.of('tv').glow, 1, 'settles');
});

test('a quiet TV fades to 0 and loses its scene; its colour stays for the next time', () => {
  const clock = { t: 0 };
  const glow = createGlow({ now: () => clock.t });
  glow.report('tv', { glow: 0.9, scene: 'night', rgb: '112233' });
  clock.t = QUIET_MS - 1;
  assert.equal(glow.of('tv').glow, 0.9);
  assert.equal(glow.of('tv').scene, 'night');
  clock.t = QUIET_MS + TAU_MS * 10;
  assert.deepEqual(glow.of('tv'), { glow: 0, scene: null, rgb: '112233' });
  glow.forget('tv');
  assert.equal(glow.of('tv'), null);
});

test('a clock set back counts as no time passed', () => {
  const clock = { t: 10_000 };
  const glow = createGlow({ now: () => clock.t });
  glow.report('tv', { glow: 0.2 });
  glow.report('tv', { glow: 0.6 });
  clock.t = 0;
  assert.equal(glow.of('tv').glow, 0.2);
});
