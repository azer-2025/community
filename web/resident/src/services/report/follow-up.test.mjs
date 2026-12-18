import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignMetrics, calendarText, previousReports, validCalendarDay } from './follow-up.ts';

const metric = (name, unit, value = '1') => ({ name, unit, value, range: '' });

test('only aligns unambiguous metrics with the same name and unit', () => {
  const now = [metric('项目甲', 'mmol/L', '2'), metric('项目乙', 'kg'), metric('项目丙', ''), metric('项目丁', 'mg')];
  const old = [
    metric('项目甲', 'mmol/L'),
    metric('项目乙', 'g'),
    metric('项目丙', ''),
    metric('项目丁', 'mg'),
    metric('项目丁', 'mg'),
  ];
  assert.deepEqual(
    alignMetrics(now, old).map(({ item, old }) => [item.name, item.value, old.value]),
    [['项目甲', '2', '1']],
  );
});

test('only offers older dated reports of the same kind', () => {
  const current = { id: 13, kind: 'lab', report_date: '2026-09-15' };
  const reports = [
    { id: 2, report_date: '2026-07-08', kind: 'lab' },
    { id: 3, report_date: '2026-08-19', kind: 'lab' },
    { id: 4, report_date: null, kind: 'lab' },
    { id: 5, report_date: '2026-07-01', kind: 'imaging' },
    { id: 6, report_date: '2026-09-15', kind: 'lab' },
    { id: 7, report_date: '2026-10-01', kind: 'lab' },
  ];
  assert.deepEqual(
    previousReports(current, reports).map(({ id }) => id),
    [3, 2],
  );
});

test('exports standard date-only reminder with generic summary and safeguards', () => {
  assert.equal(validCalendarDay('2024-02-29'), true);
  assert.equal(validCalendarDay('2025-02-29'), false);
  assert.throws(() => calendarText('2026-02-31', 'uid-12'));
  assert.throws(() => calendarText('2026-08-20', 'uid-12\nDESCRIPTION:x'));
  const text = calendarText('2026-08-20', 'uid-12', new Date('2026-08-07T01:00:00.000Z'));
  assert.match(text, /DTSTART;VALUE=DATE:20260820/);
  assert.match(text, /DTSTAMP:20260807T010000Z/);
  assert.ok(text.includes('SUMMARY:个人待办'));
  assert.ok(!text.includes('DESCRIPTION:'));
});
