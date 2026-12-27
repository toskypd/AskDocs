"""Generates the small made-up test files in packages/testkit/fixtures (one per supported type).

Run: uv run --project services/docs-ai python scripts/make-fixtures.py
"""

from pathlib import Path

from docx import Document
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table

OUT = Path(__file__).resolve().parent.parent / "packages" / "testkit" / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)
styles = getSampleStyleSheet()

SimpleDocTemplate(str(OUT / "sample.pdf"), pagesize=A4).build(
    [
        Paragraph("Refund policy", styles["Heading1"]),
        Paragraph("Refunds on the Pro plan are available within 30 days of purchase.", styles["BodyText"]),
        Table(
            [
                ["Plan", "Monthly price", "Seats", "Support"],
                ["Starter", "$9", "1", "Email"],
                ["Pro", "$29", "5", "Email and chat"],
                ["Business", "$99", "25", "Phone"],
            ],
            colWidths=[110, 110, 90, 150],
        ),
    ]
)

doc = Document()
doc.add_heading("Error codes", level=1)
doc.add_paragraph("ERR-4012 means the upload exceeded the size limit.")
doc.save(OUT / "sample.docx")

prs = Presentation()
slide = prs.slides.add_slide(prs.slide_layouts[1])
slide.shapes.title.text = "Support hours"
slide.placeholders[1].text = "Email support replies within one business day."
prs.save(OUT / "sample.pptx")

(OUT / "sample.html").write_text(
    "<!doctype html><html><body><h1>Shipping</h1><p>Shipping takes 5 working days.</p></body></html>\n", encoding="utf-8"
)
(OUT / "sample.md").write_text("# Office\n\nThe office is closed on public holidays.\n", encoding="utf-8")
(OUT / "sample.txt").write_text("Returns are accepted within 14 days.\n\nExchanges are free.\n", encoding="utf-8")


def scan(path: Path, lines: list[str], fmt: str) -> None:
    img = Image.new("RGB", (1400, 140 + 120 * len(lines)), "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=44)
    for i, line in enumerate(lines):
        draw.text((60, 60 + i * 120), line, fill="black", font=font)
    img.save(path, fmt, **({"quality": 90} if fmt == "JPEG" else {}))


scan(OUT / "sample.png", ["Opening hours", "Monday to Friday, 9am to 5pm."], "PNG")
scan(OUT / "sample.jpg", ["Warranty lasts two years."], "JPEG")
print(sorted(p.name for p in OUT.iterdir()))
