// Secret Santa server.
//
// The server is a "blind" store: every name and every draw arrives already encrypted by the
// browser (AES-GCM, with a random key that travels only in the invite link). The key never reaches
// the server, so neither the database nor the logs are enough to read a draw.
// The server only knows: how many participants a group has and which positions were claimed.
import http from 'node:http';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudTasksCleanup } from './cloudtasks.js';
import { connect } from './db.js';
import { STRINGS } from './public/strings.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const CODE_LENGTH = 6;
const MAX_PARTICIPANTS = 100;
const MAX_BODY = 256 * 1024;
// After a name is claimed the encrypted draw stays only until the browser confirms it was shown,
// or for this long if the confirmation never arrives. Then it is erased for good.
const CLAIM_GRACE_SECONDS = 10 * 60;
const CLAIM_GRACE = `${CLAIM_GRACE_SECONDS} seconds`; // Postgres interval
const MAX_AUTH_FAILURES = 20;
const AUTH_FAILURE_WINDOW_SECONDS = 10 * 60;
const CREATE_WINDOW_SECONDS = 60 * 60;

// base64url, exact sizes: blob = 12 (iv) + 64 (padded text) + 16 (tag) bytes.
const BLOB = /^[A-Za-z0-9_-]{123}$/;
// Group description: 12 + 1024 + 16 bytes.
const DESCRIPTION_BLOB = /^[A-Za-z0-9_-]{1403}$/;
const SALT = /^[A-Za-z0-9_-]{22}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

// Font files never change under the same name: browsers may keep them.
const FOREVER = 'public, max-age=31536000, immutable';

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/boot.js': ['boot.js', 'text/javascript; charset=utf-8'],
  '/crypto.js': ['crypto.js', 'text/javascript; charset=utf-8'],
  '/i18n.js': ['i18n.js', 'text/javascript; charset=utf-8'],
  '/strings.js': ['strings.js', 'text/javascript; charset=utf-8'],
  '/style.css':['style.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/og.png': ['og.png', 'image/png'],
  ...Object.fromEntries(
    ['bricolage-grotesque-latin', 'bricolage-grotesque-latin-ext', 'dm-sans-latin', 'dm-sans-latin-ext']
      .map((name) => [`/fonts/${name}.woff2`, [`fonts/${name}.woff2`, 'font/woff2', FOREVER]]),
  ),
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  // Browsers honour this only over HTTPS, so it is harmless on localhost.
  'Strict-Transport-Security': 'max-age=31536000',
};

const sha256 = (text) => createHash('sha256').update(text).digest();
const sameHash = (a, b) => a != null && b != null && a.length === b.length && timingSafeEqual(a, b);

const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

// index.html in one language, as the browser would leave it after i18n.js: search engines and link previews
// get the title, the description and the home page without running any script.
// `address` is where this version lives ('/' or '/it/'): it becomes the canonical address.
function writePage(template, lang, address) {
  const say = (key) => (typeof STRINGS[lang][key] === 'string' ? escapeHtml(STRINGS[lang][key]) : '');
  return Buffer.from(
    template
      .replaceAll('%LANG%', lang)
      .replaceAll('%PAGE%', address)
      .replace(/%([a-z][\w.]*)%/g, (_, key) => say(key))
      .replace(/data-i18n="([^"]+)"[^>]*>(?=<\/)/g, (tag, key) => tag + say(key)),
  );
}

