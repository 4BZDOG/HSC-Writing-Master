// The SQL snapshot is supplied on stdin. Only filenames from the checked-in
// manifest can be written, and only after validating the entire proposed tree.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { assertUniqueCourseIds, mergePublished } from './mergePublished.mjs';

export function planBackup(root, snapshot, onlyFile = '') {
  if (!Array.isArray(snapshot?.courses) || !Array.isArray(snapshot.rollbacks)) {
    throw new Error('Invalid publication snapshot');
  }
  const dir = join(root, 'public/courseData');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const files = manifest.entries
    .filter((entry) => entry.type === 'course' && entry.file !== 'templateCourseData.json')
    .map((entry) => entry.file);
  if (onlyFile && !files.includes(onlyFile))
    throw new Error('Choose an exact course filename from the manifest.');
  const patches = new Map(snapshot.courses.map((patch) => [patch.id, patch]));
  if (patches.size !== snapshot.courses.length)
    throw new Error('Ambiguous course IDs in the shared library.');
  const courses = [];
  const writes = new Map();
  const selected = new Set();
  for (const file of files) {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(file)) throw new Error('Unexpected course filename');
    const path = join(dir, file);
    const raw = readFileSync(path, 'utf8');
    const data = JSON.parse(raw);
    const before = Array.isArray(data) ? data : [data];
    const after = before.map((course) => {
      if (onlyFile && onlyFile !== file) return course;
      selected.add(course.id);
      const patch = patches.get(course.id);
      if (!patch) return course;
      patches.delete(course.id);
      const merged = mergePublished(course, patch);
      // The schema validator has already restricted image references to
      // portable, relative paths under public/courseData/images.
      for (const topic of patch.topics)
        for (const sub of topic.subTopics)
          for (const point of sub.dotPoints)
            for (const prompt of point.prompts) {
              const src = prompt.scenarioImage?.src;
              if (src && !existsSync(join(root, 'public', src))) {
                throw new Error('A published scenario image is missing from Git.');
              }
            }
      return merged;
    });
    courses.push(...after);
    if (!isDeepStrictEqual(before, after)) {
      writes.set(
        path,
        JSON.stringify(Array.isArray(data) ? after : after[0], null, 2) +
          (raw.endsWith('\n') ? '\n' : '')
      );
    }
  }
  if (!onlyFile && patches.size)
    throw new Error('Published course missing from the Git manifest. Map it before backing up.');
  assertUniqueCourseIds(courses);
  const changed = writes.size;
  if (changed) {
    const path = join(root, 'utils/storageUtils.ts');
    const raw = readFileSync(path, 'utf8');
    const next = raw.replace(
      /export const DATA_VERSION = '(\d+)\.(\d+)\.\d+';/,
      (_, major, minor) => `export const DATA_VERSION = '${major}.${Number(minor) + 1}.0';`
    );
    if (next === raw) throw new Error('Cannot update DATA_VERSION');
    writes.set(path, next);
  }
  const rollbacks = snapshot.rollbacks.filter((row) => selected.has(row.courseId)).length;
  return { writes, changed, rollbacks };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const snapshot = JSON.parse(readFileSync(0, 'utf8'));
  const { writes, changed, rollbacks } = planBackup(
    root,
    snapshot,
    process.env.COURSE_FILE?.trim()
  );
  for (const [path, text] of writes) writeFileSync(path, text);
  const lines = [`Course files changed: ${changed}.`];
  if (rollbacks)
    lines.push(`Review ${rollbacks} rolled-back items separately. No Git rows were removed.`);
  if (snapshot.excludedExemplars)
    lines.push(`Excluded official exemplars across the library: ${snapshot.excludedExemplars}.`);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n\n') + '\n', { flag: 'a' });
}
