"""文档抽文字（A2-44）：PDF、Word（docx）、Excel（xlsx）、txt → 带标题层级的纯文字。

输出的写法（docs/rules/enterprise_kb.md「解析」）：
- 标题一行，前面几级几个 #（Word 的「标题 1」是 #，Excel 的工作表是 ##）；
- 表格第一行当表头，下面每一行写成「表头：值；表头：值」，横向合并的格子只写一次，纵向合并的每行都写上；
- PDF 每页前一行「第 N 页」，页里的文字和表格按在页面上的上下位置排。

企业知识库分段入库（A3-41）按 # 标题切段。只抽文字，不做文字识别：扫描件、图片转的 PDF 抽不出字，按失败处理。

命令行检查一批文件（在 backend 目录）：`python -m app.docparse 文件1.pdf 文件2.docx …`
"""

import re
import sys
import unicodedata
import zipfile
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from datetime import date, datetime, time
from pathlib import Path

from .rules import enterprise_kb as rules
from .storage.kinds import DOCX, XLSX

XLSX_XML_MAX_MB = 30  # Excel 工作表展开后的大小上限：整本读进内存才拿得到合并单元格，太大会把中台撑爆


class ParseError(Exception):
    """解析不了：消息给企业管理员看，写明原因和怎么办。"""


@dataclass
class Parsed:
    text: str
    chars: int  # 正文字数（不算空白、标题的 #、页码行）
    pages: int | None  # PDF 的页数、Excel 的工作表数；Word、txt 是空
    garbled: int  # 认不出的字的个数（已从正文里去掉）


@dataclass(frozen=True)
class Cell:
    text: str
    merge: object = None  # 合并单元格的标识：同一个合并区域的格子相同；没合并的是 None


# ---- 表格 → 文字 ----


def _row_values(row: list[Cell]) -> list[tuple[int, str]]:
    """一行里的 (列号, 文字)：横向合并的格子只留第一个。"""
    out, previous = [], None
    for col, cell in enumerate(row):
        if cell.merge is not None and cell.merge == previous:
            continue
        previous = cell.merge
        out.append((col, cell.text))
    return out


def table_lines(rows: list[list[Cell]]) -> list[str]:
    """表格 → 一行一句。开头整行合并成一格的（表名）单独成行，下一行当表头。"""
    rows = [r for r in rows if any(c.text for c in r)]
    if not rows:
        return []
    width = max(len(r) for r in rows)
    lines: list[str] = []
    while len(rows) > 1 and width > 1 and len(_row_values(rows[0])) == 1:  # 整行合并成了一格：表名
        lines.append(rows[0][0].text)
        rows = rows[1:]
    if len(rows) == 1 or width == 1:
        return lines + ["｜".join(text for _, text in _row_values(r) if text) for r in rows]
    header = {col: text for col, text in _row_values(rows[0])}
    for row in rows[1:]:
        pairs = []
        for col, text in _row_values(row):
            if not text:
                continue
            name = header.get(col) or f"第 {col + 1} 列"
            pairs.append(text if name == text else f"{name}：{text}")
        if pairs:
            lines.append("；".join(pairs))
    return lines


def _cell_text(value: object) -> str:
    """Excel 格子的值 → 文字：整数不带 .0，日期不带 0 点。"""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "是" if value else "否"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d") if value.time() == time() else value.strftime("%Y-%m-%d %H:%M")
    if isinstance(value, date):
        return value.strftime("%Y-%m-%d")
    return _inline(str(value))


CJK = "\u3000-\u303f\u3400-\u9fff\uff00-\uffef"  # 汉字和全角标点
CJK_BREAK = re.compile(rf"(?<=[{CJK}])\s*\n\s*(?=[{CJK}])")


def _inline(text: str) -> str:
    """格子里的换行合掉：汉字之间的换行直接去掉（「禁止外\\n发」），其余换行、多个空格合成一个空格。"""
    return re.sub(r"\s+", " ", CJK_BREAK.sub("", text)).strip()


# ---- 各格式 ----


def _txt(path: Path) -> Iterator[str]:
    data = path.read_bytes()
    if data[:3] == b"\xef\xbb\xbf":
        encodings = ["utf-8-sig"]
    elif data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        encodings = ["utf-16"]
    else:
        encodings = ["utf-8", "gb18030"]  # GBK 是 gb18030 的子集；记事本「ANSI」存的中文就是 GBK
    for encoding in encodings:
        try:
            yield data.decode(encoding)
            return
        except UnicodeDecodeError:
            continue
    raise ParseError("文本的编码认不出：请用记事本打开，另存为时编码选 UTF-8，再上传")


HEADING_STYLE = re.compile(r"^(?:Heading|标题)\s*(\d)$", re.I)


