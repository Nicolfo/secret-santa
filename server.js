// Secret Santa server.
//
// The server is a "blind" store: every name and every draw arrives already encrypted by the
// browser (AES-GCM, key derived from the group password). The key and the password never reach
// the server, so neither the database nor the logs are enough to read a draw.
// The server only knows: how many participants a group has and which positions were claimed.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const CODE_LENGTH = 6;
const MAX_PARTICIPANTS = 100;
const MAX_BODY = 256 * 1024;
// After a name is claimed the encrypted draw stays only until the browser confirms it was shown,
// or for this long if the confirmation never arrives. Then it is erased for good.
const CLAIM_GRACE_MS = 10 * 60 * 1000;
const MAX_AUTH_FAILURES = 20;
const AUTH_FAILURE_WINDOW_MS = 10 * 60 * 1000;

// base64url, exact sizes: blob = 12 (iv) + 64 (padded text) + 16 (tag) bytes.
const BLOB = /^[A-Za-z0-9_-]{123}$/;
// Group description: 12 + 1024 + 16 bytes.
const DESCRIPTION_BLOB = /^[A-Za-z0-9_-]{1403}$/;
const SALT = /^[A-Za-z0-9_-]{22}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/crypto.js': ['crypto.js', 'text/javascript; charset=utf-8'],
  '/style.css':['style.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const sha256 = (text) => createHash('sha256').update(text).digest();
const sameHash = (a, b) => a != null && b != null && a.length === b.length && timingSafeEqual(a, b);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  // secure_delete overwrites erased draws with zeros instead of leaving them in free pages.
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS groups (
      code       TEXT PRIMARY KEY,
      salt       TEXT NOT NULL,
      auth_hash  BLOB NOT NULL,
      name       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS participants (
      group_code TEXT NOT NULL REFERENCES groups(code) ON DELETE CASCADE,
      idx        INTEGER NOT NULL,
      name       TEXT NOT NULL,
      assignment TEXT,
      claim_hash BLOB,
      claimed_at INTEGER,
      PRIMARY KEY (group_code, idx)
    );
  `);
  // Databases created before the description existed.
  const columns = db.prepare('PRAGMA table_info(groups)').all().map((column) => column.name);
  if (!columns.includes('description')) db.exec('ALTER TABLE groups ADD COLUMN description TEXT');
  return db;
}

export function createApp({ dbPath = ':memory:', groupTtlDays = 120 } = {}) {
  const db = openDatabase(dbPath);
  const files = Object.fromEntries(
    Object.entries(STATIC).map(([url, [file, type]]) => [url, { body: readFileSync(path.join(ROOT, 'public', file)), type }]),
  );
  const authFailures = new Map(); // group code -> { count, resetAt }

  const q = {
    insertGroup: db.prepare('INSERT INTO groups (code, salt, auth_hash, name, description, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    insertParticipant: db.prepare('INSERT INTO participants (group_code, idx, name, assignment) VALUES (?, ?, ?, ?)'),
    group: db.prepare('SELECT code, salt, auth_hash, name, description FROM groups WHERE code = ?'),
    participants: db.prepare('SELECT idx, name, claimed_at FROM participants WHERE group_code = ? ORDER BY idx'),
    participant: db.prepare('SELECT assignment, claim_hash, claimed_at FROM participants WHERE group_code = ? AND idx = ?'),
    claim: db.prepare('UPDATE participants SET claim_hash = ?, claimed_at = ? WHERE group_code = ? AND idx = ? AND claimed_at IS NULL'),
    erase: db.prepare('UPDATE participants SET assignment = NULL WHERE group_code = ? AND idx = ?'),
    eraseStale: db.prepare('UPDATE participants SET assignment = NULL WHERE assignment IS NOT NULL AND claimed_at < ?'),
    deleteOldGroups: db.prepare('DELETE FROM groups WHERE created_at < ?'),
  };

  function cleanup() {
    const now = Date.now();
    q.eraseStale.run(now - CLAIM_GRACE_MS);
    if (groupTtlDays > 0) q.deleteOldGroups.run(now - groupTtlDays * 86_400_000);
    for (const [code, entry] of authFailures) if (entry.resetAt < now) authFailures.delete(code);
  }
  cleanup();
  const timer = setInterval(cleanup, 60_000);
  timer.unref();

  function newCode() {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!q.group.get(code)) return code;
    }
    throw new HttpError(503, 'Impossibile generare un codice, riprova');
  }

  function createGroup(body) {
    const { salt, auth, name, description, participants } = body ?? {};
    if (!SALT.test(salt) || !TOKEN.test(auth) || !BLOB.test(name) || !DESCRIPTION_BLOB.test(description)) throw new HttpError(400, 'Richiesta non valida');
    if (!Array.isArray(participants) || participants.length < 3 || participants.length > MAX_PARTICIPANTS) {
      throw new HttpError(400, `Servono da 3 a ${MAX_PARTICIPANTS} partecipanti`);
    }
    for (const p of participants) {
      if (!BLOB.test(p?.name) || !BLOB.test(p?.assignment)) throw new HttpError(400, 'Richiesta non valida');
    }
    const code = newCode();
    db.exec('BEGIN');
    try {
      q.insertGroup.run(code, salt, sha256(auth), name, description, Date.now());
      participants.forEach((p, idx) => q.insertParticipant.run(code, idx, p.name, p.assignment));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { code };
  }

  function findGroup(code) {
    const group = q.group.get(code);
    if (!group) throw new HttpError(404, 'Gruppo non trovato');
    return group;
  }

  // Proof of knowing the group password: the browser sends a token derived from it,
  // the database only holds the hash of that token.
  function authorize(req, group) {
    const now = Date.now();
    let entry = authFailures.get(group.code);
    if (entry && entry.resetAt < now) entry = undefined;
    if (entry && entry.count >= MAX_AUTH_FAILURES) throw new HttpError(429, 'Troppi tentativi, riprova tra qualche minuto');
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    if (token && sameHash(sha256(token), Buffer.from(group.auth_hash))) return;
    authFailures.set(group.code, { count: (entry?.count ?? 0) + 1, resetAt: entry?.resetAt ?? now + AUTH_FAILURE_WINDOW_MS });
    throw new HttpError(401, 'Password errata');
  }

  function groupView(group) {
    return {
      name: group.name,
      description: group.description,
      participants: q.participants.all(group.code).map((p) => ({ index: p.idx, name: p.name, claimed: p.claimed_at != null })),
    };
  }

  function readClaim(group, body) {
    const { index, token } = body ?? {};
    if (!Number.isInteger(index) || !TOKEN.test(token)) throw new HttpError(400, 'Richiesta non valida');
    const row = q.participant.get(group.code, index);
    if (!row) throw new HttpError(404, 'Partecipante non trovato');
    return { index, hash: sha256(token), row };
  }

  // First claim wins. The same browser may repeat the request (same token) if the answer got
  // lost, until it confirms with /ack or the grace period ends. Nobody else can.
  function claim(group, body) {
    const { index, hash, row } = readClaim(group, body);
    const now = Date.now();
    if (row.claimed_at == null) {
      q.claim.run(hash, now, group.code, index);
      return { assignment: row.assignment };
    }
    const stillReadable = row.assignment != null && now - row.claimed_at < CLAIM_GRACE_MS;
    if (stillReadable && sameHash(hash, Buffer.from(row.claim_hash))) return { assignment: row.assignment };
    throw new HttpError(409, 'Questo nome è già stato scelto');
  }

  function ack(group, body) {
    const { index, hash, row } = readClaim(group, body);
    if (row.claim_hash == null || !sameHash(hash, Buffer.from(row.claim_hash))) throw new HttpError(403, 'Non autorizzato');
    q.erase.run(group.code, index);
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
    if (pathname === '/api/groups' && req.method === 'POST') return createGroup(await readJson(req));
    const match = /^\/api\/groups\/([A-Z2-9]{6})(\/salt|\/claim|\/ack)?$/.exec(pathname);
    if (!match) throw new HttpError(404, 'Non trovato');
    const [, code, action] = match;
    const group = findGroup(code);
    if (action === '/salt' && req.method === 'GET') return { salt: group.salt };
    authorize(req, group);
    if (!action && req.method === 'GET') return groupView(group);
    if (action === '/claim' && req.method === 'POST') return claim(group, await readJson(req));
    if (action === '/ack' && req.method === 'POST') return ack(group, await readJson(req));
    throw new HttpError(405, 'Metodo non consentito');
  }

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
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
    const file = files[pathname];
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }).end('Non trovato');
      return;
    }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': file.type, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  });
  server.on('close', () => {
    clearInterval(timer);
    db.close();
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  const server = createApp({
    dbPath: process.env.DB_PATH ?? path.join(ROOT, 'data', 'secret-santa.db'),
    groupTtlDays: Number(process.env.GROUP_TTL_DAYS ?? 120),
  });
  server.listen(port, () => console.log(`secret-santa in ascolto sulla porta ${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
}
