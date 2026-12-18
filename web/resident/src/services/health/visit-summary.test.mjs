import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedVisitSummary } from './visit-summary.ts';

test('never attaches a draft for someone else or without current opt-in', () => {
  assert.equal(checkedVisitSummary({ chief: '用户自述' }, false, true), null);
  assert.equal(checkedVisitSummary({ chief: '用户自述' }, true, false), null);
});

test('attaches only resident-reviewed fields, not AI advice or empty content', () => {
  assert.deepEqual(
    checkedVisitSummary({ chief: ' 用户自述 ', duration: '未提到', advice: 'AI 建议', unrelated: 'x' }, true, true),
    { chief: '用户自述' },
  );
  assert.equal(checkedVisitSummary({ chief: '   ' }, true, true), null);
});
