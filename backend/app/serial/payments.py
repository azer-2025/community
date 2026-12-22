"""支付单 → JSON（居民端看付好没有）。"""

from ..models.payments import PayOrder
from ..rules.payments import CHANNELS, STATUS
from ..timeutil import iso


def order_out(order: PayOrder) -> dict:
    return {
        "no": order.no,
        "biz": order.biz,
        "biz_id": order.biz_id,
        "subject": order.subject,
        "amount_fen": order.amount_fen,
        "refunded_fen": order.refunded_fen,
        "channel": order.channel,
        "channel_name": CHANNELS.get(order.channel, order.channel),
        "status": order.status,
        "status_name": STATUS.get(order.status, order.status),
        "created_at": iso(order.created_at),
        "expires_at": iso(order.expires_at),
        "paid_at": iso(order.paid_at),
    }
