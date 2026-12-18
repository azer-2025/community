import assert from 'node:assert/strict';
import test from 'node:test';
import { arrange } from '../recipes/planner.ts';
import { changes, quantities, remaining, slotFor } from './meal-model.ts';

const date = '2028-02-29';
const meal = arrange({ members: [], extra: '虾', fridge: [], date, period: 'day', variant: 0, single: true });
const dishes = meal.days[0].dinner;
const snapshot = {
  recipeId: 'pinned',
  version: 3,
  date,
  slot: 'dinner',
  people: 2,
  dishes,
  avoid: ['shrimp'],
  bought: {},
  ingredients: quantities(dishes, 2),
};

test('按北京时间本地输入判断准确餐次，不使用设备时区', () => {
  assert.equal(slotFor('2028-02-29T09:59'), 'breakfast');
  assert.equal(slotFor('2028-02-29T10:00'), 'lunch');
  assert.equal(slotFor('2028-02-29T15:59'), 'lunch');
  assert.equal(slotFor('2028-02-29T16:00'), 'dinner');
});

test('只更换指定的一道菜，不改原始日程或被勾选的菜', () => {
  const original = structuredClone(snapshot);
  const result = changes(snapshot, 2, '', [0, 1], [dishes[0].name]);
  assert.equal(result.error, '');
  assert.deepEqual(result.dishes[0], dishes[0]);
  assert.notEqual(result.dishes[1].name, dishes[1].name);
  assert.deepEqual(result.dishes[2], dishes[2]);
  assert.deepEqual(result.choice.ref, { recipeId: 'pinned', version: 3, date, slot: 'dinner' });
  assert.deepEqual(snapshot, original);
});

test('人数变化不重买已买部分，做好的一道不再改变份量', () => {
  const result = changes(snapshot, 4, '', [], [dishes[0].name], { [dishes[0].name]: 2 });
  const expected = [...quantities(dishes[0] ? [dishes[0]] : [], 2), ...quantities(dishes.slice(1), 4)];
  for (const row of result.ingredients)
    assert.equal(
      row.grams,
      expected.filter((it) => it.key === row.key).reduce((n, food) => n + food.grams, 0),
    );
  assert.deepEqual(remaining([{ name: '鸡蛋', key: 'egg', grams: 350 }], ['鸡蛋 · 120 克', '鸡蛋 · 200 克']), [
    '鸡蛋 · 150 克',
  ]);
  assert.deepEqual(remaining([{ name: '鸡蛋', key: 'egg', grams: 90 }], ['鸡蛋 · 120 克']), []);
});

test('不识别的忌口和已经做好后的冲突都阻止替换', () => {
  assert.match(changes(snapshot, 2, '未知食材', [], []).error, /无法识别/);
  assert.match(changes(snapshot, 2, '', [1], [dishes[0].name]).error, /已做好/);
  const result = changes(snapshot, 2, '鸡蛋', [], []);
  assert.ok(result.choice.avoid.includes('egg') && result.choice.avoid.includes('shrimp'));
});
