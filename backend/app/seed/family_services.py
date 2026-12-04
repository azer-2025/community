"""投诉建议、健康档案和学习规划的可重复演示数据。

已有开发库补灌：``python -m app.seed.family_services``。
默认优先给联调居民 900001；没有联调数据时使用第一位已绑定居民。
"""

import random
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.complaints import Complaint, ComplaintEvent
from ..models.family_plan import FamilyPlan
from ..models.health_archive import ResidentHealthArchive
from ..models.houses import Resident
from ..models.learning_plan import LearningPlan
from ..models.notify import NotifyMessage
from ..models.report import Report
from ..models.staff import Staff
from ..models.study import ChildGuardian, ChildProfile
from ..rules import complaints as complaint_rules
from ..services import household, notify
from ..services.report import normalize
from ..timeutil import cn_date, cn_today, utcnow

REQUIRES: tuple[str, ...] = ("houses", "staff")

CHILDREN = (
    ("小满", "三年级", 60),
    ("乐乐", "五年级", 60),
    ("果果", "初一", 90),
)

COMPLAINTS = (
    (
        "complaint",
        "security",
        "地下车库照明连续闪烁",
        "负一层 B 区入口有三盏灯一直闪，晚上开车进去看不清车位线，希望尽快检修。",
        "submitted",
        9.0,
    ),
    (
        "suggestion",
        "other",
        "增设儿童雨天活动角",
        "下雨天孩子没有合适的地方活动，建议在物业活动室划出一个小区域，放两块防滑垫和绘本。",
        "submitted",
        18.0,
    ),
    (
        "complaint",
        "repair",
        "2单元电梯运行有异响",
        "电梯从 6 楼下行时会发出金属摩擦声，今天早上声音更明显了，请安排维保检查。",
        "processing",
        30.0,
    ),
    (
        "complaint",
        "neighbor",
        "周末午休时间装修噪音",
        "楼上 1202 周末中午仍在用电锤，连续两天影响午休。已和邻居沟通过，希望物业再协调一次。",
        "processing",
        42.0,
    ),
    (
        "complaint",
        "cleaning",
        "垃圾分类点清运不及时",
        "2 号垃圾分类点昨天晚上的厨余桶一直没有清运，今天上午气味比较重，地面也有散落垃圾。",
        "replied",
        55.0,
    ),
    (
        "complaint",
        "parking",
        "快递柜旁车辆占用通道",
        "北门快递柜旁边经常有机动车斜停，推婴儿车取快递时要绕到车道，容易发生剐蹭。",
        "replied",
        70.0,
    ),
    (
        "complaint",
        "cleaning",
        "公共绿化带宠物粪便清理",
        "中心花园东侧绿化带连续几天有未清理的宠物粪便，希望增加巡检并补充文明养宠提示牌。",
        "closed",
        96.0,
    ),
    (
        "suggestion",
        "service",
        "门禁卡补办可以线上预约",
        "补办门禁卡需要跑两次物业前台，建议支持线上下单和进度查询，办好后再到前台领取。",
        "closed",
        118.0,
    ),
    (
        "complaint",
        "repair",
        "楼道窗户把手松动",
        "1 单元 7 楼消防通道窗户把手松动，风一吹会来回碰墙，担心玻璃受损。",
        "submitted",
        7.0,
    ),
    (
        "complaint",
        "security",
        "夜班门岗登记等待较长",
        "晚上十点后访客登记速度较慢，排队到了路边，建议增加一名临时值班人员或使用二维码预约。",
        "processing",
        25.0,
    ),
    (
        "complaint",
        "parking",
        "地下车库斜坡积水",
        "雨天车库入口斜坡容易积水，轮胎打滑。建议检查排水沟并补做防滑处理。",
        "replied",
        64.0,
    ),
    (
        "suggestion",
        "other",
        "增加非机动车充电位",
        "东侧车棚每晚都停满电动车，建议增加带断电保护的充电位，方便居民安全充电。",
        "closed",
        146.0,
    ),
)

