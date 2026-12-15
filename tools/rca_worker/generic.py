"""Built-in profile for a worker with no private SQL kit."""

from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter


def render_xlsx(meta, questions, out, themes):
    book = Workbook()
    book.remove(book.active)

    def sheet(title, columns, rows):
        page = book.create_sheet(title)
        page.append(columns)
        page.freeze_panes = "B2"
        for row in rows:
            page.append([str(x)[:32000] if x is not None else "" for x in row])
        for i, cell in enumerate(page[1], 1):
            cell.font = Font(bold=True)
            page.column_dimensions[get_column_letter(i)].width = 36
        page.auto_filter.ref = page.dimensions

    sheet(
        "By item",
        ["Item", "Question", "Traces", "Deviation", "Passes", "Issues"],
        (
            [
                q["item_id"],
                q["question"],
                ", ".join(q["trace_ids"]),
                q["sql_deviation"],
                q["total_passes"],
                len(q["issues"]),
            ]
            for q in questions
        ),
    )
    sheet(
        "Issues",
        [
            "Item",
            "Category",
            "Subcategory",
            "Affected passes",
            "Cause",
            "Where",
            "Why",
            "Findings",
            "Reasoning",
            "Fix",
            "Evidence",
        ],
        (
            [
                q["item_id"],
                i["category"],
                i["sub_category"],
                ", ".join(map(str, i["affected_passes"])),
                i["summary"],
                i["where"],
                i["why"],
                i["findings"],
                i["reasoning"],
                i["fix"],
                ", ".join(i.get("evidence", [])),
            ]
            for q in questions
            for i in q["issues"]
        ),
    )
    sheet(
        "Themes",
        ["Theme", "Category", "Subcategory", "Summary", "Items"],
        (
            [
                t["theme_id"],
                t["category"],
                t["sub_category"],
                t["summary"],
                ", ".join(t["items"]),
            ]
            for t in themes
        ),
    )
    sheet("Run", ["Setting", "Value"], meta.items())
    book.save(out)
