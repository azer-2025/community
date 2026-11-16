"""法律咨询演示数据（D-134）：演示登录的居民问过一次押金纠纷、起草过一张借条、约了下一个坐班日的社区律师。"""

import random
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..models.legal import LegalBooking, LegalCase, LegalDoc, LegalTurn
from ..services import legal as service
from ..timeutil import cn_date
from .companion import demo_resident

REQUIRES = ("houses",)

QUESTION = "租的房子合同到期搬走了，房东说墙面有污渍，扣了 2000 押金不退，怎么办？"
OPINION = (
    "房东只能扣除您造成损坏的合理修复费用，正常使用产生的磨损（墙面轻微发黄、钉孔）不能扣。"
    "2000 元明显偏高的话，您可以要求房东拿出维修报价或发票，按实际费用扣，多出的退还。"
)
LAWS = ["《中华人民共和国民法典》第七百一十一条", "《中华人民共和国民法典》第七百三十三条"]
STEPS = [
    "找出入住时的房屋交接照片、合同和押金收据",
    "和房东书面（微信文字即可）协商，要求说明扣款依据",
    "协商不成可以向社区人民调解委员会申请调解，或到法院起诉（小额诉讼费用低）",
]
IOU = """借条

今借到 张建国 人民币 伍万元整（¥50,000.00），用于家庭装修。
借款人承诺于 2027 年 6 月 30 日前一次性归还全部借款。
利息约定：双方约定不计利息。

借款人（签名）：＿＿＿＿
身份证号：＿＿＿＿
日期：＿＿年＿＿月＿＿日"""


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = demo_resident(db)
    if demo is None:
        return
    at = now - timedelta(days=3)
    case = LegalCase(resident_id=demo.id, scene="rent", title=QUESTION[:60], created_at=at, updated_at=at)
    case.turns.append(LegalTurn(role="user", text=QUESTION, created_at=at))
    case.turns.append(LegalTurn(role="ai", text=OPINION, laws=LAWS, steps=STEPS, created_at=at))
    db.add(case)
    db.flush()
    fields = {
        "lender": "张建国",
        "borrower": demo.name,
        "amount": "50000",
        "repay_date": "2027 年 6 月 30 日",
        "interest": "不计利息",
    }
    db.add(
        LegalDoc(
            resident_id=demo.id, template="iou", fields=fields, text=f"{IOU}\n\n{service.AI_DOC_NOTE}", created_at=at
        )
    )
    day = service.open_days(cn_date(now))[1]
    db.add(
        LegalBooking(
            resident_id=demo.id,
            scene="rent",
            day=day,
            slot="15:00-16:00",
            phone=demo.phone,
            summary="押金被扣 2000 元，想问问能不能要回来",
            case_id=case.id,
        )
    )
