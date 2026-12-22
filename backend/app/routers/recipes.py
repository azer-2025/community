"""营养菜谱（D-131，docs/rules/recipes.md）：居民端接口，用居民会话令牌，按户共享（D-109）。

登记家人饮食情况；冰箱食材（手动加，或拍冰箱照片识别后勾选加）；大模型排一周早中晚菜谱和采购清单；单道菜看做法。
采购清单在居民端「去周边好店买」跳到周边好店（/s/shops/），这里不自建下单。
"""

from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy.orm import Session

from .. import config
from ..agent import llm
from ..ai import vision
from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import recipes as rules
from ..rules.ai_label import LABEL_TEXT
from ..serial.recipes import custom_recipe_card, custom_recipe_out, fridge_out, member_out, plan_out
from ..services import recipes as recipes_service
from ..services.recipe_nutrition import REFERENCE_FOODS, generated_dish_nutrition
from ..services.resident_points import charge
from ..services.storage import start_upload

router = APIRouter(prefix="/api/recipes", tags=["智能菜谱"])
LLM_TIMEOUT = 90


async def _complete(messages: list[dict], tools: list[dict]) -> dict:
    """一次模型调用（DeepSeek）。测试里整个换成假的。"""
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await llm.complete(http, messages, tools)


def _need_llm() -> None:
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "菜谱助手暂时不能用，请稍后再试")


@router.get("/meta")
def meta(me: Resident = Depends(current_resident)):
    return {
        "conditions": rules.CONDITIONS,
        "condition_rules": rules.CONDITION_RULES,
        "meals": rules.MEALS,
        "limits": {
            "members": rules.MEMBERS_MAX,
            "name": rules.NAME_MAX,
            "allergies": rules.ALLERGY_MAX,
            "fridge": rules.FRIDGE_MAX,
        },
        "custom": {
            "name_max": rules.CUSTOM_NAME_MAX,
            "servings_max": rules.CUSTOM_SERVINGS_MAX,
            "ingredients_max": rules.CUSTOM_INGREDIENTS_MAX,
            "ingredient_name_max": rules.CUSTOM_INGREDIENT_NAME_MAX,
            "steps_max": rules.CUSTOM_STEPS_MAX,
            "step_max_length": rules.CUSTOM_STEP_MAX_LENGTH,
            "amount_max": rules.CUSTOM_AMOUNT_MAX,
            "reference_foods": REFERENCE_FOODS,
        },
        "disclaimer": rules.DISCLAIMER,
        "shop_link": rules.SHOP_LINK,
    }


class MemberBody(BaseModel):
    name: str = Field(max_length=50)
    conditions: list[str] = []
    allergies: str = Field("", max_length=200)


def _member_in(body: MemberBody) -> recipes_service.MemberIn:
    return recipes_service.MemberIn(name=body.name, conditions=body.conditions, allergies=body.allergies)


