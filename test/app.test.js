import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { cloudTasksCleanup } from '../app/cloudtasks.js';
import { createApp } from '../app/server.js';
import {
  buildGroup, drawAssignments, keysFromMaster, open, randomBytes, toBase64Url,
} from '../app/public/crypto.js';

let server;
let base;
let postgres;

// Real Postgres compiled to WebAssembly, running inside the test process: no server to start.
before(async () => {
  postgres = new PGlite();
  const db = {
    query: async (text, params) => {
      const result = await postgres.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
    },
  };
  server = await createApp({ db, publicUrl: 'https://santa.example/' });
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  server.close();
  await postgres.close();
});

async function call(path, { method = 'GET', auth, body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(auth && { Authorization: `Bearer ${auth}` }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

const newToken = () => toBase64Url(randomBytes(32));

test('the draw gives every person exactly one gift and nobody draws themselves', () => {
  for (let round = 0; round < 500; round++) {
    const count = 3 + (round % 10);
    const receivers = drawAssignments(count);
    assert.deepEqual([...receivers].sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i));
    receivers.forEach((receiver, giver) => assert.notEqual(receiver, giver));
  }
});

test('full flow: create, join with the invite link, claim each name once', async () => {
  const names = ['Anna', 'Luca', 'Giulia', 'Marco', 'Sofia'];
  const description = 'Budget 20 €\nScambio alla cena del 24';
  const { master, body } = await buildGroup('Natale in famiglia', names, description);
  const created = await call('/api/groups', { method: 'POST', body });
  assert.equal(created.status, 200);
  const { code } = created.data;
  assert.match(code, /^[A-Z2-9]{6}$/);

  // Nothing readable reaches the server.
  const sent = JSON.stringify(body);
  for (const text of [...names, 'Natale', 'Budget', toBase64Url(master)]) assert.ok(!sent.includes(text));

  // Join like a participant who only has the invite link: the group code and the master key.
  const { data: { salt } } = await call(`/api/groups/${code}/salt`);
  const { auth, key } = await keysFromMaster(master);
  const group = await call(`/api/groups/${code}`, { auth });
  assert.equal(group.status, 200);
  assert.equal(await open(key, group.data.name, `${salt}|group`), 'Natale in famiglia');
  assert.equal(await open(key, group.data.description, `${salt}|description`), description);
  assert.ok(group.data.participants.every((p) => !p.claimed));

  const received = [];
  for (const [index, name] of names.entries()) {
    const token = newToken();
    const first = await call(`/api/groups/${code}/claim`, { method: 'POST', auth, body: { index, token } });
    assert.equal(first.status, 200);
    const receiver = await open(key, first.data.assignment, `${salt}|draw|${index}`);
    assert.notEqual(receiver, name);
    received.push(receiver);

    // Somebody else picking the same name is refused.
    const other = await call(`/api/groups/${code}/claim`, { method: 'POST', auth, body: { index, token: newToken() } });
    assert.equal(other.status, 409);
    // The same browser may retry until it confirms...
    const retry = await call(`/api/groups/${code}/claim`, { method: 'POST', auth, body: { index, token } });
    assert.equal(retry.data.assignment, first.data.assignment);
    // ...then the draw is erased and nobody can read it again.
    assert.equal((await call(`/api/groups/${code}/ack`, { method: 'POST', auth, body: { index, token } })).status, 200);
    const again = await call(`/api/groups/${code}/claim`, { method: 'POST', auth, body: { index, token } });
    assert.equal(again.status, 409);
  }
  assert.deepEqual(received.sort(), [...names].sort());

  const after = await call(`/api/groups/${code}`, { auth });
  assert.ok(after.data.participants.every((p) => p.claimed));
});

test('a wrong key is rejected and locked out after too many attempts', async () => {
  const { body } = await buildGroup('Ufficio', ['A', 'B', 'C']);
  const { data: { code } } = await call('/api/groups', { method: 'POST', body });
  const { auth: wrong } = await keysFromMaster(randomBytes(32));

  assert.equal((await call(`/api/groups/${code}`, { auth: wrong })).status, 401);
  assert.equal((await call(`/api/groups/${code}`)).status, 401);
  assert.equal((await call(`/api/groups/${code}/claim`, { method: 'POST', auth: wrong, body: { index: 0, token: newToken() } })).status, 401);
  for (let i = 0; i < 20; i++) await call(`/api/groups/${code}`, { auth: wrong });
  assert.equal((await call(`/api/groups/${code}`, { auth: wrong })).status, 429);
  // The lockout never shuts out who has the real link.
  assert.equal((await call(`/api/groups/${code}`, { auth: body.auth })).status, 200);

  // The count lives in the database: another instance (or a restarted one) keeps the lockout.
  const db = { query: async (t, p) => { const r = await postgres.query(t, p); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; } };
  const other = await createApp({ db });
  await new Promise((resolve) => other.listen(0, resolve));
  const response = await fetch(`http://localhost:${other.address().port}/api/groups/${code}`, { headers: { Authorization: `Bearer ${wrong}` } });
  await response.arrayBuffer();
  assert.equal(response.status, 429);
  other.close();
});

test('invalid requests are refused', async () => {
  const { body } = await buildGroup('Pochi', ['A', 'B', 'C']);
  assert.equal((await call('/api/groups', { method: 'POST', body: { ...body, participants: body.participants.slice(0, 2) } })).status, 400);
  assert.equal((await call('/api/groups', { method: 'POST', body: { ...body, name: 'in chiaro' } })).status, 400);
  assert.equal((await call('/api/groups', { method: 'POST', body: { ...body, description: 'in chiaro' } })).status, 400);
  assert.equal((await call('/api/groups/ZZZZZZ/salt')).status, 404);
});

test('a group without description stores a blob of the same size as one with it', async () => {
  const without = await buildGroup('Senza', ['A', 'B', 'C']);
  const withText = await buildGroup('Con', ['A', 'B', 'C'], 'Una descrizione');
  assert.equal(without.body.description.length, withText.body.description.length);
  assert.equal((await call('/api/groups', { method: 'POST', body: without.body })).status, 200);
});

test('two people choosing the same name at the same moment: only one gets it', async () => {
  const { body } = await buildGroup('Gara', ['A', 'B', 'C']);
  const { data: { code } } = await call('/api/groups', { method: 'POST', body });
  const attempts = await Promise.all(
    Array.from({ length: 8 }, () => call(`/api/groups/${code}/claim`, { method: 'POST', auth: body.auth, body: { index: 1, token: newToken() } })),
  );
  assert.equal(attempts.filter((a) => a.status === 200).length, 1);
  assert.equal(attempts.filter((a) => a.status === 409).length, 7);
});

test('claims left unconfirmed are erased and old groups deleted', async () => {
  const { body } = await buildGroup('Vecchio', ['A', 'B', 'C']);
  const { data: { code } } = await call('/api/groups', { method: 'POST', body });
  const token = newToken();
  await call(`/api/groups/${code}/claim`, { method: 'POST', auth: body.auth, body: { index: 0, token } });

  await postgres.query(`UPDATE participants SET claimed_at = now() - interval '11 minutes' WHERE group_code = $1 AND idx = 0`, [code]);
  assert.equal((await call(`/api/groups/${code}/claim`, { method: 'POST', auth: body.auth, body: { index: 0, token } })).status, 409);

  // Cleanup runs when the app starts (and then every minute).
  await postgres.query(`UPDATE groups SET created_at = now() - interval '121 days' WHERE code = $1`, [code]);
  const second = await createApp({ db: { query: async (t, p) => { const r = await postgres.query(t, p); return { rows: r.rows, rowCount: r.affectedRows }; } } });
  second.close();
  assert.equal((await call(`/api/groups/${code}/salt`)).status, 404);
});

test('serves the page and its self-hosted fonts under a CSP that allows them', async () => {
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /font-src 'self'/);
  const html = await page.text();
  const fonts = [...html.matchAll(/href="(\/fonts\/[^"]+)"/g)].map((match) => match[1]);
  assert.ok(fonts.length > 0);
  for (const url of [...fonts, '/style.css', '/app.js', '/boot.js', '/crypto.js', '/i18n.js', '/strings.js', '/favicon.svg']) {
    const response = await fetch(base + url);
    assert.equal(response.status, 200, url);
    await response.arrayBuffer();
  }
  const font = await fetch(base + fonts[0]);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.match(font.headers.get('cache-control'), /immutable/);
  await font.arrayBuffer();
});

test('search engines get robots.txt, a sitemap and absolute addresses in the page', async () => {
  const robots = await (await fetch(base + '/robots.txt')).text();
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/santa\.example\/sitemap\.xml/);
  const sitemap = await (await fetch(base + '/sitemap.xml')).text();
  assert.match(sitemap, /<loc>https:\/\/santa\.example\/it\/<\/loc>/);
  const html = await (await fetch(base + '/')).text();
  assert.ok(!html.includes('noindex'));
  assert.ok(!html.includes('%PUBLIC_URL%'));
  assert.match(html, /property="og:image" content="https:\/\/santa\.example\/og\.png"/);
  // No Accept-Language, like a crawler: English, and the page names itself as canonical.
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>Secret Santa – free online gift exchange generator<\/title>/);
  assert.match(html, /rel="canonical" href="https:\/\/santa\.example\/">/);
  assert.match(html, /<h1 class="display"><span data-i18n="home\.title">Draw a name\.<\/span>/);
  assert.ok(!/%[\w.]+%/.test(html));
  // Each language has its own address, written in that language whatever the browser asks for.
  const italian = await (await fetch(base + '/it/', { headers: { 'Accept-Language': 'en-GB' } })).text();
  assert.match(italian, /<html lang="it">/);
  assert.match(italian, /<title>Secret Santa – estrazione online gratis/);
  assert.match(italian, /name="description" content="Organizza un Secret Santa/);
  assert.match(italian, /rel="canonical" href="https:\/\/santa\.example\/it\/">/);
  assert.match(italian, /hreflang="en" href="https:\/\/santa\.example\/en\/">/);
  // Addresses used before, or typed without the final slash, move to the current one.
  for (const old of ['/?lang=it', '/it']) {
    const moved = await fetch(base + old, { redirect: 'manual' });
    assert.equal(moved.status, 301, old);
    assert.equal(moved.headers.get('location'), '/it/');
  }
  assert.match(italian, /data-i18n="steps\.1\.text">Nome e partecipanti\./);
  // At '/' an Italian browser is answered in Italian, at the same canonical address.
  const guessed = await fetch(base + '/?lang=xx', { headers: { 'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8' } });
  assert.equal(guessed.headers.get('vary'), 'Accept-Language');
  const guessedHtml = await guessed.text();
  assert.match(guessedHtml, /<html lang="it">/);
  assert.match(guessedHtml, /rel="canonical" href="https:\/\/santa\.example\/">/);
  const image = await fetch(base + '/og.png');
  assert.equal(image.headers.get('content-type'), 'image/png');
  await image.arrayBuffer();
});

