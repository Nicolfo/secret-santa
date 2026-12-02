#!/usr/bin/env node
// One-off: copies the groups of the earlier SQLite-based version (a .db file) into Postgres.
//
//   DATABASE_URL=postgresql://... node scripts/migrate-from-sqlite.js path/to/secret-santa.db
//
// The Postgres tables must already exist (start the app once against that database).
// Groups whose code is already present are skipped, so the script can be run again safely.
// Everything copied is ciphertext: invite links keep working, only the hostname changes.
import { DatabaseSync } from 'node:sqlite';
import { connect } from '../app/db.js';

const [file] = process.argv.slice(2);
if (!file || !process.env.DATABASE_URL) {
  console.error('Uso: DATABASE_URL=postgresql://... node scripts/migrate-from-sqlite.js <file.db>');
  process.exit(1);
}

const source = new DatabaseSync(file, { readOnly: true });
const target = connect(process.env.DATABASE_URL);
const toDate = (ms) => (ms == null ? null : new Date(ms));
let copied = 0;
let skipped = 0;

try {
  for (const group of source.prepare('SELECT * FROM groups').all()) {
    const participants = source.prepare('SELECT * FROM participants WHERE group_code = ? ORDER BY idx').all(group.code);
    // One statement per group: the group and its participants are copied together or not at all.
    const { rowCount } = await target.query(
      `WITH new_group AS (
         INSERT INTO groups (code, salt, auth_hash, name, description, created_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (code) DO NOTHING RETURNING code
       )
       INSERT INTO participants (group_code, idx, name, assignment, claim_hash, claimed_at)
       SELECT new_group.code, item.idx, item.name, item.assignment, item.claim_hash, item.claimed_at
       FROM new_group, unnest($7::int[], $8::text[], $9::text[], $10::bytea[], $11::timestamptz[])
         AS item(idx, name, assignment, claim_hash, claimed_at)`,
      [
        group.code, group.salt, Buffer.from(group.auth_hash), group.name, group.description ?? null, toDate(group.created_at),
        participants.map((p) => p.idx),
        participants.map((p) => p.name),
        participants.map((p) => p.assignment),
        participants.map((p) => (p.claim_hash ? Buffer.from(p.claim_hash) : null)),
        participants.map((p) => toDate(p.claimed_at)),
      ],
    );
    if (rowCount > 0) copied++;
    else skipped++;
  }
  console.log(`Gruppi copiati: ${copied}, già presenti: ${skipped}`);
} finally {
  await target.close();
}
