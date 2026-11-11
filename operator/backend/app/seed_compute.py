"""P3 算力演示数据：算力节点、闲时出租单。都是【演示】数据。

和 seed_biz 一样按时间回放：节点 9 月就位；上个月 1 日起需求方陆续挂单，用 compute 里同一套流转函数
（自动撮合、锁定、按晚执行（含模拟的社区负载突增和让路）、验收、月底出账）走到现在。不是手写结果。
"""

import random
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import compute, money, rules
from .fulfil import period_range
from .models import Community, ComputeNode, ComputeRental, Settlement
from .services import set_setting
from .timeutil import cn_at, cn_date, cn_day_start

# 机房 GPU 服务器（平台自有）：编号、分区、显卡、卡数、是否挂出租
SERVERS = [
    ("GPU-A01", "A", "L20 48G", 8, True),
    ("GPU-A02", "A", "L20 48G", 8, True),
    ("GPU-B01", "B", "A10 24G", 8, True),
    ("GPU-B02", "B", "A10 24G", 8, True),
    ("GPU-B03", "B", "A10 24G", 8, False),
]
# 边缘盒子（资产方江城算力的设备，设备台账里 SN EB-0001～EB-0005，依次在小区 1～5 的机房）：是否挂出租
EDGES = [True, True, True, False, False]
OPS = ["李运营", "王晓", "赵敏"]
# 这几单执行的某一晚，所在小区碰上社区负载突增（运营登记的突发事件）：第几晚、窗口开始后几小时、持续几小时、多占几卡、事由
SURGES = {
    "学生课程实验（大模型 LoRA）": (3, 1, 2, 2.4, "地下车库进水，夜里居民集中问挪车"),
    "方言语音识别模型微调": (2, 0, 3, 2.6, "小区停水通知发出后，夜里居民集中问来水时间"),
}

# 需求：挂单时间（北京时间 月, 日, 时）、需求方、类型、任务、任务类型、显卡、卡数、每晚小时、晚数、出价、几天后开始、走到哪
# 走到哪：done 验收通过（自动验收的标 auto）/ reject 验收不通过补跑 / accept 待验收 / lock / match / list / cancel
DEMANDS = [
    ((10, 3, 15), "华中地区高校超算联盟", "高校", "气象降尺度模型训练", "训练", "L20 48G", 6, 8, 7, 3.4, 3, "done"),
    (
        (10, 8, 10),
        "武汉知行智能科技有限公司",
        "企业",
        "向量库重建（800 万段）",
        "推理",
        "A10 24G",
        6,
        6,
        3,
        2.0,
        2,
        "done",
    ),
    ((10, 12, 16), "湖北楚韵数字文化有限公司", "企业", "展陈动画渲染", "渲染", "RTX 4090 24G", 3, 5, 2, 1.7, 2, "done"),
    (
        (10, 16, 9),
        "江汉大学人工智能学院",
        "高校",
        "学生课程实验（大模型 LoRA）",
        "训练",
        "RTX 4090 24G",
        3,
        6,
        5,
        1.6,
        3,
        "done",
    ),
    (
        (10, 20, 14),
        "楚天数智信息技术有限公司",
        "企业",
        "安防视频结构化批处理",
        "推理",
        "A10 24G",
        6,
        6,
        3,
        2.0,
        2,
        "reject",
    ),
    (
        (10, 22, 20),
        "周明",
        "个人开发者",
        "小说配音 TTS 批量合成",
        "推理",
        "RTX 4090 24G",
        2,
        3,
        1,
        1.6,
        2,
        "cancel",
    ),
    (
        (10, 20, 11),
        "江夏云帆软件工作室",
        "企业",
        "小程序商品图批量生成",
        "推理",
        "RTX 4090 24G",
        2,
        6,
        3,
        1.5,
        2,
        "auto",
    ),
    (
        (10, 27, 15),
        "武汉市第五医院影像科",
        "医疗机构",
        "肺结节检测模型评测",
        "评测",
        "L20 48G",
        4,
        4,
        1,
        3.8,
        2,
        "done",
    ),
    (
        (11, 1, 10),
        "华中地区高校超算联盟",
        "高校",
        "气象降尺度模型训练（第二轮）",
        "训练",
        "L20 48G",
        6,
        8,
        5,
        3.4,
        2,
        "done",
    ),
    (
        (11, 3, 16),
        "江汉大学人工智能学院",
        "高校",
        "方言语音识别模型微调",
        "训练",
        "RTX 4090 24G",
        3,
        7,
        4,
        1.6,
        3,
        "accept",
    ),
    ((11, 6, 9), "楚天数智信息技术有限公司", "企业", "安防视频结构化批处理", "推理", "A10 24G", 6, 6, 4, 2.0, 2, "run"),
]
# 最近的：多少小时前挂单、需求方、类型、任务、任务类型、显卡、卡数、每晚小时、晚数、出价、几天后开始、走到哪
RECENT = [
    (40, "湖北楚韵数字文化有限公司", "企业", "非遗纹样 3D 渲染", "渲染", "RTX 4090 24G", 3, 5, 2, 1.8, 3, "lock"),
    (6, "武汉知行智能科技有限公司", "企业", "社区问答模型蒸馏", "训练", "A10 24G", 6, 7, 5, 2.2, 3, "match"),
    (3, "江汉大学人工智能学院", "高校", "古籍 OCR 模型训练", "训练", "L20 48G", 6, 6, 3, 2.8, 2, "list"),
    (0.05, "林晓雨", "个人开发者", "图像分类小模型训练", "训练", "RTX 4090 24G", 2, 4, 2, 1.6, 2, "list"),
]


