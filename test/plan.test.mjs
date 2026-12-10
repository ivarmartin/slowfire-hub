// Run with: node --test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clashes, clean, dateOf, dayOf, occurrences, shift, span, underWay, zoneOf } from '../slowfire_hub/web/planner/plan.mjs';

const catalogue = JSON.parse(readFileSync(new URL('../slowfire_hub/web/stories.json', import.meta.url), 'utf8'));
const birthday = catalogue.stories.birthday;
const booking = (more = {}) => ({ id: 'kid-2030', story: 'birthday', day: '2030-05-11', settings: { name: 'Kid', age: 4 }, ...more });

test('days: real dates only, and shifting across months and years', () => {
  assert.equal(dayOf(dateOf('2030-05-11')), '2030-05-11');
  assert.equal(dateOf('2030-02-30'), null);
  assert.equal(dateOf('soon'), null);
  assert.equal(shift('2030-05-01', -5), '2030-04-26');
  assert.equal(shift('2030-12-31', 1), '2031-01-01');
});

test('a birthday runs from five days before to the day after', () => {
  assert.deepEqual(span(booking(), birthday), { first: '2030-05-06', last: '2030-05-12' });
});

test('under way from the first build day to the tidying day; never when switched off', () => {
  assert.equal(underWay(booking(), birthday, '2030-05-05'), false);
  assert.equal(underWay(booking(), birthday, '2030-05-06'), true);
  assert.equal(underWay(booking(), birthday, '2030-05-12'), true);
  assert.equal(underWay(booking(), birthday, '2030-05-13'), false);
  assert.equal(underWay(booking({ off: true }), birthday, '2030-05-08'), false);
});

test('a good calendar comes through clean, with defaults filled in and unknown settings dropped', () => {
  const { plan, problems } = clean({ bookings: [booking({ settings: { name: ' Kid ', age: '4', colour: 'red' } })] }, catalogue);
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.bookings[0].settings, { name: 'Kid', age: 4, place: 'across' });
});

test('what is wrong is said, so nothing bad is saved', () => {
  const bad = (bookings) => clean({ bookings }, catalogue).problems.join(' ');
  assert.match(bad([booking({ day: '2030-02-30' })]), /not a date/);
  assert.match(bad([booking({ story: 'dragon' })]), /no story called/);
  assert.match(bad([booking({ id: 'Has Spaces' })]), /lower-case/);
  assert.match(bad([booking(), booking()]), /used twice/);
  assert.match(bad([booking({ settings: { name: 'x'.repeat(50) } })]), /longer than 40/);
  assert.match(clean({ nothing: true }, catalogue).problems.join(' '), /no list of bookings/);
  assert.match(clean(null, catalogue).problems.join(' '), /no list of bookings/);
});

test('numbers are kept within their limits; a choice outside the list becomes the default', () => {
  const { plan } = clean({ bookings: [booking({ settings: { name: 'Kid', age: 99, place: 'on the moon' } })] }, catalogue);
  assert.equal(plan.bookings[0].settings.age, 12);
  assert.equal(plan.bookings[0].settings.place, 'across');
});

test('a yearly story comes round every year, from its first year on', () => {
  const lucia = { title: 'Lucia', buildDays: 1, revealHour: 6, tidyDays: 0, settings: [], repeat: 'yearly', zone: 'across' };
  const one = { id: 'lucia', story: 'lucia', day: '2026-12-13', settings: {} };
  assert.deepEqual(
    occurrences(one, lucia, '2026-12-01', '2028-01-31').map((o) => o.day),
    ['2026-12-13', '2027-12-13'],
  );
  assert.deepEqual(occurrences(one, lucia, '2026-01-01', '2026-06-30'), []);
  const once = { ...birthday, repeat: undefined }; // (a story that comes only once)
  assert.deepEqual(occurrences(booking(), once, '2030-01-01', '2031-12-31'), [{ day: '2030-05-11', years: 0 }]);
  // The birthday is yearly: Kid is booked once and comes round every year.
  assert.deepEqual(occurrences(booking(), birthday, '2030-01-01', '2031-12-31').map((o) => o.years), [0, 1]);
});

test('two stories on the same ground at the same time clash; on different ground they do not', () => {
  const cat = { stories: { birthday: { ...birthday, zone: '{place}' } } };
  const a = booking({ id: 'a', settings: { name: 'A', age: 2, place: 'across' } });
  const b = booking({ id: 'b', day: '2030-05-13', settings: { name: 'B', age: 3, place: 'left' } });
  const c = booking({ id: 'c', day: '2030-05-14', settings: { name: 'C', age: 3, place: 'right' } });
  assert.equal(zoneOf(a, cat.stories.birthday), 'across');
  const plan = { bookings: [a, b, c] };
  assert.deepEqual(clashes(a, plan, cat, '2030-01-01', '2030-12-31').map((x) => x.other.id), ['b']); // (across covers left)
  assert.deepEqual(clashes(c, plan, cat, '2030-01-01', '2030-12-31'), []);
});
test('a story as long as its booking says (lasts): its span grows with the days', async () => {
  const { span, extraDays } = await import('../slowfire_hub/web/planner/plan.mjs');
  const story = { buildDays: 0, tidyDays: 0, lasts: 'days', settings: [{ key: 'days', type: 'number', default: 3 }] };
  assert.equal(extraDays({ day: '2026-12-08', settings: { days: 5 } }, story), 4);
  assert.deepEqual(span({ day: '2026-12-08', settings: { days: 5 } }, story), { first: '2026-12-08', last: '2026-12-12' });
  assert.equal(extraDays({ day: '2026-12-08', settings: {} }, story), 2, 'the default when not set');
  assert.equal(extraDays({ day: '2026-12-08', settings: { days: 5 } }, { buildDays: 5, tidyDays: 1 }), 0);
});

