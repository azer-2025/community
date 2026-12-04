"""营养菜谱（D-131，docs/rules/recipes.md）：家人饮食情况、冰箱食材（可拍照识别）、大模型排一周菜谱和采购清单、单道菜做法。

按户共享（D-109）。看图用百炼千问 VL（ai/vision.py），排菜谱、写做法用 DeepSeek（agent/llm.py）；模型调用由路由传进来，测试里换成假的。
"""

import json
import re
import tempfile
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import AiError
from ..models.houses import Resident
from ..models.recipes import CustomRecipe, RecipeFridge, RecipeMember, RecipePlan
from ..models.storage import StoredFile
from ..rules import recipes as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_today, utcnow
from . import household
from . import storage as uploads

SERVICE = "recipes"
Complete = Callable[[list[dict], list[dict]], Awaitable[dict]]


class ModelError(RuntimeError):
    """模型没按要求回（不是 JSON、天数不对、含过敏食材）。"""


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


def home_of(me: Resident) -> tuple[int, str]:
    return me.house_id, household.group_of(me)


def _owned(row, me: Resident, what: str):
    if row is None or (row.house_id, row.house_group) != home_of(me):
        raise HTTPException(404, f"没有这个{what}")
    return row


def parse_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict):
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


# ---- 家人 ----


@dataclass
class MemberIn:
    name: str
    conditions: list[str]
    allergies: str = ""


def _check_member(body: MemberIn) -> MemberIn:
    body.name = body.name.strip()
    body.allergies = body.allergies.strip()
    if not 1 <= len(body.name) <= rules.NAME_MAX:
        raise HTTPException(400, f"称呼 1～{rules.NAME_MAX} 个字，如「爷爷」「小宝」")
    bad = [c for c in body.conditions if c not in rules.CONDITIONS]
    if bad:
        raise HTTPException(400, f"没有这种情况：{bad[0]}")
    body.conditions = list(dict.fromkeys(body.conditions))
    if len(body.allergies) > rules.ALLERGY_MAX:
        raise HTTPException(400, f"过敏、忌口不超过 {rules.ALLERGY_MAX} 个字")
    return body


def members(db: Session, me: Resident) -> list[RecipeMember]:
    house_id, group = home_of(me)
    stmt = select(RecipeMember).where(RecipeMember.house_id == house_id, RecipeMember.house_group == group)
    return list(db.scalars(stmt.order_by(RecipeMember.id)))


def add_member(db: Session, me: Resident, body: MemberIn) -> RecipeMember:
    body = _check_member(body)
    if len(members(db, me)) >= rules.MEMBERS_MAX:
        raise HTTPException(400, f"最多登记 {rules.MEMBERS_MAX} 位家人")
    house_id, group = home_of(me)
    row = RecipeMember(house_id=house_id, house_group=group, created_by=me.id, **body.__dict__)
    db.add(row)
    db.commit()
    return row


def update_member(db: Session, me: Resident, member_id: int, body: MemberIn) -> RecipeMember:
    row = _owned(db.get(RecipeMember, member_id), me, "家人")
    for k, v in _check_member(body).__dict__.items():
        setattr(row, k, v)
    db.commit()
    return row


def remove_member(db: Session, me: Resident, member_id: int) -> None:
    db.delete(_owned(db.get(RecipeMember, member_id), me, "家人"))
    db.commit()


def allergens(rows: list[RecipeMember]) -> list[str]:
    words = []
    for m in rows:
        words += [w.strip() for w in re.split(r"[、,，;；/\s]+", m.allergies) if w.strip()]
    return list(dict.fromkeys(w.removesuffix("过敏") for w in words if w.removesuffix("过敏")))


# ---- 冰箱 ----


def fridge(db: Session, me: Resident) -> list[RecipeFridge]:
    house_id, group = home_of(me)
    stmt = select(RecipeFridge).where(RecipeFridge.house_id == house_id, RecipeFridge.house_group == group)
    return list(db.scalars(stmt.order_by(RecipeFridge.id)))