def _heading_level(paragraph) -> int | None:
    """Word 段落是几级标题：样式「标题 N」「Heading N」，或段落 / 样式上设了大纲级别。不是标题返回 None。"""
    from docx.oxml.ns import qn

    style = paragraph.style
    if style is not None:
        match = HEADING_STYLE.match(style.name or "")
        if match:
            return int(match.group(1))
        if (style.name or "").lower() in ("title", "标题"):
            return 1
    for ppr in (paragraph._p.pPr, style.element.pPr if style is not None else None):
        level = ppr.find(qn("w:outlineLvl")) if ppr is not None else None
        if level is not None and level.get(qn("w:val")) not in (None, "9"):  # 9 = 正文
            return int(level.get(qn("w:val"))) + 1
    return None


def _docx(path: Path) -> Iterator[str]:
    import docx
    from docx.table import Table

    try:
        document = docx.Document(str(path))
    except Exception as e:
        raise ParseError("Word 文档打不开：可能已损坏，或者不是 docx（老的 doc 请先另存为 docx）") from e
    for block in document.iter_inner_content():
        if isinstance(block, Table):
            # 纵向合并的格子 python-docx 给的是上面那个格子，每行都写上；横向合并的是同一个格子，按 _tc 认
            yield from table_lines([[Cell(_inline(c.text), c._tc) for c in row.cells] for row in block.rows])
            continue
        text = block.text.strip()
        if not text:
            continue
        level = _heading_level(block)
        yield f"{'#' * min(level, 6)} {_inline(text)}" if level else text


def _xlsx(path: Path) -> tuple[list[str], int]:
    import openpyxl

    try:
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            if "xl/workbook.xml" not in names:
                raise ParseError("Excel 文件打不开：不是 xlsx（Word 文档请用 .docx 扩展名，老的 xls 请先另存为 xlsx）")
            size = sum(z.getinfo(n).file_size for n in names if n.startswith("xl/worksheets/"))
    except zipfile.BadZipFile as e:
        raise ParseError("Excel 文件打不开：可能已损坏，或者不是 xlsx") from e
    if size > XLSX_XML_MAX_MB * 1024 * 1024:
        raise ParseError("表格太大了：请把工作表拆成几个文件再传")
    try:
        book = openpyxl.load_workbook(path, data_only=True)  # data_only：公式取保存时算好的值
    except Exception as e:
        raise ParseError("Excel 文件打不开：可能已损坏，或者设了密码") from e
    lines: list[str] = []
    sheets = 0
    for sheet in book.worksheets:
        if sheet.sheet_state != "visible":
            continue
        sheets += 1
        merged = {}
        for area in sheet.merged_cells.ranges:
            top_left = _cell_text(sheet.cell(area.min_row, area.min_col).value)
            for row in range(area.min_row, area.max_row + 1):
                for col in range(area.min_col, area.max_col + 1):
                    merged[(row, col)] = (area.coord, top_left)
        rows = []
        for r, row in enumerate(sheet.iter_rows(), start=1):
            cells = []
            for c, cell in enumerate(row, start=1):
                coord, text = merged.get((r, c), (None, None))
                cells.append(Cell(text if coord else _cell_text(cell.value), coord))
            rows.append(cells)
        body = table_lines(rows)
        if body:
            lines += [f"## {sheet.title}", *body]
    book.close()
    return lines, sheets


def _pdf(path: Path) -> tuple[list[str], int]:
    import pdfplumber
    from pdfminer.pdfdocument import PDFPasswordIncorrect

    try:
        pdf = pdfplumber.open(str(path))
    except PDFPasswordIncorrect as e:
        raise ParseError("PDF 设了打开密码：请去掉密码再上传") from e
    except Exception as e:
        raise ParseError("PDF 打不开：可能已损坏") from e
    lines: list[str] = []
    with pdf:
        try:
            for number, page in enumerate(pdf.pages, start=1):
                lines.append(f"第 {number} 页")
                lines += _pdf_page(page)
        except PDFPasswordIncorrect as e:
            raise ParseError("PDF 设了打开密码：请去掉密码再上传") from e
        return lines, len(pdf.pages)


def _pdf_page(page) -> list[str]:
    """一页：表格转成句子，表格外的文字按行，两样按在页面上的上下位置排。"""
    tables = page.find_tables()
    boxes = [t.bbox for t in tables]

    def outside(obj) -> bool:
        x, top = (obj["x0"] + obj["x1"]) / 2, (obj["top"] + obj["bottom"]) / 2
        return not any(x0 <= x <= x1 and t <= top <= b for x0, t, x1, b in boxes)

    placed: list[tuple[float, list[str]]] = []
    for top, text in _pdf_paragraphs(page.filter(outside).extract_text_lines(return_chars=False)):
        placed.append((top, [text]))
    for table in tables:
        rows = table.extract()
        # pdfplumber 把合并单元格右边、下面的格子给成 None：横向的算同一个格子，纵向的留空
        cells = [
            [
                Cell(_inline(v) if v else "", ("pdf", r, c) if v is not None else ("pdf", r, "merged"))
                for c, v in enumerate(row)
            ]
            for r, row in enumerate(rows)
        ]
        placed.append((table.bbox[1], table_lines(_pdf_merges(cells))))
    placed.sort(key=lambda item: item[0])
    return [text for _, block in placed for text in block]