@router.get("/members")
def list_members(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return [member_out(m) for m in recipes_service.members(db, me)]


@router.post("/members")
def add_member(body: MemberBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return member_out(recipes_service.add_member(db, me, _member_in(body)))


@router.put("/members/{member_id}")
def update_member(
    member_id: int, body: MemberBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return member_out(recipes_service.update_member(db, me, member_id, _member_in(body)))


@router.delete("/members/{member_id}", status_code=204)
def delete_member(member_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    recipes_service.remove_member(db, me, member_id)


@router.get("/fridge")
def list_fridge(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return [fridge_out(f) for f in recipes_service.fridge(db, me)]


class FridgeItem(BaseModel):
    name: str = Field(max_length=50)
    amount: str = Field("", max_length=50)


class FridgeIn(BaseModel):
    items: list[FridgeItem]
    source: str = Field("manual", description="manual 手动加 / photo 拍冰箱认出来勾选的")


@router.post("/fridge")
def add_fridge(body: FridgeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """加几样食材（同名的只改数量），返回冰箱里全部食材。"""
    if body.source not in ("manual", "photo"):
        raise HTTPException(400, "来源只能是 manual 或 photo")
    rows = recipes_service.add_fridge(db, me, [(i.name, i.amount) for i in body.items], body.source)
    return [fridge_out(f) for f in rows]


@router.delete("/fridge/{item_id}", status_code=204)
def delete_fridge(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    recipes_service.remove_fridge(db, me, item_id)


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一张冰箱照片（docs/storage.md「前端直传」）。"""
    return start_upload(
        db, recipes_service.SERVICE, body.filename, body.content_type, body.size, recipes_service.uploader_of(me)
    )


class ScanIn(BaseModel):
    file_id: int


@router.post("/fridge/scan")
def scan_fridge(body: ScanIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """认冰箱照片里的食材（十几秒），返回给居民勾选；不直接加进冰箱，照片认完就删。"""
    if not vision.available():
        raise HTTPException(503, "识别服务还没开通，请手动加")
    with new_http() as http:
        items = recipes_service.scan_fridge(http, db, me, body.file_id)
    return {"items": items, "label": "AI 识别"}


@router.post("/plans")
async def make_plan(
    request: Request, response: Response, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """按家人情况和冰箱食材排一周菜谱和采购清单（二三十秒）。"""
    _need_llm()
    prompt, avoid = recipes_service.plan_prompt(db, me)
    with charge(request, response, me, "recipe"):
        try:
            days, shopping, note = await recipes_service.make_plan(_complete, prompt, avoid)
        except (recipes_service.ModelError, httpx.HTTPError) as e:
            raise HTTPException(502, "这次没排出来，请稍后再试") from e
        return plan_out(recipes_service.save_plan(db, me, days, shopping, note))


@router.get("/plans/latest")
def latest_plan(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """最近排的一份菜谱，没排过是 null。"""
    row = recipes_service.latest_plan(db, me)
    return {"plan": plan_out(row) if row else None}


@router.get("/plans/{plan_id}")
def get_plan(plan_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return plan_out(recipes_service.plan_of(db, me, plan_id))


class BoughtIn(BaseModel):
    bought: list[str] = Field(description="采购清单里已经买了的食材名")


@router.put("/plans/{plan_id}/shopping")
def set_bought(plan_id: int, body: BoughtIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return plan_out(recipes_service.set_bought(db, me, plan_id, body.bought))


class DishIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)


@router.post("/plans/{plan_id}/dish")
async def dish(
    request: Request,
    response: Response,
    plan_id: int,
    body: DishIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """单道菜的做法：看过的直接给，第一次看由大模型写（十几秒）并存起来。"""
    plan = recipes_service.plan_of(db, me, plan_id)
    if body.name not in (plan.dishes or {}):
        _need_llm()
    with charge(request, response, me, "dish", body.name not in (plan.dishes or {})):
        try:
            detail = await recipes_service.dish_detail(_complete, db, me, plan, body.name)
        except (recipes_service.ModelError, httpx.HTTPError) as e:
            raise HTTPException(502, "做法这次没写出来，请稍后再试") from e
        return {
            "name": body.name,
            **detail,
            "label": LABEL_TEXT,
            "disclaimer": rules.DISCLAIMER,
            "nutrition": generated_dish_nutrition(detail),
        }


# ---- 我的菜谱 ----

RecipeName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=rules.CUSTOM_NAME_MAX)]
IngredientName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=rules.CUSTOM_INGREDIENT_NAME_MAX)
]
Step = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=rules.CUSTOM_STEP_MAX_LENGTH)]
Macro = Annotated[float, Field(strict=True, ge=0, le=100, allow_inf_nan=False)]
Quantity = Annotated[float, Field(strict=True, gt=0, le=rules.CUSTOM_AMOUNT_MAX, allow_inf_nan=False)]


class NutrientsPer100g(BaseModel):
    kcal: float = Field(strict=True, ge=0, le=1_000, allow_inf_nan=False)
    protein_g: Macro
    fat_g: Macro
    carbs_g: Macro


class CustomIngredient(BaseModel):
    name: IngredientName
    amount: Quantity
    unit: Literal["g", "kg", "ml", "piece", "tbsp", "tsp"]
    grams: Quantity | None = None
    per_100g: NutrientsPer100g | None = None

    @model_validator(mode="after")
    def validate_weight(self):
        if self.unit == "kg" and self.amount * 1_000 > rules.CUSTOM_AMOUNT_MAX:
            raise ValueError("食材重量不能超过 100 千克")
        if self.unit in ("g", "kg") and self.grams is not None:
            raise ValueError("克、千克可直接换算，无需填写折合克数")
        return self


class CustomRecipeBody(BaseModel):
    name: RecipeName
    servings: int = Field(strict=True, ge=1, le=rules.CUSTOM_SERVINGS_MAX)
    ingredients: list[CustomIngredient] = Field(min_length=1, max_length=rules.CUSTOM_INGREDIENTS_MAX)
    steps: list[Step] = Field(min_length=1, max_length=rules.CUSTOM_STEPS_MAX)


@router.get("/mine")
def list_custom_recipes(
    page: int = Query(1, ge=1, le=100_000),
    size: int = Query(20, ge=1, le=50),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    rows, has_more = recipes_service.custom_recipes(db, me, page, size)
    return {"items": [custom_recipe_card(row) for row in rows], "has_more": has_more}


@router.post("/mine", status_code=201)
def create_custom_recipe(
    body: CustomRecipeBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return custom_recipe_out(recipes_service.save_custom_recipe(db, me, **body.model_dump(exclude_none=True)))


@router.get("/mine/{recipe_id}")
def get_custom_recipe(recipe_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return custom_recipe_out(recipes_service.custom_recipe_of(db, me, recipe_id))


@router.put("/mine/{recipe_id}")
def update_custom_recipe(
    recipe_id: int, body: CustomRecipeBody, me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    return custom_recipe_out(
        recipes_service.save_custom_recipe(db, me, recipe_id=recipe_id, **body.model_dump(exclude_none=True))
    )


@router.delete("/mine/{recipe_id}", status_code=204)
def delete_custom_recipe(recipe_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    recipes_service.delete_custom_recipe(db, me, recipe_id)