def add_fridge(db: Session, me: Resident, items: list[tuple[str, str]], source: str) -> list[RecipeFridge]:
    """加几样食材；已经有的同名食材只改数量。"""
    have = {f.name: f for f in fridge(db, me)}
    house_id, group = home_of(me)
    for name, amount in items:
        name, amount = name.strip(), amount.strip()[:20]
        if not name:
            continue
        if len(name) > rules.FRIDGE_NAME_MAX:
            raise HTTPException(400, f"食材名不超过 {rules.FRIDGE_NAME_MAX} 个字")
        if name in have:
            have[name].amount = amount or have[name].amount
            continue
        if len(have) >= rules.FRIDGE_MAX:
            raise HTTPException(400, f"冰箱里最多记 {rules.FRIDGE_MAX} 样，先删掉吃完的")
        row = RecipeFridge(
            house_id=house_id, house_group=group, name=name, amount=amount, source=source, created_by=me.id
        )
        db.add(row)
        have[name] = row
    db.commit()
    return fridge(db, me)


def remove_fridge(db: Session, me: Resident, item_id: int) -> None:
    db.delete(_owned(db.get(RecipeFridge, item_id), me, "食材"))
    db.commit()


FRIDGE_PROMPT = (
    "这是一张冰箱里面或者厨房台面的照片。请列出能看到的食材（蔬菜、水果、肉蛋奶、豆制品、调料除外），"
    "每样估一个大概的数量。只回一个 JSON，不要别的文字："
    '{"items": [{"name": "西红柿", "amount": "3 个"}, {"name": "鸡蛋", "amount": "半盒"}]}。'
    "看不清的不要猜，没有食材就回空列表。"
)


def scan_fridge(http: httpx.Client, db: Session, me: Resident, file_id: int) -> list[dict]:
    """认冰箱照片里的食材，返回给居民勾选；照片认完就删，不直接加进冰箱。"""
    f = uploads.finish_upload(db, file_id, uploader_of(me), SERVICE)
    bucket = BUCKETS[SERVICE]
    try:
        with tempfile.TemporaryDirectory(prefix="recipes-") as tmp:
            path = Path(tmp) / f"fridge.{f.key.rsplit('.', 1)[-1]}"
            path.write_bytes(storage.read(bucket, f.key))
            try:
                data = parse_json(vision.describe(http, db, path, FRIDGE_PROMPT, caller="recipes-fridge").text)
            except AiError as e:
                raise HTTPException(502, "识别服务暂时连不上，请稍后再试，或者手动加") from e
            except ModelError as e:
                raise HTTPException(502, "这张没认出来，请重拍一张，或者手动加") from e
    finally:
        storage.delete(bucket, f.key)
        db.delete(db.get(StoredFile, f.id))
        db.commit()
    have = {r.name for r in fridge(db, me)}
    out, seen = [], set()
    for item in data.get("items") or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[: rules.FRIDGE_NAME_MAX]
        if name and name not in seen:
            seen.add(name)
            out.append({"name": name, "amount": str(item.get("amount") or "").strip()[:20], "have": name in have})
    return out


# ---- 一周菜谱 ----


def family_text(rows: list[RecipeMember]) -> str:
    if not rows:
        return "家人：没有登记特别情况，按普通成年人营养均衡排。"
    lines = ["家人："]
    for m in rows:
        needs = "；".join(f"{rules.CONDITIONS[c]}：{rules.CONDITION_RULES[c]}" for c in m.conditions) or "没有特别情况"
        allergy = f"；过敏忌口：{m.allergies}" if m.allergies else ""
        lines.append(f"- {m.name}：{needs}{allergy}")
    return "\n".join(lines)


PLAN_SYSTEM = (
    "你是社区的营养菜谱助手，给一家人排家常菜谱，做法简单、食材在菜市场买得到。"
    "要照顾到每位家人的情况，过敏、忌口的食材一样都不能出现（菜名、采购清单里都不能有）。"
    f"排 {rules.PLAN_DAYS} 天，每天{'、'.join(rules.MEALS.values())}，每顿 1～{rules.DISHES_PER_MEAL_MAX} 道（主食也算一道）。"
    "先用冰箱里已有的食材；采购清单只列还要买的，合并同类、写大概的量，"
    f"不超过 {rules.SHOPPING_MAX} 样。"
    '只回 JSON：{"note": "一两句话说这一周怎么照顾家人", '
    '"days": [{"breakfast": ["菜名"], "lunch": ["菜名"], "dinner": ["菜名"]}], '
    '"shopping": [{"name": "食材", "amount": "大概的量"}]}'
)


