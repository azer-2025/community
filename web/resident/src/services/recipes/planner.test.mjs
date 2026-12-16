// 在 web/resident 执行：node --experimental-strip-types --test src/services/recipes/planner.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { breakfasts, foods, mains, sides, staples, totals } from './cookbook.ts';
import { allDishes, arrange, datesFor, groceries, preferences, replaceDish, shoppingList } from './planner.ts';

test('周清单汇总全部七天并按实际人数折算，包含仅后几天才用到的用料', () => {
  const { days, error } = make({ period: 'week' });
  assert.equal(error, '');
  assert.equal(days.length, 7);
  const expected = new Map();
  for (const day of days) {
    for (const [key, grams] of groceries(day, 3)) expected.set(key, (expected.get(key) ?? 0) + grams);
  }
  const list = shoppingList(days, 3);
  const first = new Set(groceries(days[0], 3).map(([key]) => key));
  assert.ok(list.some(({ key }) => !first.has(key)));
  assert.deepEqual(new Map(list.map(({ key, grams }) => [key, grams])), expected);
  for (const { grams, dates } of list)
    assert.equal(
      dates.reduce((sum, [, g]) => sum + g, 0),
      grams,
    );
  assert.deepEqual(
    shoppingList([days[0]], 3).map(({ key, grams }) => [key, grams]),
    groceries(days[0], 3),
  );
});

test('只换一道菜后，未改变需求的选项保留，增长只提示差额', () => {
  const { days, prefs } = make({ period: 'week' });
  const day = days[2];
  const nextDish = replaceDish(day, 'lunch', 1, prefs);
  assert.ok(nextDish);
  const changed = { ...day, lunch: day.lunch.map((dish, i) => (i === 1 ? nextDish : dish)) };
  const before = shoppingList(days, 2);
  const bought = Object.fromEntries(before.map(({ key, grams }) => [key, grams]));
  const after = shoppingList(
    days.map((d) => (d === day ? changed : d)),
    2,
    bought,
  );
  assert.ok(after.some(({ key, remaining }) => remaining > 0 && bought[key] > 0));
  assert.ok(after.some(({ remaining }) => remaining === 0));
  for (const { key, grams, remaining } of after) {
    assert.equal(remaining, Math.max(0, grams - (bought[key] ?? 0)));
  }
});

const a = { id: 1, name: '甲', conditions: [], allergies: '鸡蛋、牛奶、花生' };
const b = { id: 2, name: '乙', conditions: [], allergies: '虾过敏，蛋类；不吃生姜' };
const make = (overrides = {}) =>
  arrange({
    members: [a, b],
    single: false,
    extra: '',
    fridge: [{ name: '鸡蛋' }, { name: '鲜虾' }],
    period: 'month',
    date: '2028-02-27',
    variant: 0,
    ...overrides,
  });

test('日、跨年周、自然月的边界，包含闰二月', () => {
  assert.deepEqual(datesFor('day', '2028-02-29'), ['2028-02-29']);
  const week = datesFor('week', '2026-12-30');
  assert.equal(week.length, 7);
  assert.equal(week[6], '2027-01-05');
  for (const [month, count] of [
    ['2027-02', 28],
    ['2028-02', 29],
    ['2026-04', 30],
    ['2026-12', 31],
  ]) {
    const dates = datesFor('month', `${month}-10`);
    assert.equal(new Set(dates).size, count);
    assert.equal(dates[0], `${month}-01`);
    assert.equal(dates.at(-1), `${month}-${count}`);
  }
});

test('多人忌口取并集，库存不能覆盖忌口；菜名以外的姜等配料也应筛查', () => {
  const result = make({ extra: '鱼、鸡蛋' });
  assert.equal(result.error, '');
  assert.deepEqual(result.prefs.blocked, new Set(['egg', 'milk', 'shrimp', 'ginger', 'salmon']));
  assert.equal(result.days.length, 29);
  for (const day of result.days) {
    assert.deepEqual([day.breakfast.length, day.lunch.length, day.dinner.length], [1, 3, 3]);
    for (const [key] of groceries(day, 2)) assert.ok(!result.prefs.blocked.has(key));
  }
});

test('移除只影响本次；保留其他人的限制；不从病史推断忌口', () => {
  const copy = structuredClone([a, b]);
  const result = make({ members: [a] });
  assert.deepEqual(result.prefs.blocked, new Set(['egg', 'milk']));
  assert.ok(result.days.some((day) => groceries(day, 1).some(([key]) => key === 'shrimp')));
  assert.deepEqual([a, b], copy);
  assert.deepEqual(preferences([{ ...a, conditions: ['diabetes', 'gout'], allergies: '' }], '').blocked, new Set());
});

