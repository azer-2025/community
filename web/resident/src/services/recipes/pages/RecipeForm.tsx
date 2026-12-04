import { Minus, Plus } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import {
  BASE,
  type CustomRecipe,
  createMyRecipe,
  getMeta,
  getMyRecipe,
  type Meta,
  type Nutrients,
  type RecipeIngredient,
  UNITS,
  type Unit,
  updateMyRecipe,
} from '../api';
import { NUTRIENT_LABELS } from '../NutritionCard';

type Limits = Meta['custom'];
type Row = {
  id: number;
  name: string;
  amount: string;
  unit: Unit;
  grams: string;
  macros: Partial<Record<keyof Nutrients, string>>;
};

const macroKeys = Object.keys(NUTRIENT_LABELS) as (keyof Nutrients)[];

function toRow(id: number, ingredient?: RecipeIngredient): Row {
  const macros: Row['macros'] = {};
  if (ingredient?.per_100g) {
    for (const key of macroKeys) macros[key] = String(ingredient.per_100g[key]);
  }
  return {
    id,
    name: ingredient?.name ?? '',
    amount: ingredient ? String(ingredient.amount) : '',
    unit: ingredient?.unit ?? 'g',
    grams: ingredient?.grams === undefined ? '' : String(ingredient.grams),
    macros,
  };
}

const requiresGrams = (unit: Unit) => unit !== 'g' && unit !== 'kg';
const numberWithin = (value: string, max: number) => value.trim() !== '' && Number(value) > 0 && Number(value) <= max;

function ingredientBody(row: Row, limits: Limits): RecipeIngredient {
  const name = row.name.trim();
  const amountMax = row.unit === 'kg' ? limits.amount_max / 1_000 : limits.amount_max;
  const grams = requiresGrams(row.unit) ? row.grams : '';
  if (!name) throw new Error('请填写每样食材的名称');
  if (!numberWithin(row.amount, amountMax))
    throw new Error(`${name}的用量要大于 0，且不能超过 ${amountMax} ${UNITS[row.unit]}`);
  if (grams && !numberWithin(grams, limits.amount_max)) throw new Error(`${name}的折合克数有误`);
  const ingredient: RecipeIngredient = { name, amount: Number(row.amount), unit: row.unit };
  if (grams) ingredient.grams = Number(grams);
  if (macroKeys.some((key) => row.macros[key])) {
    const read = (key: keyof Nutrients) => {
      const text = row.macros[key] ?? '';
      const value = Number(text);
      if (!text.trim() || !Number.isFinite(value) || value < 0 || value > (key === 'kcal' ? 1_000 : 100)) {
        throw new Error(`请为「${name}」填写完整、有效的每 100 克营养值`);
      }
      return value;
    };
    ingredient.per_100g = {
      kcal: read('kcal'),
      protein_g: read('protein_g'),
      fat_g: read('fat_g'),
      carbs_g: read('carbs_g'),
    };
  }
  return ingredient;
}

export default function RecipeForm() {
  const { id } = useParams();
  return <LoadForm key={id ?? 'new'} id={id} />;
}

function LoadForm({ id }: { id?: string }) {
  const title = id ? '编辑菜谱' : '新建菜谱';
  const [data, reload, error] = useLoad(
    () => Promise.all([getMeta(), id ? getMyRecipe(id) : Promise.resolve(null)]),
    [id],
  );

  return (
    <div className="r-page rc-page">
      <NavBar title={title} />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : data ? (
        <Form limits={data[0].custom} original={data[1]} />
      ) : (
        <Skeleton className="r-card">
          <Sk w="45%" h={20} />
          <Sk w="100%" h={44} style={{ marginTop: 12 }} />
        </Skeleton>
      )}
    </div>
  );
}