ENDS_SENTENCE = tuple("。！？；：…”」）.!?;:")


def _pdf_paragraphs(lines: list[dict]) -> list[tuple[float, str]]:
    """PDF 里一段话排版时折成了几行：上一行排到了右边界、又没以句号等结尾的，和下一行接起来。"""
    lines = [ln for ln in lines if ln["text"].strip()]
    if not lines:
        return []
    right = max(ln["x1"] for ln in lines)
    out: list[tuple[float, str]] = []
    previous = None
    for ln in lines:
        text = ln["text"].strip()
        size = ln["bottom"] - ln["top"]  # 字高，差不多是一个字宽
        if previous and previous["x1"] >= right - 1.5 * size and not out[-1][1].endswith(ENDS_SENTENCE):
            joined = out[-1][1]
            glue = "" if re.match(rf"[{CJK}]", joined[-1]) or re.match(rf"[{CJK}]", text[0]) else " "
            out[-1] = (out[-1][0], joined + glue + text)
        else:
            out.append((ln["top"], text))
        previous = ln
    return out


def _pdf_merges(rows: list[list[Cell]]) -> list[list[Cell]]:
    """None 的格子并到左边的格子上（同一个合并标识），左边没有的就是空格子。"""
    out = []
    for row in rows:
        fixed: list[Cell] = []
        for cell in row:
            if cell.merge[2] == "merged" and fixed:
                fixed.append(Cell("", fixed[-1].merge))
            else:
                fixed.append(cell if cell.merge[2] != "merged" else Cell("", None))
        out.append(fixed)
    return out


# ---- 清理与检查 ----

CID = re.compile(r"\(cid:\d+\)")  # pdfminer 认不出的字形写成 (cid:123)
PAGE_LINE = re.compile(r"^第 \d+ 页$")


def _bad_char(ch: str) -> bool:
    """认不出的字：替换符 U+FFFD、私用区（字体自己编的码）、控制字符。"""
    return ch == "�" or "" <= ch <= "" or unicodedata.category(ch) == "Cc"


def _clean(lines: Iterable[str]) -> tuple[str, int, int]:
    """去掉乱码和控制字符、规整空白 → (全文, 正文字数, 乱码个数)。"""
    out: list[str] = []
    chars = garbled = 0
    for raw in lines:
        for line in raw.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
            garbled += len(CID.findall(line))
            line = CID.sub("", line).replace("\t", " ")
            garbled += sum(1 for ch in line if _bad_char(ch))
            line = "".join(ch for ch in line if not _bad_char(ch))
            line = re.sub(r"[ 　]{2,}", " ", line).strip()
            if not line:
                if out and out[-1]:
                    out.append("")
                continue
            if not PAGE_LINE.match(line):
                chars += len(re.sub(r"\s", "", line.lstrip("#")))
            out.append(line)
    return "\n".join(out).strip(), chars, garbled


def parse(path: Path, content_type: str) -> Parsed:
    """按存储里的类型抽文字；读不出、乱码太多、字太少太多都抛 ParseError。"""
    pages = None
    if content_type == "text/plain":
        lines: Iterable[str] = list(_txt(path))
    elif content_type == DOCX:
        lines = list(_docx(path))
    elif content_type == XLSX:
        lines, pages = _xlsx(path)
    elif content_type == "application/pdf":
        lines, pages = _pdf(path)
    else:
        raise ParseError("这种格式不能解析")
    text, chars, garbled = _clean(lines)
    if garbled * 1000 > rules.GARBLED_MAX_PERMILLE * max(chars + garbled, 1):
        raise ParseError(
            f"有 {garbled} 个字认不出（PDF 里的字体没带文字对照表）：请上传 Word 原文件，或导出 PDF 时选「嵌入字体」"
        )
    if chars < rules.TEXT_MIN_CHARS:
        raise ParseError("没读出文字：可能是扫描件或图片转的 PDF，现在还不能识别图片里的字，请上传有文字的版本")
    if chars > rules.TEXT_MAX_CHARS:
        raise ParseError(f"文字太多（{chars} 字），超过 {rules.TEXT_MAX_CHARS} 字，请拆成几份上传")
    return Parsed(text, chars, pages, garbled)


def content_type_of(filename: str) -> str | None:
    kind = rules.FILE_TYPES.get(Path(filename).suffix.lower())
    return kind[0] if kind else None


def main(paths: list[str]) -> int:
    """逐个解析，打印字数、页数、乱码数和开头一段；有失败的返回 1。"""
    failed = 0
    for name in paths:
        content_type = content_type_of(name)
        try:
            if not content_type:
                raise ParseError("只认 pdf、docx、xlsx、txt")
            result = parse(Path(name), content_type)
        except ParseError as e:
            failed += 1
            print(f"✗ {name}：{e}")
            continue
        unit = "个工作表" if content_type == XLSX else "页"
        pages = f"，{result.pages} {unit}" if result.pages else ""
        print(f"✓ {name}：{result.chars} 字{pages}，乱码 {result.garbled} 个")
        print("  " + result.text[:200].replace("\n", "\n  "))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
