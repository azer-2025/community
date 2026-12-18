// node --experimental-strip-types --test src/services/recipes/meal-catalog.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { breakfasts, foods, mains, sides, staples } from './cookbook.ts';

test('客户端排出的菜名、实际配料、份量与做法必须和服务端保存的目录一致', async () => {
  const catalog = new URL('../../../../../backend/app/rules/recipe_catalog.json', import.meta.url);
  const data = JSON.parse(await readFile(catalog, 'utf8'));
  assert.deepEqual(data, {
    foods: Object.fromEntries(Object.entries(foods).map(([key, item]) => [key, item[0]])),
    breakfasts,
    staples,
    mains,
    sides,
  });
  const names = [...breakfasts, ...staples, ...mains, ...sides].map((dish) => dish.name);
  assert.equal(new Set(names).size, names.length);
});
