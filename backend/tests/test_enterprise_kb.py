"""企业知识库 · 文档（A2-42～A2-44）：解析 10 份样例、解析失败的几种情况、上传检查、可见范围、部门删除保护；
连存储的整条流程（4 种格式直传 → 登记 → 解析 → 详情 → 删除）要 STORAGE_TEST_ENDPOINT（同 tests/test_storage.py）。

样例在 tests/data/kb/，说明见同目录 README.md。
"""

import io
import os
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import docparse
from app.db import SessionLocal
from app.main import app
from app.models.enterprise import Department, Enterprise, Member
from app.models.enterprise_kb import FAILED, PARSING, READY, KbDocument, KbScope
from app.models.storage import UPLOAD_DONE, StoredFile
from app.rules.enterprise import ADMIN, MEMBER
from app.security import create_enterprise_token
from app.services import enterprise_kb as kb
from app.storage import client as storage
from app.storage.kinds import DOCX, XLSX

SAMPLES = Path(__file__).parent / "data" / "kb"

needs_storage = pytest.mark.skipif(
    not os.getenv("STORAGE_TEST_ENDPOINT"), reason="要连 RustFS：CI 的 backend-test 里跑，本地设 STORAGE_TEST_ENDPOINT"
)

# 每份样例：解析出的文字里必须有的句子（表格转成的句子、标题、PDF 折行接回后的整句）
EXPECTED = {
    "员工手册.docx": ["# 第二章 考勤与请假", "## 2.2 假期", "假别：年假；天数：10 天；说明：工作满 10 年不满 20 年"],
    "差旅费报销制度.docx": [
        "差旅费标准（单位：元）",
        "职级：经理；城市：其他城市；住宿标准：380 元/晚；伙食补助：100 元/天",  # 纵向合并的「经理」每行都写上
    ],
    "会议室与访客管理办法.docx": [
        "# 会议室与访客管理办法",
        "## 二、访客登记",
        "事项：访客系统；联系人：前台 李敏；分机：8000",
    ],
    "信息安全管理规定.pdf": [
        "第 1 页",
        "为保护公司及客户的数据安全，防止信息泄露，制定本规定。全体员工、实习生及驻场外包人员均须遵守。",  # 折行接回
        "级别：机密；举例：客户合同、源代码；要求：仅限项目成员访问，禁止外发",  # 格子里折行的字接上
    ],
    "办公用品采购合同.pdf": ["品名：签字笔；规格：0.5mm 黑色；数量：200 支；单价（元）：1.80；金额（元）：360.00"],
    "2026年产品报价单.pdf": ["产品：智慧前台；版本：专业版；年费（元）：12800；说明：含人脸识别与访客统计"],
    "产品价目表.xlsx": [
        "## 办公耗材",
        "2026 年办公耗材价目表",  # 跨整行的表名单独一行
        "编号：H-003；品名：硒鼓 HP 88A；单位：个；单价：320；上架日期：2026-03-01",
        "## 茶水间",
        "品名：咖啡豆；规格：1kg；每月配额：3；备注：研发部、产品部共用",
    ],
    "年度培训计划.xlsx": ["部门：研发部；课程：数据库性能优化；月份：6 月；讲师：外聘 刘老师；学时：8"],
    "周例会纪要.txt": ["1. 陈工负责数据库性能优化，周五前给出方案。"],  # GBK 编码
    "新员工常见问题.txt": ["答：写字楼 2 楼有员工食堂，凭工牌就餐，公司每天补贴 15 元。"],  # UTF-8 带 BOM
}


# ---- 解析（A2-44）----


def test_ten_samples_parse_without_garbled_text():
    assert sorted(p.name for p in SAMPLES.iterdir() if p.suffix != ".md") == sorted(EXPECTED)
    for name, sentences in EXPECTED.items():
        parsed = docparse.parse(SAMPLES / name, docparse.content_type_of(name))
        assert parsed.garbled == 0, name
        assert "�" not in parsed.text and "(cid:" not in parsed.text, name
        lines = parsed.text.splitlines()
        for sentence in sentences:
            assert sentence in lines, f"{name} 里没有这一行：{sentence}\n---\n{parsed.text}"