function Form({ limits, original }: { limits: Limits; original: CustomRecipe | null }) {
  const [name, setName] = useState(original?.name ?? '');
  const [servings, setServings] = useState(String(original?.servings ?? 2));
  const [rows, setRows] = useState<Row[]>(() =>
    original ? original.ingredients.map((item, i) => toRow(i, item)) : [toRow(0)],
  );
  const nextRow = useRef(rows.length);
  const [steps, setSteps] = useState(original?.steps.join('\n') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const toast = useToast();
  const patch = (id: number, changes: Partial<Row>) =>
    setRows((old) => old.map((row) => (row.id === id ? { ...row, ...changes } : row)));

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const title = name.trim();
    const count = Number(servings);
    const instructions = steps
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    try {
      if (!title || title.length > limits.name_max) throw new Error('请填写有效的菜谱名称');
      if (!Number.isInteger(count) || count < 1 || count > limits.servings_max) {
        throw new Error(`份数需为 1 至 ${limits.servings_max} 的整数`);
      }
      if (
        !instructions.length ||
        instructions.length > limits.steps_max ||
        instructions.some((line) => line.length > limits.step_max_length)
      ) {
        throw new Error(`请按每行一步填写，共 1 至 ${limits.steps_max} 步，每步最多 ${limits.step_max_length} 个字`);
      }
      const body = {
        name: title,
        servings: count,
        ingredients: rows.map((row) => ingredientBody(row, limits)),
        steps: instructions,
      };
      setBusy(true);
      const saved = original ? await updateMyRecipe(String(original.id), body) : await createMyRecipe(body);
      toast('菜谱已保存');
      navigate(`${BASE}/mine/${saved.id}`, { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存失败，请重试');
      setBusy(false);
    }
  };

  return (
    <>
      <form id="rc-edit-recipe" className="r-scroll rc-scroll" noValidate onSubmit={save}>
        <div className="r-card">
          <label className="rc-label" htmlFor="rc-recipe-name">
            菜谱名称
          </label>
          <input
            className="rc-input"
            id="rc-recipe-name"
            value={name}
            maxLength={limits.name_max}
            onChange={(e) => setName(e.target.value)}
          />
          <label className="rc-label" htmlFor="rc-recipe-servings">
            份数
          </label>
          <input
            className="rc-input"
            id="rc-recipe-servings"
            type="number"
            inputMode="numeric"
            min="1"
            max={limits.servings_max}
            value={servings}
            onChange={(e) => setServings(e.target.value)}
          />
        </div>
        <section className="r-card">
          <h2 className="rc-title">食材与用量</h2>
          <datalist id="rc-reference-foods">
            {limits.reference_foods.map((food) => (
              <option key={food} value={food} />
            ))}
          </datalist>
          {rows.map((row, index) => (
            <IngredientFields
              key={row.id}
              row={row}
              index={index}
              maxName={limits.ingredient_name_max}
              patch={(changes) => patch(row.id, changes)}
              remove={rows.length > 1 ? () => setRows((items) => items.filter((i) => i.id !== row.id)) : undefined}
            />
          ))}
          <Button
            kind="ghost"
            block
            disabled={rows.length >= limits.ingredients_max}
            onClick={() => {
              const row = toRow(nextRow.current++);
              setRows((items) => [...items, row]);
            }}
          >
            <Plus size={18} /> 添加食材
          </Button>
        </section>
        <section className="r-card">
          <label className="rc-title" htmlFor="rc-recipe-steps">
            做法
          </label>
          <textarea
            className="rc-input rc-recipe-steps"
            id="rc-recipe-steps"
            rows={5}
            value={steps}
            onChange={(e) => setSteps(e.target.value)}
            placeholder="每行填写一个步骤"
          />
        </section>
      </form>
      <div className="rc-actions rc-save-actions">
        {error && (
          <p className="rc-save-error" role="alert">
            {error}
          </p>
        )}
        <Button block type="submit" form="rc-edit-recipe" loading={busy}>
          保存菜谱
        </Button>
      </div>
    </>
  );
}

function IngredientFields({
  row,
  index,
  maxName,
  patch,
  remove,
}: {
  row: Row;
  index: number;
  maxName: number;
  patch: (changes: Partial<Row>) => void;
  remove?: () => void;
}) {
  return (
    <fieldset className="rc-ingredient-fields">
      <legend>食材 {index + 1}</legend>
      <label className="rc-field">
        食材名称
        <input
          className="rc-input"
          list="rc-reference-foods"
          maxLength={maxName}
          placeholder="如：番茄"
          value={row.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
      </label>
      <div className="rc-field-columns">
        <label className="rc-field">
          用量
          <input
            className="rc-input"
            type="number"
            inputMode="decimal"
            step="any"
            value={row.amount}
            onChange={(e) => patch({ amount: e.target.value })}
          />
        </label>
        <label className="rc-field">
          单位
          <select className="rc-input" value={row.unit} onChange={(e) => patch({ unit: e.target.value as Unit })}>
            {(Object.entries(UNITS) as [Unit, string][]).map(([unit, label]) => (
              <option key={unit} value={unit}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {requiresGrams(row.unit) && (
        <label className="rc-field">
          折合克数（选填）
          <input
            className="rc-input"
            type="number"
            inputMode="decimal"
            step="any"
            value={row.grams}
            onChange={(e) => patch({ grams: e.target.value })}
          />
        </label>
      )}
      <details className="rc-reference-form">
        <summary>填写包装营养值（选填）</summary>
        <p className="rc-hint">按包装上每 100 克的数据填写。留空时使用可匹配的常见食材参考值。</p>
        <div className="rc-field-columns">
          {macroKeys.map((key) => (
            <label className="rc-field" key={key}>
              {NUTRIENT_LABELS[key]}（{key === 'kcal' ? '千卡' : '克'}）
              <input
                className="rc-input"
                type="number"
                inputMode="decimal"
                step="any"
                value={row.macros[key] ?? ''}
                onChange={(e) => patch({ macros: { ...row.macros, [key]: e.target.value } })}
              />
            </label>
          ))}
        </div>
      </details>
      {remove && (
        <Button kind="ghost" onClick={remove} aria-label={`移除食材 ${index + 1}`}>
          <Minus size={16} />
          移除食材
        </Button>
      )}
    </fieldset>
  );
}