PLANS = (
    (
        "小满",
        "英语阅读理解提升计划",
        "提高英语阅读理解，养成每天复习单词和句型的习惯",
        21,
        30,
        "第 1 周：每天复习 8 个核心单词，完成一篇短阅读。\n"
        "第 2 周：练习圈画关键词，整理常见问句。\n"
        "第 3 周：完成两篇综合练习，周末复盘错题。",
    ),
    (
        "小满",
        "数学口算与应用题巩固",
        "提升两位数乘除口算速度和应用题读题能力",
        14,
        20,
        "周一至周五：5 分钟口算热身，再做 2 道应用题。\n"
        "周三：把容易读漏的条件抄成关键词。\n"
        "周日：重做本周错题，用自己的话讲一遍。",
    ),
    (
        "乐乐",
        "科学观察与记录计划",
        "学会连续观察、记录现象并提出自己的问题",
        28,
        30,
        "第 1 周：选择一盆植物，记录高度和叶片变化。\n"
        "第 2 周：每天补充天气和浇水情况。\n"
        "第 3 周：整理成观察表，提出两个新问题。\n"
        "第 4 周：做一次三分钟口头分享。",
    ),
    (
        "乐乐",
        "看图写话训练",
        "把图中的人物、动作和心情写完整",
        18,
        20,
        "单数日：观察一幅图，先说出时间、地点、人物和事情。\n"
        "双数日：写 5 到 8 句话，加入一个比喻。\n"
        "周末：挑最好的一篇朗读并修改标点。",
    ),
    (
        "果果",
        "初一英语单词与听力",
        "巩固课内单词，提升短对话听力准确率",
        30,
        45,
        "每天：复习 15 个单词，错词单独抄写。\n"
        "周一三五：听一组短对话并跟读。\n"
        "周日：完成一次 10 分钟小测，整理易混词。",
    ),
    (
        "果果",
        "初中数学错题复盘",
        "减少同类错误，形成先审题再计算的步骤",
        25,
        45,
        "每两天整理 3 道错题，标出错误发生在哪一步。\n"
        "每周三重新独立完成一次，不先看答案。\n"
        "周末把本周最高频的失分点写成 5 条检查清单。",
    ),
    (
        "果果",
        "期末复习时间管理",
        "用小块时间完成各科复习，减少临考前堆积",
        35,
        45,
        "每天安排两个 20 分钟复习块，中间休息 5 分钟。\n"
        "优先完成老师当天强调的内容。\n"
        "每晚用 5 分钟写下次日三个最重要任务。",
    ),
)

FAMILY_PLANS = (
    (2, "周末一起做大扫除", "周六上午分区域整理：爸爸负责阳台，妈妈负责厨房，小满整理书桌。中午一起吃饭。"),
    (9, "陪爸妈完成年度体检", "提前一晚清淡饮食，早上空腹。带好医保卡和既往检查单，结束后一起吃午饭。"),
    (14, "家庭电影夜", "晚饭后一起看一部全家都能看的电影，准备水果和自制爆米花，手机统一放客厅充电。"),
    (30, "春节探亲行程确认", "确认往返日期、车票和给长辈准备的礼物，提前一周把需要请假的时间定下来。"),
    (-12, "更换厨房净水滤芯", "滤芯已经换好，记录下次更换时间，并在生活记账里补一笔支出。"),
)

REPORTS = (
    {
        "title": "年度体检综合报告",
        "hospital": "汉阳澍社区卫生服务中心",
        "report_date": date(2026, 11, 16),
        "summary": "血常规和肝功能基本正常；血脂有轻度偏高，结合高血压史，建议调整饮食并在三个月后复查。",
        "urgent": False,
        "items": [
            {
                "name": "总胆固醇",
                "value": "6.12",
                "unit": "mmol/L",
                "range": "0-5.2",
                "plain": "血液里的胆固醇总量，偏高时要注意少吃油炸食品。",
                "recheck": True,
            },
            {
                "name": "低密度脂蛋白胆固醇",
                "value": "3.62",
                "unit": "mmol/L",
                "range": "0-3.4",
                "plain": "俗称坏胆固醇，有高血压的人需要控制得更低。",
                "recheck": True,
            },
            {
                "name": "谷丙转氨酶",
                "value": "28",
                "unit": "U/L",
                "range": "9-50",
                "plain": "反映肝细胞状态，本次在正常范围。",
                "recheck": False,
            },
        ],
        "rechecks": [
            {
                "item": "低密度脂蛋白胆固醇",
                "why": "轻度偏高，又有高血压，建议咨询家庭医生是否需要调整饮食或用药。",
                "department": "心血管内科",
            }
        ],
    },
    {
        "title": "血常规复查",
        "hospital": "武汉市汉阳区人民医院",
        "report_date": date(2026, 11, 3),
        "summary": "红细胞和血小板正常，白细胞略高，常见于近期感染或炎症。没有发热不适可在一到两周后复查。",
        "urgent": False,
        "items": [
            {
                "name": "白细胞计数",
                "value": "10.8",
                "unit": "10^9/L",
                "range": "3.5-9.5",
                "plain": "白细胞是抵抗感染的细胞，偏高常见于近期感冒或炎症。",
                "recheck": True,
            },
            {
                "name": "血红蛋白",
                "value": "142",
                "unit": "g/L",
                "range": "130-175",
                "plain": "看有没有贫血的重要指标，本次正常。",
                "recheck": False,
            },
            {
                "name": "血小板计数",
                "value": "236",
                "unit": "10^9/L",
                "range": "125-350",
                "plain": "负责止血，本次正常。",
                "recheck": False,
            },
        ],
        "rechecks": [
            {
                "item": "白细胞计数",
                "why": "略高，如果没有发热不适，建议一到两周后复查。",
                "department": "全科",
            }
        ],
    },
)