def _clean_meal(value) -> list[str]:
    if not isinstance(value, list):
        return []
    names = [str(v).strip()[:20] for v in value if str(v).strip()]
    return list(dict.fromkeys(names))[: rules.DISHES_PER_MEAL_MAX]


def parse_plan(text: str) -> tuple[list[dict], list[dict], str]:
    data = parse_json(text)
    days = data.get("days")
    if not isinstance(days, list) or len(days) < rules.PLAN_DAYS:
        raise ModelError("菜谱天数不够")
    out_days = []
    for day in days[: rules.PLAN_DAYS]:
        if not isinstance(day, dict):
            raise ModelError("菜谱格式不对")
        meals = {m: _clean_meal(day.get(m)) for m in rules.MEALS}
        if not all(meals.values()):
            raise ModelError("有一顿没排菜")
        out_days.append(meals)
    shopping = []
    for item in data.get("shopping") or []:
        if isinstance(item, dict) and str(item.get("name") or "").strip():
            shopping.append(
                {
                    "name": str(item["name"]).strip()[:20],
                    "amount": str(item.get("amount") or "").strip()[:20],
                    "bought": False,
                }
            )
    return out_days, shopping[: rules.SHOPPING_MAX], str(data.get("note") or "").strip()[:300]


def hits_allergen(words: list[str], texts: list[str]) -> str | None:
    for w in words:
        for t in texts:
            if w and w in t:
                return w
    return None


def plan_prompt(db: Session, me: Resident) -> tuple[str, list[str]]:
    rows = members(db, me)
    food = fridge(db, me)
    start = cn_today()
    fridge_text = "、".join(f"{f.name}{f.amount and f'（{f.amount}）'}" for f in food) or "冰箱里没登记食材"
    prompt = "\n".join(
        [
            family_text(rows),
            f"冰箱里有：{fridge_text}",
            f"从 {start.isoformat()} 开始排 {rules.PLAN_DAYS} 天。",
        ]
    )
    return prompt, allergens(rows)


async def make_plan(complete: Complete, prompt: str, avoid: list[str]) -> tuple[list[dict], list[dict], str]:
    """排一周；出现过敏食材就重排一次，还有就报错。"""
    messages = [{"role": "system", "content": PLAN_SYSTEM}, {"role": "user", "content": prompt}]
    for _ in range(2):
        days, shopping, note = parse_plan((await complete(messages, [])).get("content") or "")
        texts = [d for day in days for meal in day.values() for d in meal] + [s["name"] for s in shopping]
        bad = hits_allergen(avoid, texts)
        if bad is None:
            return days, shopping, note
        messages = [
            *messages,
            {"role": "user", "content": f"菜谱里出现了过敏的「{bad}」，请重新排，所有菜和采购清单都不能有它。"},
        ]
    raise ModelError(f"菜谱里还有过敏的「{bad}」")


def save_plan(db: Session, me: Resident, days: list[dict], shopping: list[dict], note: str) -> RecipePlan:
    house_id, group = home_of(me)
    row = RecipePlan(
        house_id=house_id,
        house_group=group,
        start_on=cn_today(),
        days=days,
        shopping=shopping,
        note=note,
        dishes={},
        created_by=me.id,
    )
    db.add(row)
    db.commit()
    return row


def latest_plan(db: Session, me: Resident) -> RecipePlan | None:
    house_id, group = home_of(me)
    return db.scalar(
        select(RecipePlan)
        .where(RecipePlan.house_id == house_id, RecipePlan.house_group == group)
        .order_by(RecipePlan.id.desc())
        .limit(1)
    )


def plan_of(db: Session, me: Resident, plan_id: int) -> RecipePlan:
    return _owned(db.get(RecipePlan, plan_id), me, "菜谱")


def set_bought(db: Session, me: Resident, plan_id: int, bought: list[str]) -> RecipePlan:
    row = plan_of(db, me, plan_id)
    wanted = set(bought)
    row.shopping = [{**s, "bought": s["name"] in wanted} for s in row.shopping]
    db.commit()
    return row


def dates_of(plan: RecipePlan) -> list[str]:
    return [(plan.start_on + timedelta(days=i)).isoformat() for i in range(len(plan.days))]


# ---- 单道菜做法 ----

