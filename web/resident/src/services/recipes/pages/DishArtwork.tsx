import type { Dish, Food } from '../cookbook';

const tones: Record<Food, [string, string]> = {
  rice: ['#f7edd8', '#cebca0'],
  brown: ['#b98461', '#8b6152'],
  millet: ['#f3c05d', '#c99040'],
  quinoa: ['#ddb27a', '#9c7858'],
  flour: ['#e0bb91', '#c4986a'],
  corn: ['#f2bf42', '#d89729'],
  sweet: ['#de9751', '#a96c38'],
  egg: ['#f6ce58', '#d49d2a'],
  milk: ['#fff4d1', '#e5c988'],
  pork: ['#b77b59', '#935943'],
  shrimp: ['#f08772', '#bf5c4b'],
  salmon: ['#ee9375', '#c66d58'],
  tofu: ['#f5e2b7', '#c5a870'],
  chickpeas: ['#deaa62', '#ae7841'],
  pumpkin: ['#f2953d', '#c7642a'],
  carrot: ['#ed8742', '#bb612a'],
  tomato: ['#e65e48', '#b74639'],
  greens: ['#6f9f65', '#426d49'],
  broccoli: ['#609d62', '#3b6f4e'],
  spinach: ['#4d8d5c', '#2f6043'],
  cabbage: ['#a0ba6e', '#5c824e'],
  zucchini: ['#abd16e', '#567e4d'],
  mushroom: ['#9d725d', '#6c4d46'],
  garlic: ['#f4e4bf', '#c0a87b'],
  ginger: ['#eac46f', '#b78a4e'],
  oil: ['#f3dfba', '#dabd88'],
};

const grains = new Set<Food>(['rice', 'brown', 'quinoa', 'millet', 'corn', 'chickpeas']);
const leaves = new Set<Food>(['spinach', 'greens', 'cabbage', 'broccoli']);
const trim = new Set<Food>(['oil', 'milk', 'garlic', 'ginger']);

function seed(name: string) {
  return Array.from(name).reduce((out, char) => (out * 31 + (char.codePointAt(0) ?? 0)) >>> 0, 1);
}

function piece(food: Food, size: number) {
  const [fill, edge] = tones[food];
  if (food === 'salmon') {
    return <path d="M-12-4C-4-9 6-9 12-3L10 6C3 10-6 10-12 5Z" fill={fill} stroke={edge} strokeWidth=".8" />;
  }
  if (food === 'shrimp') {
    return (
      <path
        d="M-9 3C-5-8 10-6 9 2c-1 5-7 7-13 3M-8 3l-5 2"
        fill="none"
        stroke={fill}
        strokeWidth="4"
        strokeLinecap="round"
      />
    );
  }
  if (food === 'tomato') {
    return <path d="M-8 3C-7-5 2-8 8-3L5 5Q0 8-8 3Z" fill={fill} stroke={edge} strokeWidth=".6" />;
  }
  if (food === 'zucchini') {
    return <ellipse rx={size} ry={size * 0.78} fill={fill} stroke={edge} strokeWidth="1.2" />;
  }
  if (leaves.has(food)) {
    return (
      <>
        <path d="M-10 4C-7-6 6-8 10-2C11 3 1 8-10 4Z" fill={fill} stroke={edge} strokeWidth=".6" />
        <path d="M-10 4 4-2" fill="none" stroke="#ebedb3" strokeWidth="1" />
      </>
    );
  }
  if (grains.has(food)) return <ellipse rx={size * 0.6} ry={size * 0.31} fill={fill} stroke={edge} strokeWidth=".75" />;
  return (
    <rect
      x={-size}
      y={-size * 0.55}
      width={size * 2}
      height={size * 1.1}
      rx={food === 'tofu' ? 1.5 : 3}
      fill={fill}
      stroke={edge}
      strokeWidth=".55"
    />
  );
}

/** Local original ingredient artwork. Illustrative only; text remains the ingredient source of truth. */
export default function DishArtwork({ recipe }: { recipe: Dish }) {
  const items = recipe.ingredients.map(([key]) => key).filter((key) => !trim.has(key));
  const solids = items.filter((key) => !grains.has(key));
  const isBowl = /粥|糊|羹|汤|饭|焖藜麦/.test(recipe.name);
  const mix = items.length ? items : (['rice'] as Food[]);
  const ink = tones[mix[0]][0];
  const slow = seed(recipe.name);
  return (
    <svg
      className="rc-dish-artwork"
      viewBox="0 0 94 76"
      aria-hidden="true"
      focusable="false"
      data-dish-art={recipe.name}
    >
      <rect width="94" height="76" rx="12" fill={isBowl ? '#f3eee5' : '#f0f1e9'} />
      <ellipse cx="48" cy="45" rx="36" ry="26" fill="#c9c4ae" opacity=".56" />
      <ellipse cx="47" cy="38" rx="36" ry="28" fill="#fffaf0" stroke="#d4cdbb" strokeWidth="1" />
      <ellipse cx="47" cy="38" rx="28.5" ry="21" fill={isBowl ? '#eadcc0' : '#f2e7d6'} />
      {isBowl && <ellipse cx="47" cy="38" rx="27" ry="20" fill={ink} opacity=".67" />}
      {Array.from({ length: isBowl ? 24 : 14 }, (_, i) => {
        const n = i * 37 + slow;
        const angle = i * 2.399963;
        const radius = Math.sqrt((i + 0.7) / (isBowl ? 25 : 16));
        const x = 47 + Math.cos(angle) * radius * 24;
        const y = 38 + Math.sin(angle) * radius * 17;
        const food = (solids.length && i % 4 === 0 ? solids[(n + i) % solids.length] : mix[i % mix.length]) ?? 'rice';
        const size = 2.2 + (n % 4);
        const scale = food === 'salmon' ? 0.58 : food === 'shrimp' || leaves.has(food) ? 0.66 : 1;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rendering a fixed set of deterministic marks without reordering
          <g key={i} transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(n % 150) - 75}) scale(${scale})`}>
            {piece(food, size)}
          </g>
        );
      })}
      <path d="M22 26c4-5 9-8 18-10" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" opacity=".9" />
    </svg>
  );
}
