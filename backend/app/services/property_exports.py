"""仅导出查询时保存的汇总值，避免重复统计或引入模型撰写的数字。"""

from io import BytesIO

TITLE = "物业运营工作简报"
NOTE = "北京时间 · 数量单位为条。新增按创建或入库时间统计，当前数量为查询时存量，两列不可相加。"
COLS = ["业务", "期间新增", "当前指标", "当前数量"]


def render(snapshot, fmt):
    buf = BytesIO()
    scope = snapshot["scope"]
    rows = [COLS] + [[r[k] for k in COLS] for r in snapshot["rows"]]
    if fmt == "docx":
        from docx import Document

        doc = Document()
        doc.add_heading(TITLE, 0)
        doc.add_paragraph(scope)
        table = doc.add_table(rows=0, cols=4)
        table.style = "Light Shading Accent 1"
        for row in rows:
            for cell, value in zip(table.add_row().cells, row, strict=True):
                cell.text = str(value)
        doc.add_paragraph(NOTE)
        doc.save(buf)
        mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    elif fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill

        book = Workbook()
        sheet = book.active
        sheet.title = TITLE
        for text in (TITLE, scope):
            sheet.append([text])
            sheet.merge_cells(start_row=sheet.max_row, end_row=sheet.max_row, start_column=1, end_column=4)
        for row in rows:
            sheet.append(row)
        for col in "ABCD":
            sheet.column_dimensions[col].width = 26
        for cell in sheet[3]:
            cell.font = Font(color="FFFFFF", bold=True)
            cell.fill = PatternFill("solid", fgColor="1659AE")
        sheet.freeze_panes = "A4"
        sheet.auto_filter.ref = f"A3:D{sheet.max_row}"
        sheet.append([NOTE])
        book.save(buf)
        mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        from PIL import Image, ImageDraw

        from ..ai.label import SANS, font

        page = Image.new("RGB", (1240, 1754), "white")
        pen = ImageDraw.Draw(page)
        navy = "#103969"
        pen.text((78, 95), TITLE, font=font(58), fill=navy)
        pen.text((80, 198), scope, font=font(29, SANS), fill=navy)
        regular = font(32, SANS)
        for i, row in enumerate(rows):
            y = 300 + i * 86
            pen.rectangle((75, y, 1165, y + 86), fill=navy if not i else "#ECF5FF" if i % 2 else "white")
            for j, v in enumerate(row):
                pen.text((100 + j * 272, y + 17), str(v), font=regular, fill=navy if i else "white")
        pen.text((78, 1500), NOTE, font=font(21, SANS), fill=navy)
        page.save(buf, format="PDF", resolution=150)
        mime = "application/pdf"
    return buf.getvalue(), mime