// Same rule as i18n.js: Italian for Italian browsers, English for everybody else (crawlers included).
const preferredLang = (header) => (String(header ?? '').trim().toLowerCase().startsWith('it') ? 'it' : 'en');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS groups (
     code        TEXT PRIMARY KEY,
     salt        TEXT NOT NULL,
     auth_hash   BYTEA NOT NULL,
     name        TEXT NOT NULL,
     description TEXT,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS participants (
     group_code TEXT NOT NULL REFERENCES groups(code) ON DELETE CASCADE,
     idx        INTEGER NOT NULL,
     name       TEXT NOT NULL,
     assignment TEXT,
     claim_hash BYTEA,
     claimed_at TIMESTAMPTZ,
     PRIMARY KEY (group_code, idx)
   )`,
  // Counters for the rate limits. They live in the database, not in the process, so every instance
  // shares them and a restart (or scaling to zero) does not reset them.
  `CREATE TABLE IF NOT EXISTS rate_limits (
     key      TEXT PRIMARY KEY,
     count    INTEGER NOT NULL,
     reset_at TIMESTAMPTZ NOT NULL
   )`,
];

// `db` is anything with `query(text, params) -> { rows, rowCount }` (see db.js).
// `cleanupToken` enables POST /internal/cleanup (header X-Cleanup-Token), for an external scheduler.
// `scheduleCleanup`, if given, is awaited after every claim: it must make sure the cleanup runs once the
// grace period is over (see cloudtasks.js).
export async function createApp({ db, groupTtlDays = 120, publicUrl = '', createLimit = 30, cleanupToken = '', scheduleCleanup = null }) {
  for (const statement of SCHEMA) await db.query(statement);
  const files = Object.fromEntries(
    Object.entries(STATIC).map(([url, [file, type, cache = 'no-cache']]) => [url, { body: readFileSync(path.join(ROOT, 'public', file)), type, cache }]),
  );
  // Search engines and link previews need absolute addresses. index.html marks them with %PUBLIC_URL%:
  // without a public address those lines are dropped and no sitemap is served.
  const site = publicUrl.replace(/\/+$/, '');
  const page = files['/'].body.toString('utf8');
  const template = site ? page.replaceAll('%PUBLIC_URL%', site) : page.split('\n').filter((line) => !line.includes('%PUBLIC_URL%')).join('\n');
  delete files['/'];
  // '/' answers in the language of the browser, '/it/' and '/en/' always in their own: each one names itself
  // as canonical, so a search engine keeps them apart instead of seeing the same page three times.
  const home = Object.fromEntries(Object.keys(STRINGS).map((lang) => [lang, {
    guessed: writePage(template, lang, '/'),
    asked: writePage(template, lang, `/${lang}/`),
  }]));
  const text = (body, type) => ({ body: Buffer.from(body), type, cache: 'no-cache' });
  files['/robots.txt'] = text(`User-agent: *\nAllow: /\nDisallow: /api/\n${site ? `\nSitemap: ${site}/sitemap.xml\n` : ''}`, 'text/plain; charset=utf-8');
  if (site) {
    const pages = ['/', '/it/', '/en/'];
    const alternates = [['x-default', '/'], ['it', '/it/'], ['en', '/en/']]
      .map(([lang, url]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${site}${url}"/>`).join('\n');
    files['/sitemap.xml'] = text(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
      pages.map((url) => `  <url>\n    <loc>${site}${url}</loc>\n${alternates}\n  </url>`).join('\n') +
      '\n</urlset>\n',
      'application/xml; charset=utf-8',
    );
  }
  // Counts one more event for `key` and returns the count inside the current window.
  // One statement, so concurrent requests on different instances cannot both slip under the limit.
  async function bump(key, windowSeconds) {
    const { rows } = await db.query(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1, now() + make_interval(secs => $2))
       ON CONFLICT (key) DO UPDATE SET
         count    = CASE WHEN rate_limits.reset_at < now() THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at < now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
       RETURNING count`,
      [key, windowSeconds],
    );
    return rows[0].count;
  }

  async function cleanup() {
    await db.query(
      `UPDATE participants SET assignment = NULL WHERE assignment IS NOT NULL AND claimed_at < now() - $1::interval`,
      [CLAIM_GRACE],
    );
    if (groupTtlDays > 0) await db.query(`DELETE FROM groups WHERE created_at < now() - make_interval(days => $1)`, [groupTtlDays]);
    await db.query('DELETE FROM rate_limits WHERE reset_at < now()');
  }
  await cleanup();
  const timer = setInterval(() => cleanup().catch((err) => console.error('cleanup failed:', err.message)), 60_000);
  timer.unref();

  function newCode() {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    return code;
  }

  // Creating a group needs no account, so the only brake on filling the database is a limit per address.
  // Behind a reverse proxy the client is the last hop the proxy recorded; the header is trusted as it is,
  // so the app must not be reachable directly when the limit matters.
  // Only a hash of the address is stored.
  async function limitCreation(req) {
    if (createLimit <= 0) return;
    const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim();
    const address = forwarded || req.socket.remoteAddress || 'unknown';
    const count = await bump(`create:${sha256(address).toString('base64url')}`, CREATE_WINDOW_SECONDS);
    if (count > createLimit) throw new HttpError(429, 'Troppi gruppi creati, riprova più tardi');
  }

  async function createGroup(body) {
    const { salt, auth, name, description, participants } = body ?? {};
    if (!SALT.test(salt) || !TOKEN.test(auth) || !BLOB.test(name) || !DESCRIPTION_BLOB.test(description)) throw new HttpError(400, 'Richiesta non valida');
    if (!Array.isArray(participants) || participants.length < 3 || participants.length > MAX_PARTICIPANTS) {
      throw new HttpError(400, `Servono da 3 a ${MAX_PARTICIPANTS} partecipanti`);
    }
    for (const p of participants) {
      if (!BLOB.test(p?.name) || !BLOB.test(p?.assignment)) throw new HttpError(400, 'Richiesta non valida');
    }
    // One statement, so the group and its participants are stored together or not at all.
    // No row inserted means the random code is already taken: try another one.
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = newCode();
      const { rowCount } = await db.query(
        `WITH new_group AS (
           INSERT INTO groups (code, salt, auth_hash, name, description) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (code) DO NOTHING RETURNING code
         )
         INSERT INTO participants (group_code, idx, name, assignment)
         SELECT new_group.code, item.position - 1, item.name, item.assignment
         FROM new_group, unnest($6::text[], $7::text[]) WITH ORDINALITY AS item(name, assignment, position)`,
        [code, salt, sha256(auth), name, description, participants.map((p) => p.name), participants.map((p) => p.assignment)],
      );
      if (rowCount > 0) return { code };
    }
    throw new HttpError(503, 'Impossibile generare un codice, riprova');
  }

  async function findGroup(code) {
    const { rows } = await db.query('SELECT code, salt, auth_hash, name, description FROM groups WHERE code = $1', [code]);
    if (!rows[0]) throw new HttpError(404, 'Gruppo non trovato');
    return rows[0];
  }

  // Proof of having the invite link: the browser sends a token derived from the key in it,
  // the database only holds the hash of that token.
  // The right token always gets in: the lockout only slows down guessing, so a stranger who knows
  // a group code cannot shut its members out by sending wrong tokens.
  async function authorize(req, group) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    if (token && sameHash(sha256(token), Buffer.from(group.auth_hash))) return;
    const failures = await bump(`auth:${group.code}`, AUTH_FAILURE_WINDOW_SECONDS);
    if (failures > MAX_AUTH_FAILURES) throw new HttpError(429, 'Troppi tentativi, riprova tra qualche minuto');
    throw new HttpError(401, 'Link di invito non valido');
  }

  async function groupView(group) {
    const { rows } = await db.query(
      'SELECT idx, name, claimed_at IS NOT NULL AS claimed FROM participants WHERE group_code = $1 ORDER BY idx',
      [group.code],
    );
    return {
      name: group.name,
      description: group.description,
      participants: rows.map((p) => ({ index: p.idx, name: p.name, claimed: p.claimed })),
    };
  }

  function readClaim(body) {
    const { index, token } = body ?? {};
    if (!Number.isInteger(index) || index < 0 || index >= MAX_PARTICIPANTS || !TOKEN.test(token)) throw new HttpError(400, 'Richiesta non valida');
    return { index, hash: sha256(token) };
  }

  // First claim wins: the UPDATE only matches a name nobody claimed yet, so two people choosing
  // the same name at the same moment cannot both get it. The same browser may repeat the request
  // (same token) if the answer got lost, until it confirms with /ack or the grace period ends.
  async function claim(group, body) {
    const { index, hash } = readClaim(body);
    const first = await db.query(
      `UPDATE participants SET claim_hash = $1, claimed_at = now()
       WHERE group_code = $2 AND idx = $3 AND claimed_at IS NULL RETURNING assignment`,
      [hash, group.code, index],
    );
    if (first.rows[0]) {
      // Awaited: on Cloud Run the CPU is paused as soon as the answer is sent. A failure only delays the
      // erasure until the next cleanup, so it does not fail the claim.
      if (scheduleCleanup) await scheduleCleanup().catch((err) => console.error('cleanup not scheduled:', err.message));
      return { assignment: first.rows[0].assignment };
    }
    const retry = await db.query(
      `SELECT assignment, (claim_hash = $1 AND claimed_at > now() - $4::interval) AS readable
       FROM participants WHERE group_code = $2 AND idx = $3`,
      [hash, group.code, index, CLAIM_GRACE],
    );
    if (!retry.rows[0]) throw new HttpError(404, 'Partecipante non trovato');
    const { assignment, readable } = retry.rows[0];
    if (assignment != null && readable) return { assignment };
    throw new HttpError(409, 'Questo nome è già stato scelto');
  }

  async function ack(group, body) {
    const { index, hash } = readClaim(body);
    const { rowCount } = await db.query(
      'UPDATE participants SET assignment = NULL WHERE group_code = $1 AND idx = $2 AND claim_hash = $3',
      [group.code, index, hash],
    );
    if (rowCount === 0) throw new HttpError(403, 'Non autorizzato');
    return { ok: true };
  }

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Richiesta troppo grande');
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'JSON non valido');
    }
  }

  async function api(req, pathname) {
    if (pathname === '/api/groups' && req.method === 'POST') {
      await limitCreation(req);
      return createGroup(await readJson(req));
    }
    const match = /^\/api\/groups\/([A-Z2-9]{6})(\/salt|\/claim|\/ack)?$/.exec(pathname);
    if (!match) throw new HttpError(404, 'Non trovato');
    const [, code, action] = match;
    const group = await findGroup(code);
    if (action === '/salt' && req.method === 'GET') return { salt: group.salt };
    await authorize(req, group);
    if (!action && req.method === 'GET') return groupView(group);
    if (action === '/claim' && req.method === 'POST') return claim(group, await readJson(req));
    if (action === '/ack' && req.method === 'POST') return ack(group, await readJson(req));
    throw new HttpError(405, 'Metodo non consentito');
  }

  const server = http.createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      return;
    }
    if (pathname === '/readyz') {
      const ready = await db.query('SELECT 1').then(() => true, () => false);
      res.writeHead(ready ? 200 : 503, { 'Content-Type': 'text/plain' }).end(ready ? 'ok' : 'database non raggiungibile');
      return;
    }
    if (pathname === '/internal/cleanup' && cleanupToken) {
      const given = Buffer.from(String(req.headers['x-cleanup-token'] ?? ''));
      const allowed = req.method === 'POST' && sameHash(sha256(given), sha256(cleanupToken));
      const ok = allowed && (await cleanup().then(() => true, (err) => (console.error('cleanup failed:', err.message), false)));
      res.writeHead(allowed ? (ok ? 200 : 500) : 403, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(ok ? 'ok' : 'no');
      return;
    }
    if (pathname.startsWith('/api/')) {
      let status = 200;
      let payload;
      try {
        payload = await api(req, pathname);
      } catch (err) {
        status = err instanceof HttpError ? err.status : 500;
        payload = { error: err instanceof HttpError ? err.message : 'Errore interno' };
        if (status === 500) console.error(err);
      }
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
      return;
    }
    const pathLang = /^\/([a-z]+)\/?$/.exec(pathname)?.[1] ?? '';
    if ((pathname === '/' || Object.hasOwn(home, pathLang)) && (req.method === 'GET' || req.method === 'HEAD')) {
      // Addresses used before, or typed without the final slash ('/?lang=it', '/it'), move to the current one.
      const queryLang = pathname === '/' ? searchParams.get('lang') ?? '' : '';
      const moved = Object.hasOwn(home, queryLang) ? queryLang : pathLang && !pathname.endsWith('/') ? pathLang : '';
      if (moved) {
        res.writeHead(301, { ...SECURITY_HEADERS, Location: `/${moved}/` }).end();
        return;
      }
      const body = pathLang ? home[pathLang].asked : home[preferredLang(req.headers['accept-language'])].guessed;
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Language' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    const file = files[pathname];
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end('Non trovato');
      return;
    }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': file.type, 'Cache-Control': file.cache });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  });
  server.on('close', () => clearInterval(timer));
  return server;
}

// The database may come up after the app (first install, node reboot): wait for it instead of crashing.
async function start(db, options) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await createApp({ db, ...options });
    } catch (err) {
      if (attempt === 30) throw err;
      console.error(`database non pronto (${err.message}), riprovo tra 2 secondi`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL mancante (es. postgresql://utente:password@host:5432/secret_santa)');
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 8080);
  const publicUrl = process.env.PUBLIC_URL ?? '';
  const cleanupToken = process.env.CLEANUP_TOKEN ?? '';
  const queue = process.env.CLOUD_TASKS_QUEUE ?? '';
  if (queue && (!publicUrl || !cleanupToken)) {
    console.error('CLOUD_TASKS_QUEUE needs PUBLIC_URL and CLEANUP_TOKEN as well');
    process.exit(1);
  }
  const db = connect(process.env.DATABASE_URL);
  const server = await start(db, {
    groupTtlDays: Number(process.env.GROUP_TTL_DAYS ?? 120),
    publicUrl,
    createLimit: Number(process.env.CREATE_LIMIT_PER_HOUR ?? 30),
    cleanupToken,
    scheduleCleanup: queue
      ? cloudTasksCleanup({
        queue,
        url: process.env.CLEANUP_URL || `${publicUrl.replace(/\/+$/, '')}/internal/cleanup`,
        token: cleanupToken,
        delaySeconds: CLAIM_GRACE_SECONDS,
      })
      : null,
  });
  server.listen(port, () => console.log(`secret-santa in ascolto sulla porta ${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => server.close(() => db.close().finally(() => process.exit(0))));
  }
}
