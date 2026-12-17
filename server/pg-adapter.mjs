// Standalone PostgreSQL adapter implementing the exact query builder contract used by routes.mjs.
// Automatically initializes `app` schema and tables from schema.sql on startup.
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED_TABLES = new Set([
  'rooms', 'moments', 'likes', 'votes', 'ballots',
  'comments', 'gate_attempts', 'accounts', 'sessions',
]);

const JSONB_COLS = new Set(['tags', 'unlocked_codes']);
const IDENT_RE = /^[a-z_][a-z0-9_]*$/;

function safeIdent(name) {
  const clean = String(name || '').trim();
  if (!IDENT_RE.test(clean)) throw new Error(`invalid_identifier:${clean}`);
  return `"${clean}"`;
}

function parseCols(cols) {
  if (!cols || cols.trim() === '*') return '*';
  return cols.split(',').map(c => safeIdent(c)).join(', ');
}

export function inSql(column, values, params) {
  const col = safeIdent(column);
  const list = Array.isArray(values) ? values : [];
  if (list.length > 200) throw new Error('in_list_too_large');
  if (!list.length) return 'FALSE';
  const placeholders = list.map(value => {
    params.push(encodeValue(column, value));
    return `$${params.length}`;
  });
  return `${col} IN (${placeholders.join(', ')})`;
}

function encodeValue(key, value) {
  if (JSONB_COLS.has(key) && value !== null && value !== undefined && typeof value !== 'string') {
    return JSON.stringify(value);
  }
  return value;
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

export async function createPgDb(connectionString) {
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString, max: 16 });

  // Bootstrap `app` schema & tables idempotently from root schema.sql
  await pool.query('CREATE SCHEMA IF NOT EXISTS app');
  const schemaPath = resolve(dirname(fileURLToPath(import.meta.url)), '../schema.sql');
  const rawSql = await readFile(schemaPath, 'utf8');
  const idempotentSql = rawSql
    .replace(/CREATE TABLE\s+/gi, 'CREATE TABLE IF NOT EXISTS ')
    .replace(/CREATE INDEX\s+/gi, 'CREATE INDEX IF NOT EXISTS ');
  await pool.query(idempotentSql);

  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'accounts' AND column_name = 'password_salt'
      ) THEN
        ALTER TABLE app.accounts ALTER COLUMN password_salt DROP NOT NULL;
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'accounts' AND column_name = 'password_hash'
      ) THEN
        ALTER TABLE app.accounts ALTER COLUMN password_hash DROP NOT NULL;
      END IF;
      ALTER TABLE app.accounts ADD COLUMN IF NOT EXISTS wx_openid text NOT NULL DEFAULT '';
    END $$;
  `);

  return {
    from(table) {
      if (!ALLOWED_TABLES.has(table)) throw new Error(`invalid_table:${table}`);
      const tableRef = `app.${safeIdent(table)}`;
      const filters = [];
      const inFilters = [];
      const order = [];
      let mode = 'read';
      let payload = null;
      let conflictCols = null;
      let selectCols = null;
      let limitCount = 1000;

      const query = {
        select(cols) { selectCols = cols; return query; },
        eq(key, value) { filters.push([key, value]); return query; },
        in(key, values) {
          safeIdent(key);
          const list = Array.isArray(values) ? values : [];
          if (list.length > 200) throw new Error('in_list_too_large');
          inFilters.push([key, list]);
          return query;
        },
        order(key, options = {}) { order.push([key, options.ascending !== false]); return query; },
        limit(value) { limitCount = Math.max(1, Math.min(2000, Number(value) || 1000)); return query; },
        insert(value) { mode = 'insert'; payload = value; return query; },
        insertIfAbsent(value, options) {
          mode = 'insert';
          payload = value;
          conflictCols = String(options?.onConflict || '').split(',').map(s => s.trim()).filter(Boolean);
          return query;
        },
        update(value) { mode = 'update'; payload = value; return query; },
        async execute() {
          try {
            if (mode === 'insert') {
              const list = Array.isArray(payload) ? payload : [payload];
              if (!list.length) return { data: [], error: null };
              const keys = Object.keys(list[0]);
              const colSql = keys.map(safeIdent).join(', ');
              const params = [];
              const valueGroups = list.map(row => {
                const placeholders = keys.map(k => {
                  params.push(encodeValue(k, row[k]));
                  return `$${params.length}`;
                });
                return `(${placeholders.join(', ')})`;
              });
              const conflictSql = conflictCols?.length
                ? ` ON CONFLICT (${conflictCols.map(safeIdent).join(', ')}) DO NOTHING`
                : '';
              const returningSql = ` RETURNING ${parseCols(selectCols)}`;
              const sql = `INSERT INTO ${tableRef} (${colSql}) VALUES ${valueGroups.join(', ')}${conflictSql}${returningSql}`;
              const res = await pool.query(sql, params);
              return { data: res.rows.map(normalizeRow), error: null };
            }

            const params = [];
            const whereClauses = filters.map(([k, v]) => {
              if (v === null) return `${safeIdent(k)} IS NULL`;
              params.push(encodeValue(k, v));
              return `${safeIdent(k)} = $${params.length}`;
            });
            for (const [key, list] of inFilters) whereClauses.push(inSql(key, list, params));
            const whereSql = whereClauses.length ? ` WHERE ${whereClauses.join(' AND ')}` : '';

            if (mode === 'update') {
              const keys = Object.keys(payload || {});
              if (!keys.length) return { data: [], error: null };
              const setSql = keys.map(k => {
                params.push(encodeValue(k, payload[k]));
                return `${safeIdent(k)} = $${params.length}`;
              }).join(', ');
              const sql = `UPDATE ${tableRef} SET ${setSql}${whereSql} RETURNING ${parseCols(selectCols)}`;
              const res = await pool.query(sql, params);
              return { data: res.rows.map(normalizeRow), error: null };
            }

            const orderSql = order.length
              ? ` ORDER BY ${order.map(([k, asc]) => `${safeIdent(k)} ${asc ? 'ASC' : 'DESC'}`).join(', ')}`
              : '';
            params.push(limitCount);
            const sql = `SELECT ${parseCols(selectCols)} FROM ${tableRef}${whereSql}${orderSql} LIMIT $${params.length}`;
            const res = await pool.query(sql, params);
            return { data: res.rows.map(normalizeRow), error: null };
          } catch (err) {
            if (err?.code === '23505') {
              return { data: null, error: { code: 'duplicate_key', status: 409 } };
            }
            console.error('[pg-adapter]', err?.message || err);
            return { data: null, error: { code: 'database_unavailable', status: 503 } };
          }
        },
        then(fulfilled, rejected) {
          return query.execute().then(fulfilled, rejected);
        },
      };
      return query;
    },
    async close() {
      await pool.end();
    },
  };
}
