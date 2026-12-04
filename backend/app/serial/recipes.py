"""营养菜谱转 JSON（D-131）。"""

from ..models.recipes import CustomRecipe, RecipeFridge, RecipeMember, RecipePlan
from ..rules import recipes as rules
from ..rules.ai_label import LABEL_TEXT
from ..services.recipe_nutrition import estimate
from ..services.recipes import dates_of
from ..timeutil import iso


def member_out(m: RecipeMember) -> dict:
    return {
        "id": m.id,
        "name": m.name,
        "conditions": m.conditions,
        "condition_names": [rules.CONDITIONS[c] for c in m.conditions if c in rules.CONDITIONS],
        "allergies": m.allergies,
    }


def fridge_out(f: RecipeFridge) -> dict:
    return {"id": f.id, "name": f.name, "amount": f.amount, "source": f.source}


def plan_out(p: RecipePlan) -> dict:
    return {
        "id": p.id,
        "start_on": p.start_on.isoformat(),
        "days": [{"date": d, **meals} for d, meals in zip(dates_of(p), p.days, strict=True)],
        "shopping": p.shopping,
        "note": p.note,
        "cooked": sorted((p.dishes or {}).keys()),
        "created_at": iso(p.created_at),
        "label": LABEL_TEXT,
        "disclaimer": rules.DISCLAIMER,
        "shop_link": rules.SHOP_LINK,
    }


def custom_recipe_card(row: CustomRecipe) -> dict:
    return {"id": row.id, "name": row.name, "servings": row.servings, "updated_at": iso(row.updated_at)}


def custom_recipe_out(row: CustomRecipe) -> dict:
    return {
        **custom_recipe_card(row),
        "ingredients": row.ingredients,
        "steps": row.steps,
        "nutrition": estimate(row.ingredients, row.servings),
    }