test('creating groups is limited per client address', async () => {
  const db = { query: async (t, p) => { const r = await postgres.query(t, p); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; } };
  const limited = await createApp({ db, createLimit: 2 });
  await new Promise((resolve) => limited.listen(0, resolve));
  const url = `http://localhost:${limited.address().port}/api/groups`;
  const create = async (address) => {
    const { body } = await buildGroup('Limite', ['A', 'B', 'C']);
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.1, ${address}` }, body: JSON.stringify(body) });
    await response.arrayBuffer();
    return response.status;
  };
  assert.deepEqual([await create('203.0.113.1'), await create('203.0.113.1'), await create('203.0.113.1')], [200, 200, 429]);
  assert.equal(await create('203.0.113.2'), 200);
  // Without a public address there is no sitemap and the page carries no placeholder.
  const origin = `http://localhost:${limited.address().port}`;
  assert.equal((await fetch(origin + '/sitemap.xml')).status, 404);
  assert.ok(!(await (await fetch(origin + '/')).text()).includes('%PUBLIC_URL%'));
  limited.close();
});

test('an external scheduler can run the cleanup with its token, and every claim schedules one', async () => {
  const db = { query: async (t, p) => { const r = await postgres.query(t, p); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }; } };
  let scheduled = 0;
  const app = await createApp({ db, cleanupToken: 'segreto', scheduleCleanup: async () => { scheduled++; } });
  await new Promise((resolve) => app.listen(0, resolve));
  const origin = `http://localhost:${app.address().port}`;
  const cleanup = async (token, method = 'POST') => {
    const response = await fetch(`${origin}/internal/cleanup`, { method, headers: token ? { 'X-Cleanup-Token': token } : {} });
    await response.arrayBuffer();
    return response.status;
  };

  const { body } = await buildGroup('Pulizia', ['A', 'B', 'C']);
  const { code } = await (await fetch(`${origin}/api/groups`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const claimed = await fetch(`${origin}/api/groups/${code}/claim`, {
    method: 'POST', headers: { Authorization: `Bearer ${body.auth}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ index: 0, token: newToken() }),
  });
  assert.equal(claimed.status, 200);
  await claimed.arrayBuffer();
  assert.equal(scheduled, 1);

  await postgres.query(`UPDATE participants SET claimed_at = now() - interval '11 minutes' WHERE group_code = $1 AND idx = 0`, [code]);
  assert.deepEqual([await cleanup(''), await cleanup('sbagliato'), await cleanup('segreto', 'GET')], [403, 403, 403]);
  const { rows: [before] } = await postgres.query('SELECT assignment FROM participants WHERE group_code = $1 AND idx = 0', [code]);
  assert.ok(before.assignment);
  assert.equal(await cleanup('segreto'), 200);
  const { rows: [after] } = await postgres.query('SELECT assignment FROM participants WHERE group_code = $1 AND idx = 0', [code]);
  assert.equal(after.assignment, null);
  app.close();

  // Without a token the endpoint does not exist.
  assert.equal((await fetch(`${base}/internal/cleanup`, { method: 'POST' })).status, 404);
});

test('Cloud Tasks gets one task per minute, after the grace period, carrying the cleanup token', async () => {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith('http://metadata')) return new Response(JSON.stringify({ access_token: 'ya29.x', expires_in: 3600 }));
    return new Response('{}', { status: calls.filter((c) => c.url.includes('cloudtasks')).length === 1 ? 200 : 409 });
  };
  const queue = 'projects/p/locations/europe-west1/queues/cleanup';
  const schedule = cloudTasksCleanup({ queue, url: 'https://santa.example/internal/cleanup', token: 'segreto', delaySeconds: 600, fetch });
  const start = Date.now();
  await schedule();
  await schedule(); // same minute: Cloud Tasks answers 409, which is fine

  assert.equal(calls.filter((c) => c.url.startsWith('http://metadata')).length, 1); // the access token is reused
  const tasks = calls.filter((c) => c.url === `https://cloudtasks.googleapis.com/v2/${queue}/tasks`);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].options.headers.Authorization, 'Bearer ya29.x');
  const { task } = JSON.parse(tasks[0].options.body);
  assert.equal(task.httpRequest.url, 'https://santa.example/internal/cleanup');
  assert.equal(task.httpRequest.headers['X-Cleanup-Token'], 'segreto');
  const at = Date.parse(task.scheduleTime);
  assert.ok(at >= start + 630_000 && at <= start + 700_000);
  assert.equal(task.name, `${queue}/tasks/cleanup-${at}`);

  const failing = cloudTasksCleanup({ queue, url: 'u', token: 't', delaySeconds: 600, fetch: async (url) => new Response(url.startsWith('http://metadata') ? '{"access_token":"a","expires_in":3600}' : 'denied', { status: url.startsWith('http://metadata') ? 200 : 403 }) });
  await assert.rejects(failing(), /HTTP 403/);
});
