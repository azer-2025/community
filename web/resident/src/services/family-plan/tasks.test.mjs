import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftTasks } from './tasks.ts';

test('按显式换行和分号拆分，不自行推断人员和时间', () => {
  assert.deepEqual(draftTasks('1. 上午先取相册；2、给爷爷电话\r\n- 整理照片'), [
    { title: '上午先取相册', done: false },
    { title: '给爷爷电话', done: false },
    { title: '整理照片', done: false },
  ]);
});

test('同名待办去重，保留原任务完成状态，新任务默认为未完成', () => {
  assert.deepEqual(draftTasks('整理照片；整理照片；选封面', [{ title: '整理照片', done: true }]), [
    { title: '整理照片', done: true },
    { title: '选封面', done: false },
  ]);
  assert.deepEqual(draftTasks('； \n'), []);
});
