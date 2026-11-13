"""AI 店长 · 销售数据导入（B2-56）：美团收银、银豹、标准模板 3 种格式；先预览再导入，重复导入覆盖。

样表按 docs/shop-data.md 第 3 节的列名在测试里现场生成（还没有真实商户的导出文件）。
"""

import io
from datetime import date

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.merchant import MerchantUser
from app.models.shop import ShopProduct, ShopSale, ShopSalesPeriod, ShopStock
from app.security import create_merchant_token


def xlsx(rows: list[list]) -> bytes:
    wb = Workbook()
    for r in rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


MEITUAN = xlsx(
    [
        ["菜品排行"],
        ["统计时间：2026-11-01 至 2026-11-07", None, None, None],
        ["名称", "销量", "金额", "占比"],
        ["热干面", 820, "5,740.00", "52%"],
        ["牛肉面", 210, "3,150.00", "28%"],
        ["蛋酒", 300, "1,500.00", "13%"],
        ["合计", 1330, "10,390.00", "100%"],
    ]
)
POSPAL = xlsx(
    [
        ["商品销售统计"],
        ["查询条件：门店 东门店；时间 2026-11-08"],
        ["序号", "商品名称", "货号", "条码", "大类", "小类", "单价", "现有库存", "销售数量", "销售总额"],
        [1, "洪湖莲藕", "A01", "6900000000011", "蔬菜", "根茎", 9.9, 35, 42.6, 421.74],
        [2, "土鸡蛋（10 个）", "A02", "6900000000028", "蛋类", "", 15, 12, 18, 270],
        [3, "合计", "", "", "", "", "", "", 60.6, 691.74],
    ]
)
TEMPLATE = (
    "日期,商品名称,条码,分类,销量,销售金额,单价,库存\n"
    "2026-11-07,热干面,,面食,118,826,7,\n"
    "2026-11-07,豆皮,,小吃,61,488,8,\n"
    "2026-11-08,热干面,,面食,125,875,7,\n"
).encode("gbk")


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client_:
        yield client_


def owner(phone: str) -> tuple[dict[str, str], list[int]]:
    with SessionLocal() as db:
        u = db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))
        return {"Authorization": f"Bearer {create_merchant_token(u.id)}"}, [s.id for s in u.merchant.stores]


def post(c, path, auth, store_id, raw, name, **form):
    data = {"store_id": str(store_id), **{k: str(v) for k, v in form.items()}}
    return c.post(path, data=data, files={"file": (name, raw)}, headers=auth)


def test_meituan(c):
    auth, (store,) = owner("13900000101")  # 老街坊早餐铺
    r = post(c, "/api/merchant/shop/import/preview", auth, store, MEITUAN, "菜品排行.xlsx")
    assert (r.status_code, r.json()["detail"]) == (400, "美团收银的报表是一段时间的汇总，请选这份文件是哪天到哪天的")
    dates = {"start_date": "2026-11-01", "end_date": "2026-11-07"}
    p = post(c, "/api/merchant/shop/import/preview", auth, store, MEITUAN, "菜品排行.xlsx", **dates).json()
    assert (p["format_name"], p["header_line"], p["total_rows"]) == ("美团收银", 3, 3)  # 合计行跳过
    assert p["periods"] == [
        {
            "start": "2026-11-01",
            "end": "2026-11-07",
            "items": 3,
            "quantity": 1330,
            "amount_fen": 1039000,
            "revenue_fen": None,
            "orders": None,
            "replaces": False,
        }
    ]
    assert p["new_products"] == ["牛肉面"]  # 热干面、蛋酒是演示数据里已有的商品
    assert "这些列用不上，没导入：占比" in p["notes"]
    r = post(c, "/api/merchant/shop/import", auth, store, MEITUAN, "菜品排行.xlsx", digest=p["digest"], **dates)
    assert r.json() == {"periods": 1, "rows": 3}
    # 同一统计期再导一次：覆盖，不重复
    p = post(c, "/api/merchant/shop/import/preview", auth, store, MEITUAN, "菜品排行.xlsx", **dates).json()
    assert p["periods"][0]["replaces"] is True
    post(c, "/api/merchant/shop/import", auth, store, MEITUAN, "菜品排行.xlsx", digest=p["digest"], **dates)
    listed = c.get("/api/merchant/shop/periods", params={"store_id": store}, headers=auth).json()
    # 演示数据里还有按天导入的（D-216），这里只看这份一周的
    assert [
        (x["start"], x["source"], x["items"], x["amount_fen"])
        for x in listed
        if x["end"] == "2026-11-07" and x["start"] == "2026-11-01"
    ] == [("2026-11-01", "美团收银", 3, 1039000)]