test('未知词不跳过，库不足时不放宽条件；全部取消勾选不生成，空档案可单人试排', () => {
  for (const [options, message] of [
    [{ extra: '虾、未收录食物' }, /无法识别/],
    [{ extra: '素食、豆类' }, /没有符合/],
    [{ members: [] }, /至少/],
  ]) {
    const result = make(options);
    assert.match(result.error, message);
    assert.equal(result.days.length, 0);
  }
  assert.equal(make({ members: [], single: true, period: 'day' }).days.length, 1);
});

test('成分表每道按 100g 换算；一天总计与屏幕逐菜值相加相同，采购按人数缩放', () => {
  for (const dish of [...breakfasts, ...staples, ...mains, ...sides]) {
    const amount = (col) => dish.ingredients.reduce((n, [key, g]) => n + foods[key][col] * g, 0) / 100;
    assert.equal(dish.nutrition.kcal, Math.round(amount(2)));
    for (const [field, column] of [
      ['protein', 3],
      ['carbs', 4],
      ['fat', 5],
    ])
      assert.equal(dish.nutrition[field], Math.round(amount(column) * 10) / 10);
  }
  for (const day of make().days) {
    const dishes = allDishes(day);
    const total = totals(dishes);
    for (const prop of ['kcal', 'protein', 'carbs', 'fat'])
      assert.equal(
        Math.round(total[prop] * 10),
        dishes.reduce((sum, d) => sum + Math.round(d.nutrition[prop] * 10), 0),
      );
    assert.deepEqual(
      groceries(day, 3),
      groceries(day, 1).map(([key, g]) => [key, g * 3]),
    );
  }
});

test('同一天切换日周月保持一致，换一套有变化，清单与食材一致', () => {
  const day = make({ period: 'day' }).days[0];
  assert.deepEqual(day, make({ period: 'week' }).days[0]);
  assert.deepEqual(day, make().days[26]);
  assert.notDeepEqual(day, make({ variant: 1 }).days[26]);
  const totals = new Map();
  for (const dish of allDishes(day))
    for (const [key, g] of dish.ingredients) totals.set(key, (totals.get(key) ?? 0) + g);
  assert.deepEqual(groceries(day, 1), [...totals]);
});

test('单换按所在餐次和位置轮换，优先避开当天已有菜，不改动整份计划', () => {
  const { days, prefs } = make({ members: [], single: true, fridge: [] });
  const day = days[3];
  day.breakfast = [breakfasts.at(-1)];
  day.lunch = [staples[0], mains[0], sides[0]];
  day.dinner = [staples[1], mains[1], sides[1]];
  const original = structuredClone(days);
  assert.deepEqual(replaceDish(day, 'breakfast', 0, prefs), breakfasts[0]);
  for (const [index, category] of [staples, mains, sides].entries()) {
    for (const meal of ['lunch', 'dinner']) {
      assert.deepEqual(replaceDish(day, meal, index, prefs), category[2]);
    }
  }
  assert.deepEqual(days, original);
  const copy = structuredClone(day);
  copy.lunch[1] = replaceDish(copy, 'lunch', 1, prefs);
  assert.deepEqual(replaceDish(copy, 'lunch', 1, prefs), mains[3]);
  assert.deepEqual(allDishes(copy), [breakfasts.at(-1), staples[0], mains[2], sides[0], ...day.dinner]);
});

test('单换沿用多人和额外忌口，替换不能引入隐藏配料，也不能用原菜冒充新菜', () => {
  const { days, prefs } = make({ extra: '鱼' });
  for (const day of days) {
    for (const meal of ['breakfast', 'lunch', 'dinner']) {
      for (const [index, old] of day[meal].entries()) {
        const next = replaceDish(day, meal, index, prefs);
        assert.ok(next);
        assert.notEqual(next.name, old.name);
        for (const [key] of next.ingredients) assert.ok(!prefs.blocked.has(key));
      }
    }
  }
  const onlyOne = make({ members: [], single: true, extra: '肉、豆类、海鲜' });
  assert.equal(replaceDish(onlyOne.days[0], 'lunch', 1, onlyOne.prefs), null);
  const onlyTwo = make({ members: [], single: true, extra: '素食' });
  const day = onlyTwo.days[0];
  assert.deepEqual(replaceDish(day, 'lunch', 1, onlyTwo.prefs), day.dinner[1]);
});

test('未知忌口、越界或错位时拒绝单换', () => {
  const { days, prefs } = make();
  const day = days[0];
  assert.equal(replaceDish(day, 'dinner', 0, preferences([a], '未收录食物')), null);
  assert.equal(replaceDish(day, 'breakfast', 1, prefs), null);
  assert.equal(replaceDish(day, 'lunch', -1, prefs), null);
  assert.equal(replaceDish(day, 'lunch', 1.5, prefs), null);
  assert.equal(replaceDish(day, 'dinner', 3, prefs), null);
  assert.equal(replaceDish({ ...day, lunch: [mains[0]] }, 'lunch', 0, prefs), null);
});