def test_hidden_sheet_and_page_counts():
    xlsx = docparse.parse(SAMPLES / "年度培训计划.xlsx", XLSX)
    assert xlsx.pages == 1 and "草稿" not in xlsx.text  # 隐藏的工作表不解析
    assert docparse.parse(SAMPLES / "信息安全管理规定.pdf", "application/pdf").pages == 1
    assert docparse.parse(SAMPLES / "员工手册.docx", DOCX).pages is None


def test_table_lines():
    cell = docparse.Cell
    # 一行的表格用「｜」连起来；表头空着的列叫「第 N 列」；值和表头一样的只写一次
    assert docparse.table_lines([[cell("甲"), cell("乙")]]) == ["甲｜乙"]
    rows = [[cell("姓名"), cell("")], [cell("张三"), cell("8031")], [cell("备注"), cell("")]]
    assert docparse.table_lines(rows) == ["姓名：张三；第 2 列：8031", "姓名：备注"]
    merged = object()  # 横向合并：同一个格子只写一次
    rows = [[cell("项目"), cell("金额")], [cell("合计", merged), cell("合计", merged)]]
    assert docparse.table_lines(rows) == ["项目：合计"]


def test_text_encodings(tmp_path):
    text = "第三条 本规定自发布之日起施行，由行政人事部负责解释。"
    for encoding in ("utf-8", "utf-8-sig", "utf-16", "gbk"):
        path = tmp_path / f"{encoding}.txt"
        path.write_bytes(text.encode(encoding))
        assert docparse.parse(path, "text/plain").text == text, encoding


def blank_pdf_with_picture(path: Path) -> Path:
    """只有一张图的 PDF，像扫描件：抽不出字。"""
    Image.new("RGB", (400, 300), "white").save(path, "PDF")
    return path


@pytest.mark.parametrize(
    ("name", "content_type", "make", "message"),
    [
        ("scan.pdf", "application/pdf", lambda p: blank_pdf_with_picture(p), "没读出文字"),
        ("garbled.txt", "text/plain", lambda p: p.write_text("说明" * 20 + "" * 10, "utf-8"), "认不出"),
        ("short.txt", "text/plain", lambda p: p.write_text("只有几个字", "utf-8"), "没读出文字"),
        ("bad.txt", "text/plain", lambda p: p.write_bytes(b"\xff\xff\xfe" + bytes(range(128, 255))), "编码认不出"),
        ("book.docx", DOCX, lambda p: p.write_bytes((SAMPLES / "产品价目表.xlsx").read_bytes()), "Word 文档打不开"),
        ("doc.xlsx", XLSX, lambda p: p.write_bytes((SAMPLES / "员工手册.docx").read_bytes()), "不是 xlsx"),
        ("broken.pdf", "application/pdf", lambda p: p.write_bytes(b"%PDF-1.7\n" + b"x" * 200), "PDF 打不开"),
    ],
)
def test_parse_failures_are_explained(tmp_path, name, content_type, make, message):
    path = tmp_path / name
    make(path)
    with pytest.raises(docparse.ParseError, match=message):
        docparse.parse(path, content_type)


def test_cli_reports_each_file(capsys):
    assert docparse.main([str(SAMPLES / "员工手册.docx"), str(SAMPLES / "产品价目表.xlsx")]) == 0
    out = capsys.readouterr().out
    assert "✓" in out and "2 个工作表" in out
    assert docparse.main(["说明.doc"]) == 1