test("a text setting takes its story's max (at most 40); without one, 40", () => {
  const banner = {
    title: 'Banner',
    settings: [{ key: 'text', label: 'Words', type: 'text', default: '', max: 28 }],
    zone: 'right',
    buildDays: 0,
    revealHour: 7,
    tidyDays: 0,
  };
  const withBanner = { ...catalogue, stories: { ...catalogue.stories, banner } };
  const book = (text) => clean({ bookings: [{ id: 'b', story: 'banner', day: '2030-12-13', settings: { text } }] }, withBanner);
  assert.deepEqual(book('Grattis Alve!').problems, []);
  assert.equal(book('x'.repeat(28)).plan.bookings[0].settings.text.length, 28);
  assert.match(book('x'.repeat(29)).problems.join(' '), /longer than 28 letters/);
  const wide = { ...withBanner, stories: { banner: { ...banner, settings: [{ ...banner.settings[0], max: 99 }] } } };
  assert.match(clean({ bookings: [{ id: 'b', story: 'banner', day: '2030-12-13', settings: { text: 'x'.repeat(41) } }] }, wide).problems.join(' '), /longer than 40 letters/);
  // (the birthday's name has no max: 40, as before)
  assert.deepEqual(clean({ bookings: [booking({ settings: { name: 'x'.repeat(40), age: 4 } })] }, catalogue).problems, []);
});

test('a one-day banner across warns against a birthday across or left on its ground; right does not', () => {
  const banner = {
    title: 'Banner',
    settings: [
      { key: 'text', label: 'Words', type: 'text', default: '', max: 28 },
      { key: 'place', label: 'Where', type: 'choice', choices: ['right', 'across'], default: 'right' },
    ],
    zone: '{place}',
    buildDays: 0,
    revealHour: 10,
    tidyDays: 0,
  };
  const cat = { ...catalogue, stories: { ...catalogue.stories, banner } };
  const flag = (place) => ({ id: 'flag', story: 'banner', day: '2030-05-11', settings: { text: 'Grattis Alve', place } });
  const party = (place, day = '2030-05-11') => ({ id: 'kid', story: 'birthday', day, settings: { name: 'Kid', age: 4, place } });
  const found = (mine, other) => clashes(mine, { bookings: [mine, other] }, cat, '2030-01-01', '2030-12-31').length;
  assert.equal(found(flag('across'), party('across')), 1);
  assert.equal(found(flag('across'), party('left')), 1);
  assert.equal(found(flag('right'), party('across')), 0);
  // (the birthday's five building days and its tidying day count too; the day after that, no)
  assert.equal(found(flag('across'), party('left', '2030-05-16')), 1);
  assert.equal(found(flag('across'), party('left', '2030-05-10')), 1);
  assert.equal(found(flag('across'), party('left', '2030-05-09')), 0);
});

test('the real banner (stories/banner.json): one day, 28 letters, right or across; across warns against a birthday', () => {
  const banner = catalogue.stories.banner;
  assert.equal(banner.repeat, undefined);
  assert.deepEqual(span({ day: '2030-05-11', settings: {} }, banner), { first: '2030-05-11', last: '2030-05-11' });
  const text = banner.settings.find((s) => s.key === 'text');
  assert.equal(text.max, 28);
  assert.deepEqual(banner.settings.find((s) => s.key === 'place').choices, ['right', 'across']);
  const flag = (place, text = 'Grattis Alve') => ({ id: 'flag', story: 'banner', day: '2030-05-11', settings: { text, place } });
  assert.deepEqual(clean({ bookings: [flag('across')] }, catalogue).problems, []);
  assert.match(clean({ bookings: [flag('across', 'x'.repeat(29))] }, catalogue).problems.join(' '), /longer than 28 letters/);
  const party = (place) => ({ id: 'kid', story: 'birthday', day: '2030-05-11', settings: { name: 'Kid', age: 4, place } });
  const found = (mine, other) => clashes(mine, { bookings: [mine, other] }, catalogue, '2030-01-01', '2030-12-31').length;
  assert.equal(found(flag('across'), party('across')), 1);
  assert.equal(found(flag('across'), party('left')), 1);
  assert.equal(found(flag('right'), party('across')), 0);
});