def test_pospal_with_stock_and_rounding(c):
    auth, stores = owner("13900000201")  # 鲜多多生鲜，两家门店
    dates = {"start_date": "2026-11-08", "end_date": "2026-11-08"}
    p = post(c, "/api/merchant/shop/import/preview", auth, stores[0], POSPAL, "销售统计.xlsx", **dates).json()
    assert (p["format_name"], p["header_line"]) == ("银豹", 3)
    assert set(p["columns"]) >= {"商品名称", "条码", "分类", "销量", "销售金额", "单价", "库存"}
    assert p["rows"][0] | {"line": 0} == {
        "line": 0,
        "day": None,
        "name": "洪湖莲藕",
        "category": "蔬菜/根茎",
        "quantity": 43,
        "amount_fen": 42174,
        "stock": 35,
    }
    assert any("销量不是整数" in n and "第 4 行" in n for n in p["notes"])
    assert any("序号" in n for n in p["notes"])
    post(c, "/api/merchant/shop/import", auth, stores[0], POSPAL, "销售统计.xlsx", digest=p["digest"], **dates)
    with SessionLocal() as db:
        lotus = db.scalar(select(ShopProduct).where(ShopProduct.store_id == stores[0], ShopProduct.name == "洪湖莲藕"))
        stock = db.scalar(
            select(ShopStock).where(ShopStock.product_id == lotus.id, ShopStock.on_date == date(2026, 11, 8))
        )
        assert (lotus.barcode, lotus.price_fen, stock.quantity, stock.on_date.isoformat()) == (
            "6900000000011",  # 演示数据里的莲藕按名称对上，补上了条码（不是货号 A01）
            990,
            35,
            "2026-11-08",
        )
        eggs = db.scalar(
            select(ShopProduct).where(ShopProduct.store_id == stores[0], ShopProduct.barcode == "6900000000028")
        )
        assert (eggs.name, eggs.category) == ("土鸡蛋（10 个）", "蛋类")


def test_template_csv_gbk_by_day(c):
    auth, (store,) = owner("13900000301")  # 小林理发：用标准模板
    p = post(c, "/api/merchant/shop/import/preview", auth, store, TEMPLATE, "我的销售.csv").json()
    assert p["format_name"] == "标准模板"
    assert [(x["start"], x["items"], x["amount_fen"]) for x in p["periods"]] == [
        ("2026-11-07", 2, 131400),
        ("2026-11-08", 1, 87500),
    ]
    assert post(c, "/api/merchant/shop/import", auth, store, TEMPLATE, "我的销售.csv", digest=p["digest"]).json() == {
        "periods": 2,
        "rows": 3,
    }
    with SessionLocal() as db:
        mine = (ShopSalesPeriod.store_id == store, ShopSalesPeriod.source == "template")  # 演示数据是手工录的
        n = db.scalar(select(func.count(ShopSalesPeriod.id)).where(*mine))
        sales = db.scalar(select(func.count(ShopSale.id)).join(ShopSalesPeriod).where(*mine))
        assert (n, sales) == (2, 3)


def test_template_download(c):
    auth, _ = owner("13900000101")
    r = c.get("/api/merchant/shop/import-template", headers=auth)
    ws = load_workbook(io.BytesIO(r.content)).active
    assert [x.value for x in ws[1]] == ["日期", "商品名称", "条码", "分类", "销量", "销售金额", "单价", "库存"]


@pytest.mark.parametrize(
    ("raw", "name", "detail"),
    [
        (xlsx([["商品", "数量"], ["热干面", 1]]), "a.xlsx", "没认出这是哪种收银系统的报表"),
        (b"not an excel", "a.xlsx", "这个 Excel 打不开，请从收银系统重新导出一次"),
        (b"x", "a.xls", "只支持 .xlsx 和 .csv；老的 .xls 请在 Excel 里另存为 .xlsx"),
        ("日期,商品名称,销量,销售金额\n11月8日,热干面,1,7\n".encode(), "a.csv", "第 2 行的日期「11月8日」看不懂"),
        ("日期,商品名称,销量,销售金额\n2026-11-08,热干面,一碗,7\n".encode(), "a.csv", "第 2 行的销量「一碗」不是数字"),
    ],
)
def test_bad_files(c, raw, name, detail):
    auth, (store,) = owner("13900000101")
    r = post(c, "/api/merchant/shop/import/preview", auth, store, raw, name)
    assert r.status_code == 400 and r.json()["detail"].startswith(detail)


def test_digest_store_and_role(c):
    auth, (store,) = owner("13900000101")
    dates = {"start_date": "2026-11-01", "end_date": "2026-11-07"}
    r = post(c, "/api/merchant/shop/import", auth, store, MEITUAN, "a.xlsx", digest="0" * 64, **dates)
    assert (r.status_code, r.json()["detail"]) == (400, "文件和预览时的不一样，请重新预览")
    _, other = owner("13900000201")
    r = post(c, "/api/merchant/shop/import/preview", auth, other[0], MEITUAN, "a.xlsx", **dates)
    assert (r.status_code, r.json()["detail"]) == (404, "没有这家门店")
    clerk, _ = owner("13900000102")
    assert c.get("/api/merchant/shop/meta", headers=clerk).status_code == 403