def seed_nodes(db: Session) -> None:
    comms = list(db.scalars(select(Community).order_by(Community.id)))
    at = cn_at(2026, 9, 1, 10)
    for code, zone, gpu, cards, on in SERVERS:
        db.add(
            ComputeNode(
                code=code,
                name=f"四新机房 {code[4:]}",
                kind="gpu",
                zone=zone,
                place=f"四新机房 {zone} 区",
                gpu=gpu,
                cards=cards,
                rentable=on,
                created_at=at,
            )
        )
    for i, on in enumerate(EDGES):
        c = comms[i]
        db.add(
            ComputeNode(
                code=f"EB-{i + 1:04d}",
                name=f"{c.name}边缘盒子",
                kind="edge",
                place=f"{c.name}机房",
                community_id=c.id,
                device_sn=f"EB-{i + 1:04d}",
                gpu="RTX 4090 24G",
                cards=4,
                rentable=on,
                created_at=at,
            )
        )
    db.flush()


def seed_compute(db: Session, now: datetime) -> None:
    """节点 + 上个月 1 日起的出租单按时间回放到现在；上个月的应收结算单走到对账"""
    rnd = random.Random(412)
    seed_nodes(db)
    y, m = (now + timedelta(hours=8)).year, (now + timedelta(hours=8)).month
    last_start, _ = period_range(f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}")
    set_setting(db, "compute_surge_until", (cn_date(last_start) - timedelta(days=1)).isoformat())
    plan: list[tuple[datetime, Callable[[], None]]] = []
    for (mo, d, h), *spec in DEMANDS:
        t = cn_at(y if mo <= m else y - 1, mo, d, h)
        plan += _story(db, rnd, t, spec, now)
    for ago, *spec in RECENT:
        plan += _story(db, rnd, now - timedelta(hours=ago), spec, now)
    plan.sort(key=lambda x: x[0])
    for t, fn in plan:
        if t > now:
            continue
        compute.sim_tick(db, t)
        compute.tick(db, t)
        fn()
        db.flush()
    compute.sim_tick(db, now)
    compute.tick(db, now)
    db.flush()
    # 上个月的应收结算单：大多已推给需求方，两家确认了金额、一家已到账
    period = f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"
    ids = select(ComputeRental.settlement_id).where(ComputeRental.settlement_id.is_not(None))
    ss = list(
        db.scalars(
            select(Settlement).where(Settlement.id.in_(ids), Settlement.period == period).order_by(Settlement.id)
        )
    )
    for i, s in enumerate(ss):
        at = s.created_at + timedelta(hours=10 + i)
        if i % 3 == 2:
            continue
        money.customer_confirm(db, s, s.system_amount, at)
        if i == 0:
            money.channel_arrive(db, s, s.system_amount, at + timedelta(hours=20))
            money.start_recon(db, s, "王会计", at + timedelta(hours=22))
            money.reconcile(db, s, "王会计", at + timedelta(hours=22, minutes=20))
    db.flush()


def _story(db: Session, rnd: random.Random, t0: datetime, spec: list, now: datetime) -> list:
    """一张出租单从挂单到 stop 的动作，按时间排进回放"""
    tenant, tkind, task, kind, gpu, cards, hours, nights, price, ahead, stop = spec
    box: dict[str, ComputeRental] = {}
    op = rnd.choice(OPS)

    def create() -> None:
        box["r"] = compute.create(
            db,
            tenant=tenant,
            tenant_kind=tkind,
            task=task,
            kind=kind,
            gpu=gpu,
            cards=cards,
            hours=hours,
            nights=nights,
            price=price,
            start_date=cn_date(t0) + timedelta(days=ahead),
            actor=f"{tenant}（门户）" if rnd.random() < 0.6 else op,
            at=t0,
        )

    def lock() -> None:
        r = box["r"]
        if r.status == "match":
            compute.lock(db, r, op, t_lock)

    def cancel() -> None:
        compute.cancel(db, box["r"], "需求方说换了云厂商的按需实例，不用了", op, t0 + timedelta(hours=9))

    steps = [(t0, create)]
    if task in SURGES:
        k, after, long, more, note = SURGES[task]
        night = cn_date(t0) + timedelta(days=ahead + k - 1)
        t_s = compute.night_hours(night, rules.COMPUTE_NIGHT_FROM, 1)[0] - timedelta(minutes=30)

        def surge() -> None:
            r = box["r"]
            start = compute.night_hours(night, r.window_start + after, 1)[0]
            compute.add_surge(db, r.node, start, long, more, note, op, t_s)

        steps.append((t_s, surge))
    if stop == "cancel":
        return [*steps, (t0 + timedelta(hours=9), cancel)]
    if stop in ("list", "match"):
        return steps
    t_lock = t0 + timedelta(hours=rnd.randint(2, 6))
    steps.append((t_lock, lock))
    if stop in ("lock", "run", "auto"):
        return steps
    last_end = cn_day_start(cn_date(t0) + timedelta(days=ahead + nights - 1)) + timedelta(hours=8)
    t_acc = last_end + timedelta(hours=rnd.randint(26, 40))  # 跑完第二天出进度后需求方看结果

    def acc(at: datetime) -> None:
        r = box["r"]
        if r.status != "accept":
            return
        if stop == "reject" and not r.rework_nights:
            compute.accept(db, r, False, "最后一晚的批次有 3% 的视频没出结果，要求补跑", f"{tenant}（模拟）", at)
            return
        compute.accept(db, r, True, "", f"{tenant}（模拟）", at)

    steps.append((t_acc, lambda: acc(t_acc)))
    if stop == "reject":
        steps.append((t_acc + timedelta(days=3), lambda: acc(t_acc + timedelta(days=3))))
    if stop == "accept":
        steps.pop()
    return steps
