#!/usr/bin/env python3
"""Print a course's dot points for a past-paper writer agent (past_writer_brief.md).

usage: dump_dotpoints.py public/courseData/<File>.json > dotpoints.txt

One line per dot point: id | year | topic > sub-topic | description | outcomes its questions link to (most used
first) | past questions already on it. The course's outcomes follow at the end.
"""
import collections, json, sys

data = json.load(open(sys.argv[1], encoding='utf-8'))
course = data[0] if isinstance(data, list) else data
print(f'# {course["name"]}: dot points')
for t in course['topics']:
    year = 'Y11' if t.get('year') == 'year11' else 'Y12'
    for s in t['subTopics']:
        for d in s['dotPoints']:
            outs = collections.Counter(o for p in d['prompts'] for o in p.get('linkedOutcomes', []))
            past = sum(1 for p in d['prompts'] if p.get('isPastHSC'))
            print(f'{d["id"]} | {year} | {t["name"]} > {s["name"]} | {d["description"]} | '
                  f'{",".join(o for o, _ in outs.most_common(4)) or "-"} | past={past}')
print('\n# Outcomes')
for o in course['outcomes']:
    print(f'{o["code"]}{" (Y11)" if o.get("year") == "year11" else ""}: {o.get("description", "")}')
