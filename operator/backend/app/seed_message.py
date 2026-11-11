"""P3 演示数据：消息触达。都是【演示】数据。

运营的触达任务按时间回放：新建 → 提交审核 → 审核 → 到点发送；每个动作之前先把发送推进到那一刻（message.tick），
所以频控是按每个人真实的发送先后算的，系统自动发的消息（营销券推送、NPS、会员到期提醒、活动评价）从演示起点开始收录。
只读居民、券、问卷这些已有数据，不改它们，不影响已有的订单 / 居民 / 分润回放。
"""

import random
from collections.abc import Callable
from datetime import date, datetime, timedelta

from sqlalchemy.orm import Session

from . import message
from .models import MsgTask
from .services import set_setting
from .timeutil import cn_date, cn_day_start

ADMIN = "陈静"
OPS = ["李运营", "王晓", "赵敏"]


def _md(d: date) -> str:
    return f"{d.month} 月 {d.day} 日"


def plan(today: date) -> list[tuple]:
    """(相对今天第几天, 几点, 标题, 类型, 渠道, 受众, 其它条件, 内容, 停在哪, 创建人)"""
    d = lambda k: today + timedelta(days=k)  # noqa: E731
    wt5 = {"community_id": 3, "building": 5}
    renew = "您的付费会员快到期了，现在续费金卡全年服务 9 折，App 里一键续费。"
    return [
        (-38, "10:00", "国庆假期社区服务安排", "notice", "app", "bound", {},
         "国庆期间物业客服 9:00-17:00 值班，维修、家政照常预约，紧急报修请打物业 24 小时电话。", "done", "李运营"),
        (-31, "10:00", "防诈骗提醒", "notice", "wechat", "all", {},
         "近期有冒充物业收费的诈骗电话，物业不会电话要求转账，遇到可疑来电请挂断后打物业客服核实。", "done", "王晓"),
        (-26, "09:30", "高龄津贴申领提醒", "notice", "agent", "elder", {},
         "您好，本月高龄津贴已可申领，需要我帮您预约社区办理吗？", "done", "赵敏"),
        (-20, "10:00", "冬季燃气安全提醒", "notice", "sms", "bound", {},
         "入冬用气增多，请检查燃气软管，发现异味先关阀开窗，再到室外打电话报修。", "done", "李运营"),
        (-18, "19:30", "召回：好久不见", "marketing", "app", "dormant", {},
         "社区新上线管道疏通、跑腿代办，家门口的事一键下单，点开看看。", "done", "李运营"),
        (-16, "10:00", "家政保洁老客户回馈", "marketing", "sms", "category_90d", {"audience_category": "家政保洁"},
         "老客户专享：本周预约家政保洁送 30 分钟厨房深度清洁，App 里直接下单。", "done", "王晓"),
        (-12, "12:00", "周末邻里节报名", "notice", "wechat", "bound", {"community_id": 1},
         "本周六澍园小区邻里节，现场有义剪、量血压、旧物交换，欢迎带家人来。", "done", "赵敏"),
        (-10, "09:00", f"{d(-10).month} 月物业账单", "notice", "app", "bound", {},
         f"{d(-10).month} 月物业费账单已生成，可在 App 里查看明细并缴纳。", "done", "李运营"),
        (-9, "16:00", "托育服务满意度问卷", "notice", "sms", "category_90d", {"audience_category": "托育托管"},
         "请为最近的托育托管服务打个分，1 分钟完成，您的意见我们都会看。", "done", "王晓"),
        (-8, "20:00", "会员续费提醒", "marketing", "app", "member_expiring", {}, renew, "done", "李运营"),
        (-6, "08:00", "江景苑停水通知", "urgent", "screen", "all", {"community_id": 2},
         f"{_md(d(-6))} 9:00-15:00 江景苑全区停水检修，请提前储水。", "done", "赵敏"),
        (-5, "20:00", "会员续费提醒（补发）", "marketing", "sms", "members", {}, renew, "done", "李运营"),
        (-4, "09:00", "梧桐里 5 栋电梯年检", "notice", "sms", "building", wt5,
         f"5 栋电梯 {_md(d(-3))}上午年检，暂停使用半天，给您添麻烦了。", "done", "赵敏"),
        (-4, "10:30", "梧桐里 5 栋燃气入户检查", "notice", "app", "building", wt5,
         "本周燃气公司入户安检，请家里留人，检查员会出示工作证。", "done", "王晓"),
        (-4, "15:00", "梧桐里 5 栋楼道清理", "notice", "sms", "building", wt5,
         "周末统一清理楼道杂物，请把楼道里的纸箱、旧家具搬回家。", "done", "李运营"),
        (-4, "17:00", "梧桐里 5 栋快递柜搬迁", "notice", "app", "building", wt5,
         "5 栋门口的快递柜搬到 2 号门岗旁，取件码不变。", "done", "赵敏"),
        (-3, "07:30", "寒潮降温提醒", "urgent", "agent", "elder", {},
         "明天降温 8 度，记得添衣，常用药备足，出门注意防滑。", "done", "王晓"),
        (-2, "21:50", "双十一家电清洗 8 折", "marketing", "sms", "all", {},
         f"双十一家电清洗 8 折，空调、油烟机、洗衣机都能约，{_md(d(4))}前有效。", "done", "李运营"),
        (-1, "09:00", "银发义诊预约", "notice", "agent", "elder", {},
         "下周二社区卫生服务中心上门义诊，需要帮您预约吗？", "sending", "赵敏"),
        (-1, "11:30", "社区食堂开业试吃", "marketing", "agent", "bound", {"community_id": 1},
         "澍园社区食堂开业，本周午餐试吃 5 折，需要帮您留位吗？", "sending", "王晓"),
        (1, "18:00", f"{_md(d(2))}停水通知", "urgent", "screen", "all", {"community_id": 1},
         f"{_md(d(2))} 9:00-15:00 澍园小区全区停水检修，请提前储水。", "scheduled", "赵敏"),
        (2, "08:00", "垃圾分类积分兑换", "notice", "screen", "all", {"community_id": 4},
         "垃圾分类积分可兑换米面油，本月 20 日截止。", "scheduled", "李运营"),
        (4, "09:00", "江景苑 3 栋电梯年检", "notice", "sms", "building", {"community_id": 2, "building": 3},
         f"3 栋电梯 {_md(d(5))}年检，暂停使用半天。", "scheduled", "王晓"),
        (3, "10:00", "家政保洁 8 折券", "marketing", "app", "category_90d", {"audience_category": "家政保洁"},
         "老客户专享：家政保洁次卡 8 折，全网最低价，券已发到账户。", "review", "李运营"),
        (2, "12:00", "周末亲子市集报名", "notice", "wechat", "bound", {"community_id": 4},
         "本周日锦绣花园亲子垃圾分类市集，带孩子来用旧物换绿植。", "review", "王晓"),
        (5, "10:00", "双十二囤货节预告", "marketing", "sms", "all", {},
         "双十二社区囤货节，生鲜、日用品满 99 减 20，提前收藏。", "rejected", "李运营"),
        (6, "10:00", "冬季用电安全讲座报名", "notice", "agent", "bound", {"community_id": 5},
         "老街社区冬季用电安全讲座下周开讲，需要帮您报名吗？", "draft", "赵敏"),
        (3, "19:00", "银发助餐上新", "notice", "app", "elder", {},
         "社区老年助餐点上新冬季菜单，75 岁以上每餐补贴 3 元。", "withdrawn", "王晓"),
    ]  # fmt: skip


