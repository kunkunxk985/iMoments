// Zero-config local in-memory database implementing the same query contract as pg-adapter.mjs.
// Used automatically when DATABASE_URL is not set so developers can run `npm run dev` immediately.
import { randomUUID } from 'node:crypto';

const DEFAULTS = {
  rooms: { code: null, share_code: null, tags: [], cover_thumb_path: null, revealed: false, ai_curator_note: '', moment_count: 0 },
  moments: {
    place: '', tag: '', story: '', object_path: null, thumb_path: null,
    original_path: null, original_width: 0, original_height: 0, ai_score: 0, ai_caption: '',
    status: 'pending', width: 0, height: 0, likes: 0, votes: 0, comment_count: 0,
  },
  likes: { active: true },
  votes: { active: true },
  ballots: { used: 0 },
  comments: { floor: 1 },
  gate_attempts: { fails: 0, window_start: () => new Date().toISOString() },
  accounts: { avatar_url: '', bio: '', unlocked_codes: [], wx_openid: '' },
  sessions: {},
};

const UNIQUE = {
  rooms: [['slug'], ['code'], ['share_code'], ['creator_id', 'idempotency_key']],
  moments: [['object_path']],
  likes: [['moment_id', 'voter_id']],
  votes: [['moment_id', 'voter_id']],
  ballots: [['room_id', 'voter_id']],
  gate_attempts: [['room_id', 'voter_id']],
  accounts: [['handle']],
  sessions: [['token_hash']],
};

const IDENT_RE = /^[a-z_][a-z0-9_]*$/;
const matches = (row, keys, values) => keys.every(key => row[key] === values[key]);

export function createMemoryDb() {
  const tables = {
    rooms: [], moments: [], likes: [], votes: [], ballots: [],
    comments: [], gate_attempts: [], accounts: [], sessions: [],
  };

  const defaultsFor = table => Object.fromEntries(
    Object.entries(DEFAULTS[table] || {}).map(([key, value]) => [key, typeof value === 'function' ? value() : value])
  );

  const uniqueClash = (table, values) => (UNIQUE[table] || []).some(keys =>
    keys.every(key => values[key] !== null && values[key] !== undefined)
    && tables[table].some(row => matches(row, keys, values))
  );

  return {
    from(table) {
      if (!(table in tables)) throw new Error(`invalid_table:${table}`);
      const filters = [];
      const inFilters = [];
      const order = [];
      let mode = 'read';
      let values;
      let conflict;
      let columns;
      let count = 1000;

      const query = {
        select(value) { columns = value; return query; },
        eq(key, value) { filters.push([key, value]); return query; },
        in(key, values) {
          if (!IDENT_RE.test(String(key || ''))) throw new Error(`invalid_identifier:${key}`);
          const list = Array.isArray(values) ? values : [];
          if (list.length > 200) throw new Error('in_list_too_large');
          inFilters.push([key, list]);
          return query;
        },
        order(key, options = {}) { order.push([key, options.ascending !== false]); return query; },
        limit(value) { count = Math.max(1, Math.min(2000, Number(value) || 1000)); return query; },
        insert(value) { mode = 'insert'; values = value; return query; },
        insertIfAbsent(value, options) { mode = 'insert'; values = value; conflict = options.onConflict.split(',').map(s => s.trim()).filter(Boolean); return query; },
        update(value) { mode = 'update'; values = value; return query; },
        then(fulfilled, rejected) {
          return Promise.resolve().then(() => {
            let result;
            if (mode === 'insert') {
              const list = Array.isArray(values) ? values : [values];
              const inserted = [];
              for (const item of list) {
                const row = { id: randomUUID(), created_at: new Date().toISOString(), ...defaultsFor(table), ...item };
                if (uniqueClash(table, row)) {
                  if (conflict) continue;
                  return { data: null, error: { code: 'duplicate_key', status: 409 } };
                }
                if (conflict && tables[table].some(existing => matches(existing, conflict, row))) continue;
                tables[table].push(row);
                inserted.push(row);
              }
              result = inserted;
            } else if (mode === 'update') {
              const rowMatches = row => filters.every(([key, value]) => row[key] === value)
                && inFilters.every(([key, list]) => list.includes(row[key]));
              if (!values || Object.keys(values).length === 0) {
                return { data: [], error: null };
              }
              result = tables[table].filter(rowMatches);
              result.forEach(row => Object.assign(row, values));
            } else {
              const rowMatches = row => filters.every(([key, value]) => row[key] === value)
                && inFilters.every(([key, list]) => list.includes(row[key]));
              result = tables[table].filter(rowMatches);
            }
            for (const [key, asc] of [...order].reverse()) {
              result = [...result].sort((a, b) => {
                const av = a[key];
                const bv = b[key];
                if (av === bv) return 0;
                if (av === null || av === undefined) return asc ? 1 : -1;
                if (bv === null || bv === undefined) return asc ? -1 : 1;
                return (av < bv ? -1 : 1) * (asc ? 1 : -1);
              });
            }
            const cleanCols = columns && columns.trim() !== '*' ? columns.split(',').map(k => k.trim()).filter(Boolean) : null;
            result = result.slice(0, count).map(row =>
              cleanCols ? Object.fromEntries(cleanCols.map(key => [key, row[key]])) : { ...row }
            );
            return { data: result, error: null };
          }).then(fulfilled, rejected);
        },
      };
      return query;
    },
    async close() { /* no-op */ },
  };
}
