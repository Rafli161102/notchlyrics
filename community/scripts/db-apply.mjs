#!/usr/bin/env node
// Apply SQL files to the configured Supabase Postgres database.
// Loads community/.env.local (never commit it) and never prints credentials.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index === -1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(root, '.env.local'));

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: node scripts/db-apply.mjs <sql-file> [...]');
  process.exit(1);
}

const config = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }
  : {
      host: process.env.SUPABASE_DB_HOST,
      port: Number(process.env.SUPABASE_DB_PORT || 5432),
      database: process.env.SUPABASE_DB_NAME || 'postgres',
      user: process.env.SUPABASE_DB_USER,
      password: process.env.SUPABASE_DB_PASSWORD,
      ssl: { rejectUnauthorized: false }
    };

if (!config.connectionString && (!config.host || !config.user || !config.password)) {
  console.error(
    'Missing database credentials: set DATABASE_URL or SUPABASE_DB_HOST/USER/PASSWORD in community/.env.local'
  );
  process.exit(1);
}

const client = new pg.Client({ ...config, connectionTimeoutMillis: 15000 });
try {
  await client.connect();
  for (const relative of files) {
    const full = path.resolve(root, relative);
    const sql = fs.readFileSync(full, 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('commit');
      console.log(`applied ${relative}`);
    } catch (error) {
      await client.query('rollback');
      console.error(`failed ${relative}: ${error.message}`);
      process.exitCode = 1;
      break;
    }
  }
  if (!process.exitCode) {
    const version = await client.query('select current_database() as db, version() as version');
    console.log(`connected: ${version.rows[0].db} (${version.rows[0].version.split(' ').slice(0, 2).join(' ')})`);
  }
} catch (error) {
  console.error(`connection failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
