// Run with: node --test
// Text the banner cannot draw (emoji, line breaks; slowfire's cleanText, 11 Dec 2026). A save with
// it is refused with the same words the TV and the phone use. A calendar saved before is still
// read, cleaned as it is read, and the planner can save it again: it sends back the whole plan
// it got, so one old emoji must never block every later save.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../slowfire_hub/server/bridge.mjs';
import { createHub } from '../slowfire_hub/server/hub.mjs';

const WEB = fileURLToPath(new URL('../slowfire_hub/web', import.meta.url));
const temps = [];
const servers = [];
after(() => {
  servers.forEach((s) => s.close());
  temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const saved = {
  bookings: [
    { id: 'kid-2030', story: 'birthday', day: '2030-05-11', settings: { name: 'Alve 🎉\nGrattis', age: 4, place: 'across' } },
    { id: 'words', story: 'banner', day: '2030-06-01', settings: { text: 'x'.repeat(50), place: 'right' } },
    { id: 'only', story: 'banner', day: '2030-07-01', settings: { text: '🎉🎉', place: 'right' } },
  ],
};

async function planner() {
  const data = mkdtempSync(join(tmpdir(), 'slowfire-hub-old-text-'));
  temps.push(data);
  writeFileSync(join(data, 'plan.json'), JSON.stringify(saved));
  const h = createHub({ data, web: WEB, version: '0.6.0', bridge: createBridge({ base: 'http://nowhere', token: undefined }), log: () => {} });
  const base = await new Promise((resolve) => {
    const s = createServer(h.planner).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`));
    servers.push(s);
  });
  return async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: JSON.parse(await r.text()) };
  };
}

test('an old calendar with emoji and too long text is read cleaned, every booking kept, and saves again', async () => {
  const admin = await planner();
  const got = await admin('/api/plan');
  assert.equal(got.status, 200);
  assert.deepEqual(got.json.bookings.map((b) => b.id), ['kid-2030', 'words', 'only']);
  const [kid, words, only] = got.json.bookings.map((b) => b.settings);
  assert.equal(kid.name, 'Alve Grattis');
  assert.equal(Array.from(words.text).length, 28);
  assert.equal(only.text, '', "empty after cleaning: the field's default");
  const again = await admin('/api/plan', { method: 'PUT', body: got.json });
  assert.equal(again.status, 200, JSON.stringify(again.json));
});

test('a new emoji is refused with the words the TV and the phone use', async () => {
  const admin = await planner();
  const plan = (await admin('/api/plan')).json;
  plan.bookings[1].settings.text = 'Hej 🎉';
  const refused = await admin('/api/plan', { method: 'PUT', body: plan });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.json.problems, ['Booking 2: Words on the banner (your own, up to 28 letters) has signs the banner cannot draw: 🎉.']);
  assert.equal((await admin('/api/plan')).json.bookings[1].settings.text, 'x'.repeat(28), 'nothing was saved');
});
