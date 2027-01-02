import { describe, expect, it, vi } from 'vitest';
import { upsertSeedRows } from '../../supabase/seedBatch.mjs';

const store = (
  matches: {
    id: string;
    legacy_id: string;
    created_by: string | null;
    admin_published?: boolean;
  }[] = []
) => {
  const filter = {
    is: vi.fn().mockResolvedValue({ data: matches, error: null }),
    or: vi.fn().mockResolvedValue({ data: matches, error: null }),
  };
  const lookup = vi.fn(() => filter);
  const upsert = vi.fn().mockResolvedValue({ error: null });
  const db = { from: vi.fn(() => ({ select: () => ({ in: lookup }), upsert })) };
  return { db, lookup, filter, upsert };
};

describe('curriculum seed batches', () => {
  it('adopts ownerless rows but prefers matches already owned by the seed owner', async () => {
    const { db, lookup, filter, upsert } = store([
      { id: 'shared-only', legacy_id: 'p1', created_by: null },
      { id: 'shared-copy', legacy_id: 'p2', created_by: null },
      { id: 'owned-copy', legacy_id: 'p2', created_by: 'admin' },
    ]);
    const rows = [
      { legacy_id: 'p1', created_by: 'admin', question: 'First' },
      { legacy_id: 'p2', created_by: 'admin', question: 'Second' },
    ];
    expect(await upsertSeedRows(db, 'prompts', rows, 'admin')).toEqual([
      'shared-only',
      'owned-copy',
    ]);
    expect(lookup).toHaveBeenCalledWith('legacy_id', ['p1', 'p2']);
    expect(filter.or).toHaveBeenCalledWith(
      'created_by.eq.admin,created_by.is.null,admin_published.eq.true'
    );
    expect(upsert.mock.calls[0][0]).toEqual([
      { ...rows[0], id: 'shared-only' },
      { ...rows[1], id: 'owned-copy' },
    ]);
  });

  it('links children to the published row and leaves its edits intact across seed owners', async () => {
    const { db, upsert, filter } = store([
      { id: 'published', legacy_id: 'first', created_by: 'prior', admin_published: true },
    ]);
    const ids = await upsertSeedRows(db, 'prompts', [
      { legacy_id: 'first', question: 'Old version' },
      { legacy_id: 'second', question: 'Fresh content' },
    ]);
    expect(filter.or).toHaveBeenCalledWith('created_by.is.null,admin_published.eq.true');
    expect(ids[0]).toBe('published');
    expect(upsert.mock.calls[0][0]).toEqual([
      { legacy_id: 'second', question: 'Fresh content', id: ids[1] },
    ]);
  });

  it('keeps missing optional fields out of unrelated updates and generates stable IDs on retry', async () => {
    const rows = [{ legacy_id: 'p1', scenario_image_src: '/official.png' }, { legacy_id: 'p2' }];
    const { db, upsert } = store();
    const ids = await upsertSeedRows(db, 'prompts', rows);
    expect(ids).toEqual(await upsertSeedRows(store().db, 'prompts', rows));
    expect(upsert.mock.calls[0][0]).toEqual([{ ...rows[0], id: ids[0] }]);
    expect(upsert.mock.calls[1][0]).toEqual([{ ...rows[1], id: ids[1] }]);
  });

  it('reduces the work to one lookup and one write per chunk', async () => {
    const { db, lookup, upsert } = store();
    const rows = Array.from({ length: 201 }, (_, i) => ({ legacy_id: `p${i}` }));
    const ids = await upsertSeedRows(db, 'prompts', rows);
    expect(new Set(ids).size).toBe(201);
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(upsert.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 1]);
  });
});
