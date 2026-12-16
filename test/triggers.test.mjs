// Run with: node --test
// Triggers (step three): a message, a gift or a story from Home Assistant happens now, for every
// paired TV, in /fire's list. Nothing is booked, no setting changes; a TV cannot send these itself.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFire, messageOf } from '../slowfire_hub/server/fire.mjs';
import { createHaEvents } from '../slowfire_hub/server/ha-events.mjs';

const T0 = Date.parse('2026-12-12T21:00:00Z');
const fireAt = () => {
  const clock = { t: T0 };
  const fire = createFire({ file: join(mkdtempSync(join(tmpdir(), 'slowfire-trig-')), 'fire.json'), now: () => clock.t });
  return { fire, clock };
};

test('a message: the banner’s rule; never empty, 40 letters at most, refused rather than cut', () => {
  assert.deepEqual(messageOf('Dinner is ready'), { text: 'Dinner is ready' });
  assert.deepEqual(messageOf('  Två   rader\nmed åäö  '), { text: 'Två rader med åäö' }, 'spaces as the banner has them');
  assert.deepEqual(messageOf('x'.repeat(40)), { text: 'x'.repeat(40) });
  assert.deepEqual(messageOf('🎉'.repeat(40)), { text: '🎉'.repeat(40) }, 'letters, not UTF-16 units (the TV decides what it can draw)');
  assert.equal(messageOf('x'.repeat(41)).problem, 'The message is longer than 40 letters.');
  assert.equal(messageOf('   ').problem, 'The message has no words.');
  assert.equal(messageOf('').problem, 'The message has no words.');
  assert.equal(messageOf('bell\u0007').problem, 'The message has signs the banner cannot draw.');
  assert.equal(messageOf(42).problem, 'The message is not a text.');
  assert.equal(messageOf(undefined).problem, 'The message is not a text.');
});

test('triggers happen now, for every TV, one a second; a gift or story needs a name', () => {
  const { fire, clock } = fireAt();
  const m = fire.trigger('message', { text: 'Hej' });
  assert.equal(m.happening.text, 'Hej');
  assert.equal(fire.trigger('gift', { name: 'party' }).problem, 'One at a time: wait a second.');
  clock.t += 1000;
  assert.equal(fire.trigger('gift', { name: ' Party ' }).happening.name, 'party');
  assert.match(fire.trigger('gift', { name: 'Party!' }).problem, /a to z and -/, 'refused, not cut short');
  clock.t += 1000;
  assert.equal(fire.trigger('gift', {}).problem, 'A gift needs a name: a to z and -, at most 20 (like advent-star).');
  const s = fire.trigger('story', { name: 'birthday', part: 'cake' });
  assert.deepEqual([s.happening.name, s.happening.part], ['birthday', 'cake']);
  clock.t += 1000;
  assert.equal(fire.trigger('story', { name: 'birthday', part: '42' }).problem, 'A story part is a to z and -, at most 20 (like kits-play).');
  assert.equal(fire.trigger('log').problem, 'There is no "log".', 'the fire’s own kinds go through act');
  assert.equal(fire.act('message', {}), null, 'and a trigger never through act (a TV cannot send one)');

  const view = fire.view(0);
  assert.deepEqual(view.happened.map((h) => h.kind), ['message', 'gift', 'story']);
  assert.equal(view.happened[0].text, 'Hej', 'the TV gets the words');
  assert.deepEqual(fire.last(), { kind: 'story', at: T0 + 2000, from: 'automation', name: 'birthday', part: 'cake' });
});

test('the events automations fire reach the hub with what they carry', () => {
  const acted = [];
  const events = createHaEvents({ url: 'ws://nowhere', token: undefined, buttons: () => [], act: (...a) => acted.push(a) });
  const event = (event_type, data) => events.handle({ type: 'event', event: { event_type, data } });
  event('slowfire_message', { text: 'Dinner!' });
  event('slowfire_gift', { name: 'party' });
  event('slowfire_story', { name: 'birthday', part: 'cake' });
  event('slowfire_story', { name: 'birthday' });
  event('slowfire_other', { name: 'x' });
  assert.deepEqual(acted, [
    ['message', 'automation', { text: 'Dinner!' }],
    ['gift', 'automation', { name: 'party' }],
    ['story', 'automation', { name: 'birthday', part: 'cake' }],
    ['story', 'automation', { name: 'birthday', part: undefined }],
  ]);
});

test('story and gift names keep their hyphen, whole or not at all', async () => {
  const { storyName } = await import('../slowfire_hub/server/fire.mjs');
  assert.equal(storyName('advent-star'), 'advent-star');
  assert.equal(storyName(' Kits-Play '), 'kits-play');
  assert.equal(storyName('get-well'), 'get-well');
  for (const bad of ['', '-a', 'a-', 'advent star', 'adv3nt', 'abcdefghijklmnopqrstu', null]) assert.equal(storyName(bad), null, String(bad));
  const { fire, clock } = fireAt();
  const h = fire.trigger('story', { name: 'advent-star', part: 'kits-play' }).happening;
  assert.equal(h.name, 'advent-star');
  assert.equal(h.part, 'kits-play');
  clock.t += 1000;
  assert.equal(fire.trigger('gift', { name: 'get-well' }).happening.name, 'get-well');
  clock.t += 1000;
  assert.match(fire.trigger('story', { name: 'advent star' }).problem, /a to z and -/);
});

// Every story and moment named in Slowfire's docs/story-moments.md (slowfire main 83c39a6, 16 Dec
// 2026), spelled as the TV knows them. Add a name here when Stories adds one there.
const STORIES = [
  'advent-star', 'birthday', 'christmas', 'crayfish-party', 'easter', 'fourth-of-july', 'get-well',
  'halloween', 'lunar-new-year', 'lantern-night', 'lucia', 'midsummer', 'new-year', 'thanksgiving',
  'valborg', 'diwali', 'eid-al-fitr', 'hanukkah', 'ramadan', 'sukkot', 'banner',
];
const PARTS = ['gather', 'toast', 'dance', 'ring-dance', 'kits-play', 'sparklers', 'procession'];

test('every story and moment in story-moments.md reaches the TV whole', () => {
  const { fire, clock } = fireAt();
  for (const name of STORIES) {
    for (const part of [undefined, ...PARTS]) {
      clock.t += 1000;
      const done = fire.trigger('story', { name, part });
      assert.equal(done.problem, undefined, `${name} ${part ?? ''}`);
      const sent = fire.view(done.happening.seq - 1).happened.at(-1);
      assert.deepEqual([sent.kind, sent.name, sent.part], ['story', name, part], 'what the TV gets');
      assert.deepEqual([fire.last().name, fire.last().part], [name, part], 'what Home Assistant sees');
    }
  }
});
