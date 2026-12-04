"""食材营养估算。参考表来自 USDA FoodData Central SR Legacy，按可食部分每 100 克。"""

import re
from unicodedata import normalize

NUTRIENTS = ("kcal", "protein_g", "fat_g", "carbs_g")

# 中文名、FoodData Central ID、每 100 克热量/蛋白质/脂肪/碳水、常见别名。
FOODS = (
    ("鸡蛋（生）", 171287, (143, 12.56, 9.51, 0.72), ("鸡蛋", "生鸡蛋", "全蛋")),
    ("番茄（生）", 170457, (18, 0.88, 0.20, 3.89), ("番茄", "西红柿")),
    ("鸡胸肉（生、去皮）", 171077, (120, 22.50, 2.62, 0), ("鸡胸肉", "去皮鸡胸肉", "鸡胸肉（生）")),
    ("米饭（熟）", 169757, (130, 2.69, 0.28, 28.17), ("米饭", "熟米饭", "白米饭")),
    ("白米（生）", 169756, (365, 7.13, 0.66, 79.95), ("大米", "生大米", "白米")),
    ("土豆（生）", 170026, (77, 2.05, 0.09, 17.49), ("土豆", "马铃薯")),
    ("西兰花（生）", 170379, (34, 2.82, 0.37, 6.64), ("西兰花", "西蓝花")),
    ("胡萝卜（生）", 170393, (41, 0.93, 0.24, 9.58), ("胡萝卜",)),
    ("黄瓜（生、带皮）", 168409, (15, 0.65, 0.11, 3.63), ("黄瓜", "黄瓜（生）")),
    ("菠菜（生）", 168462, (23, 2.86, 0.39, 3.63), ("菠菜",)),
    ("洋葱（生）", 170000, (40, 1.10, 0.10, 9.34), ("洋葱",)),
    ("红薯（生）", 168482, (86, 1.57, 0.05, 20.12), ("红薯", "甘薯")),
    ("蒜（生）", 169230, (149, 6.36, 0.50, 33.06), ("蒜", "大蒜", "蒜瓣")),
    ("豆腐（普通、硫酸钙凝固）", 172476, (76, 8.08, 4.78, 1.87), ()),
    ("燕麦（干）", 169705, (389, 16.89, 6.90, 66.27), ("燕麦",)),
    ("全脂牛奶", 171265, (61, 3.15, 3.25, 4.80), ()),
    ("香蕉（生）", 173944, (89, 1.09, 0.33, 22.84), ("香蕉",)),
    ("苹果（生、带皮）", 171688, (52, 0.26, 0.17, 13.81), ("苹果",)),
    ("大豆油", 171411, (884, 0, 100, 0), ("豆油",)),
    ("橄榄油", 171413, (884, 0, 100, 0), ()),
    ("水", None, (0, 0, 0, 0), ("清水",)),
)
REFERENCE_FOODS = [name for name, _, _, _ in FOODS]
_REFERENCE = {
    normalize("NFKC", name): dict(zip(NUTRIENTS, values, strict=True))
    for canonical, _, values, aliases in FOODS
    for name in (canonical, *aliases)
}
_WEIGHT = re.compile(r"(\d+(?:\.\d+)?)\s*(千克|公斤|kg|克|g)", re.IGNORECASE)


def _grams(ingredient: dict) -> float | None:
    unit = ingredient["unit"]
    if unit == "g":
        return ingredient["amount"]
    if unit == "kg":
        return ingredient["amount"] * 1_000
    return ingredient.get("grams")


def estimate(ingredients: list[dict], servings: int | None) -> dict:
    total = dict.fromkeys(NUTRIENTS, 0.0)
    known = 0
    weights = []
    missing = []
    for ingredient in ingredients:
        name = ingredient["name"]
        grams = _grams(ingredient)
        weights.append(grams)
        nutrients = ingredient.get("per_100g") or _REFERENCE.get(normalize("NFKC", name).strip())
        if grams is None or nutrients is None:
            missing.append(name)
            continue
        known += 1
        for key in NUTRIENTS:
            total[key] += nutrients[key] * grams / 100

    return {
        "servings": servings,
        "ingredient_grams": round(sum(w for w in weights if w is not None), 1)
        if weights and all(w is not None for w in weights)
        else None,
        "total": {k: round(v, 1) for k, v in total.items()} if known else None,
        "per_serving": {k: round(v / servings, 1) for k, v in total.items()} if known and servings else None,
        "missing": list(dict.fromkeys(missing)),
    }


def generated_dish_nutrition(dish: dict) -> dict:
    """旧版做法使用自由文本用量。只换算明确的重量，缺少份数时只显示整道菜。"""
    servings = dish.get("servings")
    if type(servings) is not int or servings < 1:
        servings = None

    ingredients = []
    for item in dish["ingredients"]:
        amount = normalize("NFKC", item["amount"]).strip()
        match = _WEIGHT.fullmatch(amount)
        grams = None
        if match:
            value = float(match[1])
            factor = 1_000 if match[2].lower() in ("千克", "公斤", "kg") else 1
            if 0 < value * factor <= 100_000:
                grams = value * factor
        ingredients.append({"name": item["name"], "unit": "g" if grams else None, "amount": grams})
    return estimate(ingredients, servings)