# ---- 接口：企业端身份、上传检查、可见范围（A2-42、A2-43）----


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def people(c) -> dict:
    """甲企业：管理员、研发部成员、产品部成员、没分部门的成员；乙企业一个管理员。"""
    with SessionLocal() as db:
        a = Enterprise(name="知识库测试甲", credit_code="91420105KBTEST0001")
        b = Enterprise(name="知识库测试乙", credit_code="91420105KBTEST0002")
        db.add_all([a, b])
        db.flush()
        rd, pd, other = (
            Department(enterprise_id=a.id, name="研发部"),
            Department(enterprise_id=a.id, name="产品部"),
            Department(enterprise_id=b.id, name="乙的研发部"),
        )
        rows = {
            "admin": Member(enterprise_id=a.id, name="甲管理员", phone="19944440001", role=ADMIN),
            "rd": Member(enterprise_id=a.id, name="甲研发", phone="19944440002", role=MEMBER, department=rd),
            "pd": Member(enterprise_id=a.id, name="甲产品", phone="19944440003", role=MEMBER, department=pd),
            "loose": Member(enterprise_id=a.id, name="甲未分部门", phone="19944440004", role=MEMBER),
            "b": Member(enterprise_id=b.id, name="乙管理员", phone="19944440009", role=ADMIN),
        }
        db.add_all([*rows.values(), other])
        db.commit()
        out = {k: (m.id, m.enterprise_id) for k, m in rows.items()}
        out |= {"rd_dept": rd.id, "pd_dept": pd.id, "other_dept": other.id}
        return out


def auth(people: dict, who: str) -> dict[str, str]:
    member_id, enterprise_id = people[who]
    return {"Authorization": f"Bearer {create_enterprise_token(member_id, enterprise_id)}"}


def add_doc(people: dict, title: str, departments=(), roles=(), who="admin", status=READY) -> int:
    """直接在库里放一份已解析的文档（不连存储）。"""
    member_id, enterprise_id = people[who]
    with SessionLocal() as db:
        f = StoredFile(
            service="enterprise_kb",
            key=f"test/{title}-{os.urandom(4).hex()}.txt",
            filename=f"{title}.txt",
            content_type="text/plain",
            size=10,
            uploader=f"member:{member_id}",
            status=UPLOAD_DONE,
        )
        db.add(f)
        db.flush()
        doc = KbDocument(
            enterprise_id=enterprise_id,
            uploader_id=member_id,
            title=title,
            file_id=f.id,
            roles=list(roles),
            status=status,
            text=f"{title}的正文",
        )
        db.add(doc)
        db.flush()
        db.add_all(KbScope(document_id=doc.id, department_id=people[d]) for d in departments)
        db.commit()
        return doc.id


def test_upload_checks(c, people):
    admin = auth(people, "admin")
    assert c.post("/api/enterprise/kb/uploads", json={"filename": "a.txt", "size": 10}).status_code == 401
    r = c.post("/api/enterprise/kb/uploads", json={"filename": "a.txt", "size": 10}, headers=auth(people, "rd"))
    assert r.status_code == 403 and r.json()["detail"] == "只有管理员能用这个功能"
    r = c.post("/api/enterprise/kb/uploads", json={"filename": "制度.doc", "size": 10}, headers=admin)
    assert r.status_code == 400 and "老的 doc、xls 请先另存为 docx、xlsx" in r.json()["detail"]
    r = c.post("/api/enterprise/kb/uploads", json={"filename": "图.png", "size": 10}, headers=admin)
    assert r.json()["detail"] == "只能上传PDF、Word（docx）、Excel（xlsx）、文本（txt）格式的文档"
    big = 50 * 1024 * 1024 + 1
    r = c.post("/api/enterprise/kb/uploads", json={"filename": "大.pdf", "size": big}, headers=admin)
    assert r.json()["detail"] == "文件不能超过 50 MB"
    config = c.get("/api/enterprise/kb/config", headers=auth(people, "rd")).json()
    assert config["types"][".xlsx"] == "Excel（xlsx）" and config["file_max_mb"] == 50


def test_content_type_by_extension_not_browser():
    assert kb.content_type_of("报价.XLSX") == XLSX
    assert kb.content_type_of("手册.Docx") == DOCX


