import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planBackup } from '../../supabase/backupPublications.mjs';

let root: string;
let dir: string;
const course = (id: string) => ({
  id,
  name: id,
  topics: [
    { id: id + 't', name: 'Topic', subTopics: [{ id: id + 's', name: 'Subtopic', dotPoints: [] }] },
  ],
});
const patch = (id: string, pointId: string) => ({
  id,
  topics: [
    {
      id: id + 't',
      adminPublished: false,
      subTopics: [
        {
          id: id + 's',
          adminPublished: false,
          dotPoints: [{ id: pointId, adminPublished: true, description: 'New point', prompts: [] }],
        },
      ],
    },
  ],
});
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'studio-backup-'));
  dir = join(root, 'public/courseData');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'utils'));
  writeFileSync(join(root, 'utils/storageUtils.ts'), "export const DATA_VERSION = '2.185.0';\n");
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({ entries: ['A', 'B'].map((id) => ({ file: id + '.json', type: 'course' })) })
  );
  writeFileSync(join(dir, 'A.json'), JSON.stringify([course('A')]) + '\n');
  writeFileSync(join(dir, 'B.json'), JSON.stringify(course('B')));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('scopes a backup to a manifest file, updates cache version once, and is idempotent', () => {
  const data = {
    courses: [patch('A', 'new'), patch('B', 'newB')],
    rollbacks: [{ courseId: 'A' }, { courseId: 'B' }],
  };
  const result = planBackup(root, data, 'A.json');
  expect(result.changed).toBe(1);
  expect(result.rollbacks).toBe(1);
  expect(result.writes.size).toBe(2);
  expect(result.writes.get(join(root, 'utils/storageUtils.ts'))).toContain('2.186.0');
  for (const [path, value] of result.writes) writeFileSync(path, value);
  expect(readFileSync(join(dir, 'A.json'), 'utf8')).toContain('New point');
  expect(readFileSync(join(dir, 'B.json'), 'utf8')).not.toContain('New point');
  expect(planBackup(root, data, 'A.json').writes.size).toBe(0);
  expect(planBackup(root, data).changed).toBe(1);
});
it('rejects unknown courses, ambiguous IDs, cross-file collisions and unsafe paths before any write', () => {
  expect(() => planBackup(root, { courses: [patch('C', 'p')], rollbacks: [] })).toThrow(/manifest/);
  expect(() =>
    planBackup(root, { courses: [patch('A', 'p'), patch('A', 'p')], rollbacks: [] })
  ).toThrow(/Ambiguous/);
  expect(() => planBackup(root, { courses: [patch('A', 'Bt')], rollbacks: [] })).toThrow(
    /duplicate/
  );
  expect(() => planBackup(root, { courses: [], rollbacks: [] }, '../A.json')).toThrow(/filename/);
  expect(readFileSync(join(dir, 'A.json'), 'utf8')).not.toContain('New point');
});
