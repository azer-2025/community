import { Pill } from '../../components';
import type { Nutrients, Nutrition } from './api';

export const NUTRIENT_LABELS = {
  kcal: '热量',
  protein_g: '蛋白质',
  fat_g: '脂肪',
  carbs_g: '碳水化合物',
} satisfies Record<keyof Nutrients, string>;

const keys = Object.keys(NUTRIENT_LABELS) as (keyof Nutrients)[];

export function NutritionCard({ nutrition }: { nutrition: Nutrition }) {
  const { total, per_serving, servings, ingredient_grams, missing } = nutrition;
  const partial = missing.length > 0;
  const render = (numbers: Nutrients, key: keyof Nutrients) =>
    numbers[key].toLocaleString('zh-CN') + (key === 'kcal' ? ' 千卡' : ' 克');

  return (
    <section className="r-card" aria-labelledby="rc-nutrition">
      <h2 className="rc-title" id="rc-nutrition">
        营养估算
        <Pill tone={total && !partial ? 'green' : 'orange'}>
          {total ? (partial ? '部分食材' : '估算值') : '暂无数据'}
        </Pill>
      </h2>
      <p className="rc-text">
        {servings ? `整道菜分 ${servings} 份` : '这道菜未标份数'}
        {ingredient_grams !== null && ` · 食材共 ${ingredient_grams.toLocaleString('zh-CN')} 克`}
      </p>
      {total && (
        <table className="rc-nutrition-table">
          <thead>
            <tr>
              <th scope="col">项目</th>
              {per_serving && <th scope="col">{partial ? '每份已知' : '每份'}</th>}
              <th scope="col">{partial ? '全菜已知' : '整道菜'}</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key}>
                <th scope="row">{NUTRIENT_LABELS[key]}</th>
                {per_serving && <td>{render(per_serving, key)}</td>}
                <td>{render(total, key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {partial && <p className="rc-hint">缺少可换算重量或营养数据：{missing.join('、')}</p>}
      <p className="rc-hint">按可食重量和常见食材参考值或包装营养值估算，实际数值会随食材和做法变化。</p>
    </section>
  );
}