DISH_SYSTEM = (
    "你是社区的营养菜谱助手。写一道家常菜的做法：用料和大概的量、几步做法（每步一句话），"
    "再针对这家人的情况说一句要注意什么（如高血压少放盐）。过敏、忌口的食材不能用。"
    f"写明整道菜能分几份（1～{rules.CUSTOM_SERVINGS_MAX} 的整数），用料优先用可食部分克数，并区分生重和熟重。"
    '只回 JSON：{"servings": 2, "ingredients": [{"name": "鸡蛋（生）", "amount": "100 克"}], '
    '"steps": ["第一步"], "tips": "要注意什么"}'
)


async def dish_detail(complete: Complete, db: Session, me: Resident, plan: RecipePlan, name: str) -> dict:
    """单道菜做法：存过的直接给；没有就让大模型写，存进菜谱。"""
    dishes_in_plan = {d for day in plan.days for meal in day.values() for d in meal}
    if name not in dishes_in_plan:
        raise HTTPException(404, "这份菜谱里没有这道菜")
    if name in (plan.dishes or {}):
        return plan.dishes[name]
    rows = members(db, me)
    messages = [
        {"role": "system", "content": DISH_SYSTEM},
        {"role": "user", "content": f"菜名：{name}\n{family_text(rows)}"},
    ]
    data = parse_json((await complete(messages, [])).get("content") or "")
    steps = [str(s).strip() for s in data.get("steps") or [] if str(s).strip()][:12]
    ingredients = [
        {"name": str(i.get("name") or "").strip()[:20], "amount": str(i.get("amount") or "").strip()[:20]}
        for i in data.get("ingredients") or []
        if isinstance(i, dict) and str(i.get("name") or "").strip()
    ][:20]
    if not steps or not ingredients:
        raise ModelError("做法没写全")
    bad = hits_allergen(allergens(rows), [i["name"] for i in ingredients])
    if bad:
        raise ModelError(f"做法里有过敏的「{bad}」")
    detail = {"ingredients": ingredients, "steps": steps, "tips": str(data.get("tips") or "").strip()[:200]}
    servings = data.get("servings")
    if type(servings) is int and 1 <= servings <= rules.CUSTOM_SERVINGS_MAX:
        detail["servings"] = servings
    plan.dishes = {**(plan.dishes or {}), name: detail}
    db.commit()
    return detail


# ---- 我的菜谱 ----


def _custom_scope(me: Resident):
    house_id, group = home_of(me)
    return (CustomRecipe.created_by == me.id, CustomRecipe.house_id == house_id, CustomRecipe.house_group == group)


def custom_recipes(db: Session, me: Resident, page: int, size: int) -> tuple[list[CustomRecipe], bool]:
    rows = list(
        db.scalars(
            select(CustomRecipe)
            .where(*_custom_scope(me))
            .order_by(CustomRecipe.updated_at.desc(), CustomRecipe.id.desc())
            .offset((page - 1) * size)
            .limit(size + 1)
        )
    )
    return rows[:size], len(rows) > size


def custom_recipe_of(db: Session, me: Resident, recipe_id: int) -> CustomRecipe:
    row = db.scalar(select(CustomRecipe).where(CustomRecipe.id == recipe_id, *_custom_scope(me)))
    if row is None:
        raise HTTPException(404, "没有这份自建菜谱")
    return row


def save_custom_recipe(
    db: Session,
    me: Resident,
    *,
    name: str,
    servings: int,
    ingredients: list[dict],
    steps: list[str],
    recipe_id: int | None = None,
) -> CustomRecipe:
    fields = dict(name=name, servings=servings, ingredients=ingredients, steps=steps, updated_at=utcnow())
    if recipe_id is None:
        house_id, group = home_of(me)
        row = CustomRecipe(house_id=house_id, house_group=group, created_by=me.id, **fields)
        db.add(row)
    else:
        row = db.scalar(
            update(CustomRecipe)
            .where(CustomRecipe.id == recipe_id, *_custom_scope(me))
            .values(**fields)
            .returning(CustomRecipe)
        )
        if row is None:
            raise HTTPException(404, "没有这份自建菜谱")
    db.commit()
    return row


def delete_custom_recipe(db: Session, me: Resident, recipe_id: int) -> None:
    deleted = db.scalar(
        delete(CustomRecipe).where(CustomRecipe.id == recipe_id, *_custom_scope(me)).returning(CustomRecipe.id)
    )
    if deleted is None:
        raise HTTPException(404, "没有这份自建菜谱")
    db.commit()