def test_visibility_by_department_and_role(c, people):
    everyone = add_doc(people, "全员制度")
    rd_only = add_doc(people, "研发规范", departments=["rd_dept"])
    two = add_doc(people, "产研共用", departments=["rd_dept", "pd_dept"])
    admins = add_doc(people, "薪酬方案", roles=[ADMIN])
    rd_members = add_doc(people, "研发值班表", departments=["rd_dept"], roles=[MEMBER])
    other = add_doc(people, "乙的制度", who="b")
    broken = add_doc(people, "没解析出来的", status=FAILED)  # 解析中、失败的只有管理员看得到

    def titles(who: str) -> set[str]:
        return {d["title"] for d in c.get("/api/enterprise/kb/documents", headers=auth(people, who)).json()}

    mine = {"全员制度", "研发规范", "产研共用", "薪酬方案", "研发值班表"}
    assert mine | {"没解析出来的"} <= titles("admin") and "乙的制度" not in titles("admin")
    assert "没解析出来的" not in titles("rd") | titles("pd") | titles("loose")
    assert titles("rd") >= {"全员制度", "研发规范", "产研共用", "研发值班表"} and "薪酬方案" not in titles("rd")
    assert {"全员制度", "产研共用"} <= titles("pd") and not {"研发规范", "薪酬方案", "研发值班表"} & titles("pd")
    assert "全员制度" in titles("loose") and not {"研发规范", "产研共用", "薪酬方案"} & titles("loose")

    listed = {d["title"]: d for d in c.get("/api/enterprise/kb/documents", headers=auth(people, "admin")).json()}
    assert listed["全员制度"]["scope"] == "全企业"
    assert listed["产研共用"]["scope"] == "研发部、产品部"
    assert listed["薪酬方案"]["scope"] == "管理员"
    assert listed["研发值班表"]["scope"] == "研发部的成员"
    assert "text" not in listed["全员制度"]  # 列表不带正文

    # 看不到的、别家的和不存在一样是 404
    for who, doc_id in [("pd", rd_only), ("rd", admins), ("loose", rd_members), ("rd", broken), ("admin", other)]:
        r = c.get(f"/api/enterprise/kb/documents/{doc_id}", headers=auth(people, who))
        assert r.status_code == 404 and r.json()["detail"] == "没有这份文档"
    assert c.get(f"/api/enterprise/kb/documents/{everyone}", headers=auth(people, "loose")).status_code == 200
    assert c.get(f"/api/enterprise/kb/documents/{two}", headers=auth(people, "pd")).status_code == 200


def test_update_scope(c, people):
    doc_id = add_doc(people, "改范围")
    url = f"/api/enterprise/kb/documents/{doc_id}"
    admin = auth(people, "admin")
    r = c.patch(url, json={"department_ids": [people["pd_dept"]], "roles": [MEMBER]}, headers=admin)
    assert r.json()["scope"] == "产品部的成员" and r.json()["department_ids"] == [people["pd_dept"]]
    assert c.patch(url, json={"title": "改了标题"}, headers=admin).json()["scope"] == "产品部的成员"  # 不传的不改
    assert c.patch(url, json={"department_ids": []}, headers=admin).json()["scope"] == "成员"
    r = c.patch(url, json={"department_ids": [people["other_dept"]]}, headers=admin)
    assert r.status_code == 400 and r.json()["detail"] == "没有这个部门"  # 别家企业的部门
    r = c.patch(url, json={"roles": ["boss"]}, headers=admin)
    assert r.json()["detail"] == "角色只能是管理员或成员"
    assert c.patch(url, json={"title": " "}, headers=admin).json()["detail"] == "文档标题不能为空"
    assert c.patch(url, json={"title": "x"}, headers=auth(people, "pd")).status_code == 403


def test_department_used_by_documents_cannot_be_deleted(c, people):
    admin = auth(people, "admin")
    dept = c.post("/api/enterprise/departments", json={"name": "法务部"}, headers=admin).json()
    dept_id = next(d["id"] for d in dept if d["name"] == "法务部")
    people["legal"] = dept_id
    doc_id = add_doc(people, "合同审批流程", departments=["legal"])
    r = c.delete(f"/api/enterprise/departments/{dept_id}", headers=admin)
    assert r.status_code == 400 and r.json()["detail"] == "有 1 份知识库文档限定「法务部」可见，先改这些文档的可见范围"
    c.patch(f"/api/enterprise/kb/documents/{doc_id}", json={"department_ids": []}, headers=admin)
    assert c.delete(f"/api/enterprise/departments/{dept_id}", headers=admin).status_code == 200


def test_retry_only_failed(c, people):
    doc_id = add_doc(people, "已解析的")
    r = c.post(f"/api/enterprise/kb/documents/{doc_id}/retry", headers=auth(people, "admin"))
    assert r.status_code == 400 and r.json()["detail"] == "只有解析失败的文档能重试"


