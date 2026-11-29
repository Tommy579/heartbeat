#!/usr/bin/env node
/**
 * Applique les migrations Supabase/Postgres dans l'ordre, avec un suivi
 * `public.schema_migrations` et un verrou consultatif (exécutions concurrentes
 * impossibles). Usage :
 *   node --env-file=.env scripts/migrate.mjs
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const LOCK_KEY = 8_162_026_001;

async function loadEnvFile() {
  if (process.env.DATABASE_URL) return;
  try {
    const contents = await readFile(path.join(ROOT, '.env'), 'utf8');
    for (const line of contents.split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, raw] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = raw.replace(/^["']|["']$/g, '');
    }
  } catch {
    // pas de .env : on s'appuie sur l'environnement du shell
  }
}

async function main() {
  await loadEnvFile();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL manquant. Utilisez --env-file=.env ou exportez la variable.');
    process.exit(1);
  }

  const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).sort();
  const client = new Client({
    connectionString: url,
    application_name: 'heartbeat-migrate',
    ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
  });

  await client.connect();
  try {
    await client.query(`create table if not exists public.schema_migrations (
      version    text primary key,
      applied_at timestamptz not null default now()
    )`);
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);

    const applied = new Set(
      (await client.query('select version from public.schema_migrations')).rows.map((row) => row.version),
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`= ${file} (déjà appliquée)`);
        continue;
      }
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      console.log(`→ ${file}`);
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into public.schema_migrations (version) values ($1)', [file]);
        await client.query('commit');
        console.log(`✓ ${file}`);
      } catch (error) {
        await client.query('rollback');
        throw new Error(`${file}: ${error.message}`);
      }
    }
    console.log('Migrations à jour.');
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.end();
  }
}

main().catch((error) => {
  console.error(`Migration échouée : ${error.message}`);
  process.exit(1);
});