def _resident(db: Session) -> Resident:
    row = db.get(Resident, 900001)
    if row is None:
        row = db.scalar(select(Resident).where(Resident.activated).order_by(Resident.id))
    if row is None:
        row = db.scalar(select(Resident).order_by(Resident.id))
    if row is None:
        raise RuntimeError("没有居民，无法生成家庭服务演示数据")
    return row


def _children(db: Session, resident: Resident) -> dict[str, ChildProfile]:
    found = {
        row.nickname: row for row in db.scalars(select(ChildProfile).where(ChildProfile.house_id == resident.house_id))
    }
    for nickname, grade, minutes in CHILDREN:
        if nickname in found:
            continue
        row = ChildProfile(
            house_id=resident.house_id,
            nickname=nickname,
            grade=grade,
            daily_minutes=minutes,
            consent_at=utcnow(),
            guardians=[ChildGuardian(resident_id=resident.id)],
        )
        db.add(row)
        db.flush()
        found[nickname] = row
    return found


def _health(db: Session, resident: Resident) -> None:
    if db.scalar(select(ResidentHealthArchive).where(ResidentHealthArchive.resident_id == resident.id)):
        return
    now = utcnow()
    db.add(
        ResidentHealthArchive(
            resident_id=resident.id,
            birth_date=date(1968, 7, 16),
            sex="female",
            height_cm=162,
            weight_kg=58,
            blood_type="A",
            allergies="青霉素；春季花粉过敏",
            conditions="高血压，服药控制稳定",
            medications="苯磺酸氨氯地平 5mg，每晚一次",
            emergency_contact="李联调（家属）19900090002",
            note="每周三、周六早晚记录血压；复诊时携带近两周记录。",
            created_at=now - timedelta(days=80),
            updated_at=now - timedelta(hours=5),
        )
    )


def _complaints(db: Session, resident: Resident) -> None:
    property_staff = list(
        db.scalars(
            select(Staff)
            .where(Staff.role.in_(("manager", "supervisor", "cs", "duty")), Staff.active)
            .order_by(Staff.id)
        )
    )
    if not property_staff:
        return
    others = list(
        db.scalars(
            select(Resident)
            .where(Resident.house_id == resident.house_id, Resident.id != resident.id)
            .order_by(Resident.id)
        )
    )
    now = utcnow()
    for index, (kind, category, title, content, status, hours_ago) in enumerate(COMPLAINTS, 1):
        owner = resident if index <= 8 or not others else others[(index - 1) % len(others)]
        request_key = f"seed-family-complaint-{index:02d}"
        if db.scalar(
            select(Complaint).where(
                Complaint.resident_id == owner.id,
                Complaint.request_key == request_key,
            )
        ):
            continue
        created = now - timedelta(hours=hours_ago)
        handler = property_staff[index % len(property_staff)]
        processing_at = created + timedelta(hours=2)
        replied_at = created + timedelta(hours=7)
        closed_at = created + timedelta(hours=22)
        reply = {
            "submitted": "",
            "processing": "物业已接单并安排人员现场查看，有进展会继续更新。",
            "replied": "现场问题已处理完成，物业已记录并会纳入后续巡检。",
            "closed": "处理结果已回访确认，居民对本次处理表示认可。",
        }[status]
        row = Complaint(
            house_id=owner.house_id,
            resident_id=owner.id,
            kind=kind,
            category=category,
            title=title,
            content=content,
            status=status,
            reply=reply,
            reply_by=handler.id if status != "submitted" else None,
            request_key=request_key,
            created_at=created,
            updated_at=created,
            replied_at=replied_at if status in ("replied", "closed") else None,
        )
        row.events.append(
            ComplaintEvent(
                actor=owner.name,
                status="submitted",
                note="居民已提交",
                created_at=created,
            )
        )
        if status in ("processing", "replied", "closed"):
            row.events.append(
                ComplaintEvent(
                    actor=handler.name,
                    status="processing",
                    note="物业已接单并安排现场查看。",
                    created_at=processing_at,
                )
            )
        if status in ("replied", "closed"):
            row.events.append(
                ComplaintEvent(
                    actor=handler.name,
                    status="replied",
                    note="现场问题已处理完成，物业已纳入后续巡检。",
                    created_at=replied_at,
                )
            )
        if status == "closed":
            row.events.append(
                ComplaintEvent(
                    actor=handler.name,
                    status="closed",
                    note="处理结果已回访确认。",
                    created_at=closed_at,
                )
            )
            row.updated_at = closed_at
        elif status == "replied":
            row.updated_at = replied_at
        elif status == "processing":
            row.updated_at = processing_at
        db.add(row)
        db.flush()
        row.no = f"TS{cn_date(created):%Y%m%d}{row.id:06d}"
        if owner.id != resident.id or status not in ("replied", "closed"):
            continue
        title_text = "投诉已有回复" if kind == "complaint" else "建议已有回复"
        link = f"/s/complaints/{row.id}"
        if db.scalar(
            select(NotifyMessage).where(
                NotifyMessage.target_id == owner.id,
                NotifyMessage.biz == "complaint",
                NotifyMessage.link == link,
            )
        ):
            continue
        messages = notify.send(
            db,
            biz="complaint",
            title=title_text,
            body=f"{row.no} · {complaint_rules.STATUSES[status]}：{reply[:80]}",
            link=link,
            channels=("app",),
            resident=owner,
        )
        for message in messages:
            message.created_at = row.updated_at


