// Run with: node --test
// Holidays are the TV's own (Martin, 9 Dec 2026: "the tv rules all. No booking holidays in ha").
// From Slowfire 0.41.0 the TV books them from its own menu. The hub no longer adds them, keeps
// a booking made before only for TVs on an older app (so nobody loses Christmas by updating the
// hub before the TV), and still warns when a gift would stand where a holiday builds.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../slowfire_hub/server/bridge.mjs';
import { createHub } from '../slowfire_hub/server/hub.mjs';
import { booksHolidays, byTv, clashes, heldBack, holidayDay, planFor, tvHolidays } from '../slowfire_hub/web/planner/plan.mjs';

const WEB = fileURLToPath(new URL('../slowfire_hub/web', import.meta.url));
const catalogue = JSON.parse(readFileSync(join(WEB, 'stories.json'), 'utf8'));
const temps = [];
const servers = [];
after(() => {
  servers.forEach((s) => s.close());
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const christmas = { id: 'christmas-2025', story: 'christmas', day: '2025-12-24', settings: {} };
const lucia = { id: 'lucia-2025', story: 'lucia', day: '2025-12-13', settings: {} };
const birthday = { id: 'kid', story: 'birthday', day: '2030-05-11', settings: { name: 'Kid', age: 4 } };
const saved = { bookings: [christmas, lucia, birthday] };

test('the catalogue marks the holidays as the TV\'s, each with its day; the gifts stay the hub\'s', () => {
  const ids = Object.keys(catalogue.stories);
  const tv = ids.filter((id) => byTv(catalogue.stories[id]));
  for (const id of ['advent-star', 'christmas', 'lucia']) assert.ok(tv.includes(id), `${id} is the TV's`);
  for (const id of tv) assert.ok(catalogue.stories[id].when, `${id} has its day`);
  // (everything else is a gift the planner books: no story is left without an owner)
  assert.deepEqual(ids.filter((id) => !byTv(catalogue.stories[id])).sort(), ['banner', 'birthday', 'get-well']);
  for (const id of tv) assert.notEqual(holidayDay(catalogue.stories[id].when, 2030), null, `${id} has a day in 2030`);
});

test('which apps book holidays themselves: 0.41.0 and newer; no version or a strange one is an older app', () => {
  for (const app of ['0.41.0', '0.41.7', '0.42.0', '1.0.0', '10.0.0']) assert.equal(booksHolidays(app), true, app);
  for (const app of ['0.40.1', '0.40.99', '0.9.0', '0.4.100', undefined, null, '', '0.41', 'latest', '0.41.0-beta', ' 0.41.0'])
    assert.equal(booksHolidays(app), false, String(app));
});

test('an older app keeps its holiday bookings; a newer one gets the calendar without them', () => {
  assert.deepEqual(planFor(saved, catalogue, '0.40.1'), saved);
  assert.deepEqual(planFor(saved, catalogue, undefined), saved);
  assert.deepEqual(planFor(saved, catalogue, '0.41.0'), { bookings: [birthday] });
});

test('a holiday booking can be kept or removed, never added or changed', () => {
  assert.deepEqual(heldBack(saved, saved, catalogue), []);
  assert.deepEqual(heldBack({ bookings: [birthday] }, saved, catalogue), []);
  assert.deepEqual(heldBack({ bookings: [christmas, lucia, { ...birthday, day: '2030-05-12' }] }, saved, catalogue), []);
  const added = heldBack({ bookings: [...saved.bookings, { id: 'advent', story: 'advent-star', day: '2026-12-01', settings: {} }] }, saved, catalogue);
  assert.equal(added.length, 1);
  assert.match(added[0], /booked by the TV itself/);
  assert.match(heldBack({ bookings: [{ ...christmas, day: '2025-12-23' }, lucia, birthday] }, saved, catalogue)[0], /can be removed, not changed/);
  assert.match(heldBack({ bookings: [{ ...christmas, off: true }, lucia, birthday] }, saved, catalogue)[0], /not changed/);
});

test('the holidays\' days by their rules, as the app works them out', () => {
  assert.equal(holidayDay({ rule: 'fixed', month: 12, day: 24 }, 2027), '2027-12-24');
  assert.equal(holidayDay({ rule: 'fixed', month: 2, day: 29 }, 2027), null);
  assert.equal(holidayDay({ rule: 'advent' }, 2026), '2026-11-29'); // (first Advent Sunday before 1 December)
  assert.equal(holidayDay({ rule: 'advent' }, 2024), '2024-12-01'); // (it falls on 1 December)
  assert.equal(holidayDay({ rule: 'advent' }, 2029), '2029-12-01'); // (2 December: 1 December comes first)
  assert.equal(holidayDay({ rule: 'weekday', month: 11, weekday: 4, nth: 4 }, 2026), '2026-11-26'); // Thanksgiving
  assert.equal(holidayDay({ rule: 'weekday', month: 5, weekday: 1, nth: -1 }, 2026), '2026-05-25');
  assert.equal(holidayDay({ rule: 'from', month: 6, day: 19, weekday: 5 }, 2026), '2026-06-19'); // Midsummer Eve
  assert.equal(holidayDay({ rule: 'from', month: 6, day: 19, weekday: 5 }, 2027), '2027-06-25');
  assert.equal(holidayDay({ rule: 'easter' }, 2027), '2027-03-28');
  assert.equal(holidayDay({ rule: 'easter', offset: -2 }, 2027), '2027-03-26');
  assert.equal(holidayDay({ rule: 'easter', orthodox: true }, 2027), '2027-05-02');
  assert.equal(holidayDay({ rule: 'table', days: { 2027: '2027-02-06' } }, 2027), '2027-02-06');
  assert.equal(holidayDay({ rule: 'table', days: { 2027: '2027-02-06' } }, 2028), null);
  assert.equal(holidayDay({ rule: 'moon' }, 2027), null);
  assert.equal(holidayDay(undefined, 2027), null);
});

test('a gift on the Christmas tree\'s ground is warned about, from the TV\'s own Christmas, with no booking of it', () => {
  const cat = { stories: { ...catalogue.stories, gift: { title: 'Gift', buildDays: 0, revealHour: 12, tidyDays: 0, settings: [], zone: 'tree' } } };
  const gift = { id: 'gift', story: 'gift', day: '2030-12-20', settings: {} };
  const found = clashes(gift, { bookings: [gift] }, cat, '2030-01-01', '2031-12-31');
  assert.deepEqual([...new Set(found.map((c) => c.other.story))], ['christmas']);
  assert.equal(found[0].other.tv, true);
  // Not in summer; and a kept booking of Christmas is not warned about twice, nor warned about itself.
  assert.deepEqual(clashes({ ...gift, day: '2030-07-01' }, { bookings: [gift] }, cat, '2030-01-01', '2031-12-31'), []);
  const kept = { id: 'christmas-2025', story: 'christmas', day: '2025-12-24', settings: {} };
  const twice = clashes(gift, { bookings: [gift, kept] }, cat, '2030-01-01', '2031-12-31');
  assert.ok(twice.every((c) => c.other.tv));
  assert.deepEqual(clashes(kept, { bookings: [gift, kept] }, cat, '2030-01-01', '2031-12-31'), []);
});

test('the TV\'s holidays on the timeline: each year\'s, as far as the planner shows', () => {
  const list = tvHolidays(catalogue, '2026-12-01', '2027-12-31');
  const ids = list.map((b) => b.id);
  for (const id of ['tv-christmas-2026', 'tv-lucia-2026', 'tv-advent-star-2026', 'tv-christmas-2027', 'tv-lucia-2027', 'tv-advent-star-2027'])
    assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('tv-lucia-2025'), 'Lucia 2025 is over before the timeline starts');
});

/** A hub with one TV paired, and a calendar saved before this hub (holidays booked in it). */
async function hub() {
  const data = mkdtempSync(join(tmpdir(), 'slowfire-hub-holidays-'));
  temps.push(data);
  writeFileSync(join(data, 'plan.json'), JSON.stringify(saved));
  const h = createHub({ data, web: WEB, version: '0.6.0', bridge: createBridge({ base: 'http://nowhere', token: undefined }), log: () => {} });
  const listen = (handler) =>
    new Promise((resolve) => {
      const s = createServer(handler).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`));
      servers.push(s);
    });
  const call = (base) => async (path, { method = 'GET', body, key } = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: JSON.parse(await r.text()) };
  };
  const tv = call(await listen(h.feed));
  const admin = call(await listen(h.planner));
  const asked = await tv('/pair', { method: 'POST', body: { device: 'TV' } });
  await admin('/api/tvs/approve', { method: 'POST', body: { code: asked.json.code } });
  const key = (await tv(`/pair/${asked.json.request}`)).json.key;
  return { tv, admin, key };
}
const ids = (answer) => answer.json.bookings.map((b) => b.id);

test('over the feed: a TV on 0.40.x, or one that sends no version, still gets its Christmas; 0.41.0 does not', async () => {
  const h = await hub();
  assert.deepEqual(ids(await h.tv('/plan.json?app=0.40.1&stories=christmas,lucia', { key: h.key })), ['christmas-2025', 'lucia-2025', 'kid']);
  assert.deepEqual(ids(await h.tv('/plan.json', { key: h.key })), ['christmas-2025', 'lucia-2025', 'kid']);
  assert.deepEqual(ids(await h.tv('/plan.json?app=nonsense', { key: h.key })), ['christmas-2025', 'lucia-2025', 'kid']);
  assert.deepEqual(ids(await h.tv('/plan.json?app=0.41.0', { key: h.key })), ['kid']);
  assert.deepEqual(ids(await h.tv('/plan.json?app=0.42.3', { key: h.key })), ['kid']);
  // The planner still sees everything that is kept (to show it, and to remove it).
  assert.deepEqual(ids(await h.admin('/api/plan')), ['christmas-2025', 'lucia-2025', 'kid']);
});

test('the planner: a holiday cannot be added or changed, but can be removed; gifts as before', async () => {
  const h = await hub();
  const add = await h.admin('/api/plan', { method: 'PUT', body: { bookings: [...saved.bookings, { id: 'advent', story: 'advent-star', day: '2026-12-01', settings: {} }] } });
  assert.equal(add.status, 400);
  assert.match(add.json.problems.join(' '), /booked by the TV itself/);
  const move = await h.admin('/api/plan', { method: 'PUT', body: { bookings: [{ ...christmas, day: '2025-12-20' }, lucia, birthday] } });
  assert.equal(move.status, 400);
  assert.deepEqual(ids(await h.admin('/api/plan')), ['christmas-2025', 'lucia-2025', 'kid'], 'nothing saved');
  const gift = await h.admin('/api/plan', { method: 'PUT', body: { bookings: [christmas, lucia, birthday, { id: 'get-well-1', story: 'get-well', day: '2030-03-01', settings: {} }] } });
  assert.equal(gift.status, 200);
  const removed = await h.admin('/api/plan', { method: 'PUT', body: { bookings: [birthday] } });
  assert.equal(removed.status, 200);
  assert.deepEqual(ids(await h.tv('/plan.json?app=0.40.1', { key: h.key })), ['kid']);
});

// Held until reviewed (Martin, 11 Dec 2026: "Show as 'coming' until reviewed"): the TV shows
// these five as coming and books them for nobody; the hub neither offers them nor warns by them.
const HELD = ['hanukkah', 'sukkot', 'ramadan', 'eid-al-fitr', 'diwali'];

test('the five holidays held until reviewed: marked held, the TV\'s own, and in no gift\'s way', () => {
  for (const id of HELD) {
    assert.equal(catalogue.stories[id].held, true, id);
    assert.ok(byTv(catalogue.stories[id]), id);
  }
  for (const id of ['christmas', 'thanksgiving', 'lantern-night']) assert.equal(catalogue.stories[id].held, undefined, id);
  const shown = new Set(tvHolidays(catalogue, '2027-01-01', '2028-12-31').map((b) => b.story));
  for (const id of HELD) assert.ok(!shown.has(id), id);
  assert.ok(shown.has('christmas'));
});

test('the planner cannot book a held holiday', async () => {
  const h = await hub();
  for (const id of HELD) {
    const day = holidayDay(catalogue.stories[id].when, 2027);
    const add = await h.admin('/api/plan', { method: 'PUT', body: { bookings: [...saved.bookings, { id, story: id, day, settings: {} }] } });
    assert.equal(add.status, 400, id);
    assert.match(add.json.problems.join(' '), /booked by the TV itself/, id);
  }
  assert.deepEqual(ids(await h.admin('/api/plan')), ['christmas-2025', 'lucia-2025', 'kid'], 'nothing saved');
});
