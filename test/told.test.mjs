// Run with: node --test
// What a TV did with a message from Home Assistant (told.mjs; agreed with Engine, 13 Dec 2026).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RESULTS, WORDS, createTold, toldOf } from '../slowfire_hub/server/told.mjs';

const told = (q) => toldOf(new URLSearchParams(q));

test('the told of a fire poll: seq.result, a list of at most 5, the agreed words only', () => {
  assert.deepEqual(RESULTS, ['asked', 'busy', 'off', 'cannot-draw', 'old'], 'fixed once shipped');
  assert.deepEqual(
    WORDS.story,
    ['asked', 'showing', 'not-showing', 'unknown', 'held', 'off', 'busy', 'cooldown', 'not-yet', 'nobody-about', 'old'],
    'docs/story-moments.md, fixed once written',
  );
  assert.deepEqual(told('told=7.nobody-about,8.showing'), [{ seq: 7, result: 'nobody-about' }, { seq: 8, result: 'showing' }]);
  assert.deepEqual(told(''), []);
  assert.deepEqual(told('told=12.asked'), [{ seq: 12, result: 'asked' }]);
  assert.deepEqual(told('told=12.asked,13.busy'), [{ seq: 12, result: 'asked' }, { seq: 13, result: 'busy' }]);
  assert.deepEqual(told('told=1.old,x.asked,2.shown,3.cannot-draw,-4.asked,5.off'), [
    { seq: 1, result: 'old' },
    { seq: 3, result: 'cannot-draw' },
    { seq: 5, result: 'off' },
  ], 'what is not in the shape is ignored, item by item');
  assert.equal(told('told=1.old,2.old,3.old,4.old,5.old,6.old,7.old').length, 5, 'at most 5');
  assert.deepEqual(told(`told=${'1.old,'.repeat(50)}`), [], 'a long one is not read');
});

test('each seq counts once per TV; only messages the hub holds; the last is kept', () => {
  let t = 1000;
  const kinds = { 12: 'message', 13: 'message', 20: 'story', 30: 'log' };
  const tld = createTold({ kindOf: (s) => kinds[s] ?? null, now: () => t });
  assert.equal(tld.of('a'), null);
  assert.deepEqual(tld.report('a', [{ seq: 12, result: 'asked' }, { seq: 99, result: 'busy' }]), [{ seq: 12, result: 'asked', about: 'message' }]);
  t = 2000;
  assert.deepEqual(tld.report('a', [{ seq: 12, result: 'asked' }, { seq: 13, result: 'busy' }]), [{ seq: 13, result: 'busy', about: 'message' }], 'a repeat is harmless');
  assert.deepEqual(tld.report('b', [{ seq: 12, result: 'old' }]), [{ seq: 12, result: 'old', about: 'message' }], 'each TV tells its own');
  // A story ask takes the story words; a word of the other kind, or a happening that is neither, is ignored.
  assert.deepEqual(tld.report('a', [{ seq: 12, result: 'cooldown' }, { seq: 30, result: 'asked' }, { seq: 20, result: 'cannot-draw' }]), []);
  assert.deepEqual(tld.report('a', [{ seq: 20, result: 'cooldown' }]), [{ seq: 20, result: 'cooldown', about: 'story' }]);
  assert.deepEqual(tld.of('a', 'story'), { seq: 20, result: 'cooldown', at: 2000 });
  assert.deepEqual(tld.of('a'), { seq: 13, result: 'busy', at: 2000 });
  tld.forget('a');
  assert.equal(tld.of('a'), null);
});