# 收款流水（docs/rules/shop.md「收款流水」）：微信账单的样子——表头上面十几行说明，一笔一行，有收/支、当前状态
WECHAT = (
    "微信支付账单明细\n微信昵称：[老街坊]\n起始时间：[2026-10-01 00:00:00] 终止时间：[2026-10-02 23:59:59]\n"
    + "导出类型：[全部]\n" * 10
    + "----------------------微信支付账单明细列表--------------------\n"
    "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注\n"
    "2026-10-01 07:12:30,二维码收款,街坊A,/,收入,¥8.00,零钱,已收钱,1001,/,/\n"
    "2026-10-01 07:40:02,二维码收款,街坊B,/,收入,¥12.50,零钱,已收钱,1002,/,/\n"
    "2026-10-01 08:05:00,二维码收款,街坊C,/,收入,¥6.00,零钱,已全额退款,1003,/,/\n"
    "2026-10-01 09:00:00,商户消费,菜场,/,支出,¥50.00,零钱,支付成功,1004,/,/\n"
    "2026-10-02 07:30:00,二维码收款,街坊D,/,收入,¥20.00,零钱,已收钱,1005,/,/\n"
).encode("utf-8-sig")
ELEME = xlsx(
    [
        ["订单编号", "下单时间", "订单状态", "顾客实付", "商家实收"],
        ["E1", "2026-10-01 11:20:00", "已完成", 30, 24.5],
        ["E2", "2026-10-01 11:45:00", "已取消", 18, 0],
        ["E3", "2026-10-01 12:05:00", "已完成", 22, 17.6],
    ]
)


def test_ledgers_wechat_and_eleme(c):
    from app.models.shop import ShopHourlyOrders

    auth, (store,) = owner("13900000101")
    r = post(c, "/api/merchant/shop/import/preview", auth, store, WECHAT, "微信支付账单.csv").json()
    assert (r["format"], r["format_name"], r["kind"]) == ("pay", "收钱码账单", "ledger")
    assert r["header_line"] == 15 and r["total_rows"] == 3
    days = [(p["start"], p["revenue_fen"], p["orders"]) for p in r["periods"]]
    assert days == [("2026-10-01", 2050, 2), ("2026-10-02", 2000, 1)]
    assert any("2 行是支出、退款" in n for n in r["notes"])
    ok = post(c, "/api/merchant/shop/import", auth, store, WECHAT, "微信支付账单.csv", digest=r["digest"]).json()
    assert ok == {"periods": 2, "rows": 3}
    # 再导一次覆盖，不重复算；饿了么的同一天单独算
    r = post(c, "/api/merchant/shop/import/preview", auth, store, WECHAT, "微信支付账单.csv").json()
    assert all(p["replaces"] for p in r["periods"])
    post(c, "/api/merchant/shop/import", auth, store, WECHAT, "a.csv", digest=r["digest"])
    e = post(c, "/api/merchant/shop/import/preview", auth, store, ELEME, "饿了么订单.xlsx").json()
    assert (e["format"], e["periods"][0]["revenue_fen"], e["periods"][0]["orders"]) == ("eleme", 4210, 2)
    assert any("收钱码账单的数" in n for n in e["notes"]), "同一天已有别的来源：提示别重复导"
    post(c, "/api/merchant/shop/import", auth, store, ELEME, "饿了么订单.xlsx", digest=e["digest"])
    with SessionLocal() as db:
        rows = db.scalars(
            select(ShopSalesPeriod).where(
                ShopSalesPeriod.store_id == store, ShopSalesPeriod.start_date == date(2026, 10, 1)
            )
        ).all()
        assert sorted((p.source, p.revenue_fen, p.orders) for p in rows) == [("eleme", 4210, 2), ("pay", 2050, 2)]
        hours = db.scalars(
            select(ShopHourlyOrders).where(
                ShopHourlyOrders.store_id == store, ShopHourlyOrders.on_date == date(2026, 10, 1)
            )
        ).all()
        assert sorted((h.source, h.hour, h.orders) for h in hours) == [
            ("eleme", 11, 1),
            ("eleme", 12, 1),
            ("pay", 7, 2),
        ]
    report = c.get(f"/api/merchant/shop/report?kind=day&day=2026-10-01&store_id={store}", headers=auth).json()
    assert report["pos"]["revenue_fen"] >= 6260
    listed = c.get(f"/api/merchant/shop/periods?store_id={store}", headers=auth).json()
    assert any(p["source"] == "饿了么" and p["revenue_fen"] == 4210 for p in listed)


def test_ledger_nothing_counted(c):
    auth, (store,) = owner("13900000101")
    raw = "交易时间,收/支,金额(元),当前状态\n2026-10-03 08:00:00,支出,5,支付成功\n".encode()
    r = post(c, "/api/merchant/shop/import/preview", auth, store, raw, "a.csv")
    assert r.status_code == 400 and "没有算数的收款" in r.json()["detail"]