def test_resume_unfinished_requeues_parsing(people, monkeypatch):
    doc_id = add_doc(people, "重启前没解析完", status=PARSING)
    queued = []
    monkeypatch.setattr(kb, "enqueue", queued.append)
    kb.resume_unfinished()
    assert doc_id in queued
    with SessionLocal() as db:  # 别留着「解析中」：后面的测试模块启动中台时会把它排进真的后台线程
        db.get(KbDocument, doc_id).status = FAILED
        db.commit()


# ---- 连存储的整条流程（A2-43）----


@pytest.fixture
def inline(monkeypatch):
    monkeypatch.setattr(kb, "enqueue", kb.process)


def upload(c, people, path: Path, who="admin", **extra) -> dict:
    """申请表单 → 直传到存储 → 登记文档；后台解析换成当场做（inline）。

    返回登记后再读一次的文档（登记接口返回的是排进解析时的状态，解析在另一个数据库会话里做完）；
    登记失败的返回错误。
    """
    data = path.read_bytes()
    headers = auth(people, who)
    form = c.post("/api/enterprise/kb/uploads", json={"filename": path.name, "size": len(data)}, headers=headers)
    assert form.status_code == 200, form.text
    form = form.json()
    sent = httpx.post(
        form["url"], data=form["fields"], files={"file": (path.name, data, form["fields"]["Content-Type"])}
    )
    assert sent.status_code == 204, sent.text
    created = c.post("/api/enterprise/kb/documents", json={"file_id": form["id"], **extra}, headers=headers)
    if created.status_code != 200:
        return created.json()
    assert created.json()["status"] == PARSING
    return c.get(f"/api/enterprise/kb/documents/{created.json()['id']}", headers=headers).json()


@needs_storage
def test_four_formats_upload_parse_and_delete(c, people, inline):
    storage.ensure_buckets({"enterprise_kb": kb.BUCKET})
    admin = auth(people, "admin")
    for name in ["员工手册.docx", "信息安全管理规定.pdf", "产品价目表.xlsx", "周例会纪要.txt"]:
        doc = upload(c, people, SAMPLES / name, department_ids=[people["rd_dept"]])
        assert doc["status"] == READY, doc
        assert doc["title"] == Path(name).stem and doc["scope"] == "研发部"
        detail = c.get(f"/api/enterprise/kb/documents/{doc['id']}", headers=auth(people, "rd")).json()
        assert EXPECTED[name][-1] in detail["text"].splitlines()
        assert httpx.get(detail["url"]).content == (SAMPLES / name).read_bytes()  # 原件的临时链接
        with SessionLocal() as db:
            key = db.get(StoredFile, db.get(KbDocument, doc["id"]).file_id).key
        assert c.delete(f"/api/enterprise/kb/documents/{doc['id']}", headers=admin).json() == {"ok": True}
        assert storage.inspect(kb.BUCKET, key) is None  # 存储里的原件一起删了
        assert c.get(f"/api/enterprise/kb/documents/{doc['id']}", headers=admin).status_code == 404


@needs_storage
def test_renamed_file_is_rejected_and_parse_failure_can_retry(c, people, inline, tmp_path, monkeypatch):
    storage.ensure_buckets({"enterprise_kb": kb.BUCKET})
    png = tmp_path / "其实是图片.pdf"
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), "red").save(buffer, "PNG")
    png.write_bytes(buffer.getvalue())
    r = upload(c, people, png)
    assert r["detail"] == "文件内容不是 PDF 文档，已删除，请重新选择"

    scan = upload(c, people, blank_pdf_with_picture(tmp_path / "扫描件.pdf"), title="扫描的合同")
    assert scan["status"] == FAILED and scan["error"].startswith("没读出文字")
    calls = []
    monkeypatch.setattr(kb, "enqueue", calls.append)
    again = c.post(f"/api/enterprise/kb/documents/{scan['id']}/retry", headers=auth(people, "admin")).json()
    assert again["status"] == PARSING and again["error"] == "" and calls == [scan["id"]]