REJECT = "全体居民发营销短信面太大、费用高，改成 App 推送给近 90 天下过生鲜单的居民"
WITHDRAW = "菜单还没最后定，先撤回，定了再发"


def seed_message(db: Session, start: datetime, now: datetime) -> None:
    rnd = random.Random(31)
    set_setting(db, message.CURSOR, start.isoformat())
    today = cn_date(now)
    acts: list[tuple[datetime, Callable[[], None]]] = []
    for day, clock, title, kind, channel, aud, extra, content, stop, creator in plan(today):
        on = max(today + timedelta(days=day), cn_date(start))
        hh, mm = map(int, clock.split(":"))
        send_at = cn_day_start(on) + timedelta(hours=hh, minutes=mm)
        f = {"title": title, "kind": kind, "channel": channel, "audience": aud, "audience_category": "",
             "community_id": None, "building": None, "content": content, "send_at": send_at, **extra}  # fmt: skip
        lead = timedelta(hours=3) if kind == "urgent" else timedelta(hours=26)
        t0 = min(send_at - lead, now - timedelta(hours=5)) - timedelta(minutes=rnd.randint(0, 50))
        approver = ADMIN if kind == "marketing" else rnd.choice([x for x in OPS if x != creator])
        role = "admin" if approver == ADMIN else "operator"
        acts += _life(db, f, stop, creator, approver, role, t0)
    acts.sort(key=lambda a: a[0])
    for at, fn in acts:
        message.tick(db, at)
        fn()
    message.tick(db, now)
    db.flush()


def _life(db: Session, f: dict, stop: str, creator: str, approver: str, role: str, t0: datetime) -> list:
    box: dict[str, MsgTask] = {}

    def create() -> None:
        box["t"] = message.create(db, f, creator, t0)

    out = [(t0, create)]
    if stop == "draft":
        return out
    out.append((t0 + timedelta(minutes=15), lambda: message.submit(db, box["t"], creator, t0 + timedelta(minutes=15))))
    if stop == "review":
        return out
    t1 = t0 + timedelta(hours=2)
    ok = stop != "rejected"
    note = "" if ok else REJECT
    out.append((t1, lambda: message.decide(db, box["t"], ok, note, approver, role, t1)))
    if stop == "withdrawn":
        t2 = t1 + timedelta(hours=1)
        out.append((t2, lambda: message.withdraw(db, box["t"], WITHDRAW, creator, t2)))
    return out
