import { describe, it, expect } from 'vitest';
import { fetchAllRows, type PageableQuery } from '../../services/supabaseConfig';

/**
 * A table of `total` rows behind a PostgREST-shaped builder. Every `range` call is
 * recorded, so a test can see how many round trips the read made and in what order.
 */
const fakeTable = (total: number, failAt?: number) => {
  const rows = Array.from({ length: total }, (_, i) => ({
    id: `row-${String(i).padStart(5, '0')}`,
  }));
  const ranges: Array<[number, number]> = [];
  const build = (): PageableQuery => {
    const query: PageableQuery = {
      order: () => query,
      range: (from: number, to: number) => {
        ranges.push([from, to]);
        if (failAt !== undefined && from === failAt) {
          return Promise.resolve({ data: null, error: { message: 'boom' } });
        }
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
      },
    };
    return query;
  };
  return { build, ranges, rows };
};

describe('fetchAllRows paging', () => {
  it('reads one page at a time by default, as it always did', async () => {
    const table = fakeTable(2500);
    const rows = await fetchAllRows<{ id: string }>(table.build, 'Test load');
    expect(rows).toEqual(table.rows);
    expect(table.ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it('returns the same rows, in the same order, when pages are read four at a time', async () => {
    const table = fakeTable(8551);
    const rows = await fetchAllRows<{ id: string }>(table.build, 'Test load', 1000, 4);
    expect(rows).toEqual(table.rows);
    // Nine pages: the first batch is pages 0 to 3, the second 4 to 7, and the third
    // holds page 8, a short page that ends the table. Its tail is never read.
    expect(table.ranges).toHaveLength(12);
    expect(table.ranges.slice(0, 4)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [3000, 3999],
    ]);
  });

  it('stops after an exact multiple of the batch without reading past it', async () => {
    const table = fakeTable(2000);
    const rows = await fetchAllRows<{ id: string }>(table.build, 'Test load', 1000, 4);
    expect(rows).toEqual(table.rows);
    // Pages 0 and 1 are full; pages 2 and 3 come back empty and end the table.
    expect(table.ranges).toHaveLength(4);
  });

  it('returns nothing for an empty table', async () => {
    const table = fakeTable(0);
    expect(await fetchAllRows<{ id: string }>(table.build, 'Test load', 1000, 4)).toEqual([]);
  });

  it('names the table in the error when any page fails', async () => {
    const table = fakeTable(8551, 1000);
    await expect(
      fetchAllRows<{ id: string }>(table.build, 'Curriculum load failed', 1000, 4)
    ).rejects.toThrow('Curriculum load failed: boom');
  });
});
