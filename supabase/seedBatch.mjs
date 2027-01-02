import { createHash, randomUUID } from 'node:crypto';

const BATCH_SIZE = 100;

// A stable primary key for new legacy records makes two retries of the same
// insert converge even for the ownerless rows without an owner unique index.
// Existing database IDs keep precedence so adopters and foreign keys survive.
const seedId = (table, owner, legacyId) => {
  if (!legacyId) return randomUUID();
  const hash = createHash('sha256')
    .update(JSON.stringify([table, owner, legacyId]))
    .digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

// PostgREST uses the union of keys in a JSON array as its column list. Rows
// that omit optional fields (such as a shipped image) need their own batch so
// conflict updates retain existing columns exactly as the single-row seed did.
async function writeBatch(db, table, rows) {
  const shapes = new Map();
  for (const row of rows) {
    const shape = Object.keys(row).sort().join(',');
    if (!shapes.has(shape)) shapes.set(shape, []);
    shapes.get(shape).push(row);
  }
  for (const group of shapes.values()) {
    const { error } = await db
      .from(table)
      .upsert(group, { onConflict: 'id', defaultToNull: false });
    if (error) throw new Error(`${table} write failed: ${error.message}`);
  }
}

/** Store one level of the tree, returning IDs in the supplied order. */
export async function upsertSeedRows(db, table, rows, owner = null) {
  const ids = [];
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const legacyIds = [...new Set(batch.map((row) => row.legacy_id).filter(Boolean))];
    const matches = new Map();
    if (legacyIds.length) {
      // Retain the UUID even when the published row belongs to a
      // different seed owner. Its children must attach to that same row.
      const protect = table !== 'courses';
      const columns = 'id, legacy_id, created_by' + (protect ? ', admin_published' : '');
      const query = db.from(table).select(columns).in('legacy_id', legacyIds);
      const filters = ['created_by.is.null'];
      if (owner) filters.unshift(`created_by.eq.${owner}`);
      if (protect) filters.push('admin_published.eq.true');
      const { data, error } = await query.or(filters.join(','));
      if (error) throw new Error(`${table} lookup failed: ${error.message}`);
      for (const match of data) {
        if (!matches.has(match.legacy_id)) matches.set(match.legacy_id, []);
        matches.get(match.legacy_id).push(match);
      }
    }

    const writes = new Map();
    for (const row of batch) {
      const candidates = matches.get(row.legacy_id) ?? [];
      const published = candidates.filter((candidate) => candidate.admin_published);
      if (published.length > 1) throw new Error(`${table} has ambiguous published ID ${row.legacy_id}`);
      if (published.length) {
        ids.push(published[0].id);
        continue;
      }
      const owned = candidates.filter((candidate) => candidate.created_by === owner);
      const available = owned.length ? owned : candidates;
      if (available.length > 1) {
        throw new Error(`${table} has ambiguous legacy ID ${row.legacy_id}`);
      }
      const id = available[0]?.id ?? seedId(table, owner, row.legacy_id);
      writes.set(id, { ...writes.get(id), ...row, id });
      ids.push(id);
    }
    await writeBatch(db, table, writes.values());
  }
  return ids;
}
