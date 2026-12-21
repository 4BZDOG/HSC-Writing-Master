import { describe, it, expect, vi } from 'vitest';
import { fetchAllRows, fetchAllRowsById } from '../../services/supabaseConfig';

/** Builds a fake PostgREST query whose .range() serves slices of `rows`. */
const fakeQuery = (rows: unknown[], calls: Array<[number, number]>) => () => ({
  order: (_column: string) => ({
    order: (_c: string) => {
      throw new Error('unused');
    },
    range: (from: number, to: number) => {
      calls.push([from, to]);
      return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
    },
  }),
  range: () => {
    throw new Error('range() must be called after order()');
  },
});

describe('fetchAllRows (pages past the PostgREST row cap)', () => {
  it('walks pages until a short page and concatenates all rows', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e'];
    const calls: Array<[number, number]> = [];

    const result = await fetchAllRows<string>(fakeQuery(rows, calls), 'test', 2);

    expect(result).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(calls).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });

  it('makes one extra call when the total is an exact multiple of the page size', async () => {
    const rows = ['a', 'b'];
    const calls: Array<[number, number]> = [];

    const result = await fetchAllRows<string>(fakeQuery(rows, calls), 'test', 2);

    expect(result).toEqual(['a', 'b']);
    // Full first page → cannot know it was the last; second (empty) page confirms.
    expect(calls).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('returns an empty array for an empty table', async () => {
    const calls: Array<[number, number]> = [];
    const result = await fetchAllRows<string>(fakeQuery([], calls), 'test', 2);
    expect(result).toEqual([]);
    expect(calls).toEqual([[0, 1]]);
  });

  it('throws with the caller label on a query error', async () => {
    const failing = () => ({
      order: () => ({
        order: vi.fn(),
        range: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
      }),
      range: vi.fn(),
    });
    await expect(fetchAllRows(failing as never, 'Curriculum load failed', 2)).rejects.toThrow(
      /Curriculum load failed: boom/
    );
  });
});

describe('fetchAllRowsById', () => {
  const buildQuery =
    (range: (after: string | undefined, from: number, to: number) => unknown[]) => () => {
      let after: string | undefined;
      const query = {
        gt: (column: string, value: string) => {
          expect(column).toBe('id');
          after = value;
          return query;
        },
        order: (column: string) => {
          expect(column).toBe('id');
          return query;
        },
        range: async (from: number, to: number) => ({
          data: range(after, from, to),
          error: null,
        }),
      };
      return query;
    };

  it('walks visible IDs while keeping every request at offset zero', async () => {
    const rows = ['a', 'c', 'd', 'g', 'z'].map((id) => ({ id }));
    const range = vi.fn((after: string | undefined, from: number, to: number) =>
      rows.filter(({ id }) => !after || id > after).slice(from, to + 1)
    );

    await expect(fetchAllRowsById(buildQuery(range), 'sample answers', 2)).resolves.toEqual(rows);
    expect(range.mock.calls).toEqual([
      [undefined, 0, 1],
      ['c', 0, 1],
      ['g', 0, 1],
    ]);
  });

  it('fails if a full page repeats the same final ID', async () => {
    const query = buildQuery(() => [{ id: 'a' }, { id: 'c' }]);
    await expect(fetchAllRowsById(query, 'sample answers', 2)).rejects.toThrow(
      'sample answers: answer page did not advance'
    );
  });
});