def _plans(db: Session, resident: Resident, children: dict[str, ChildProfile]) -> None:
    today = cn_today()
    now = utcnow()
    for index, (nickname, title, goal, days, minutes, content) in enumerate(PLANS, 1):
        child = children[nickname]
        if db.scalar(
            select(LearningPlan).where(
                LearningPlan.child_id == child.id,
                LearningPlan.title == title,
            )
        ):
            continue
        created = now - timedelta(days=index + 1, hours=index)
        db.add(
            LearningPlan(
                child_id=child.id,
                created_by=resident.id,
                title=title,
                goal=goal,
                deadline=today + timedelta(days=days),
                daily_minutes=minutes,
                content=content,
                created_at=created,
                updated_at=created + timedelta(hours=2),
            )
        )


def _family_plans(db: Session, resident: Resident) -> None:
    today = cn_today()
    now = utcnow()
    group = household.group_of(resident)
    for index, (offset, title, content) in enumerate(FAMILY_PLANS, 1):
        request_key = f"seed-family-plan-{index:02d}"
        if db.scalar(
            select(FamilyPlan).where(
                FamilyPlan.house_id == resident.house_id,
                FamilyPlan.house_group == group,
                FamilyPlan.request_key == request_key,
            )
        ):
            continue
        created = now - timedelta(days=index, hours=index)
        db.add(
            FamilyPlan(
                house_id=resident.house_id,
                house_group=group,
                plan_on=today + timedelta(days=offset),
                title=title,
                content=content,
                request_key=request_key,
                created_by=resident.id,
                updated_by=resident.id,
                created_at=created,
                updated_at=created + timedelta(hours=2),
            )
        )


def _reports(db: Session, resident: Resident) -> None:
    now = utcnow()
    for index, data in enumerate(REPORTS, 1):
        if db.scalar(
            select(Report).where(
                Report.resident_id == resident.id,
                Report.title == data["title"],
            )
        ):
            continue
        out = normalize(data)
        out.pop("readable")
        out["report_date"] = data["report_date"]
        db.add(
            Report(
                resident_id=resident.id,
                uploaded_by=resident.id,
                pages=1,
                created_at=now - timedelta(days=index * 12),
                **out,
            )
        )


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    del rng, now
    resident = _resident(db)
    _health(db, resident)
    children = _children(db, resident)
    _complaints(db, resident)
    _plans(db, resident, children)
    _family_plans(db, resident)
    _reports(db, resident)


if __name__ == "__main__":
    from ..config import DEV_MODE
    from ..db import SessionLocal

    if not DEV_MODE:
        raise SystemExit("仅可在开发环境生成演示数据")
    with SessionLocal() as session:
        seed(session, random.Random(0), utcnow())
        session.commit()
        resident = _resident(session)
        complaint_count = len(
            list(
                session.scalars(
                    select(Complaint).where(
                        Complaint.resident_id.in_(select(Resident.id).where(Resident.house_id == resident.house_id))
                    )
                )
            )
        )
        family_plan_count = len(
            list(session.scalars(select(FamilyPlan).where(FamilyPlan.house_id == resident.house_id)))
        )
        report_count = len(list(session.scalars(select(Report).where(Report.resident_id == resident.id))))
        print(
            f"家庭服务演示数据已就位：居民 {resident.name}，"
            f"投诉建议 {complaint_count} 条，"
            f"家庭计划 {family_plan_count} 条，"
            f"儿童 {len(CHILDREN)} 人，学习规划 {len(PLANS)} 份，"
            f"健康档案 1 份，报告解读 {report_count} 份"
        )
