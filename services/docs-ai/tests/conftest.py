"""Builds made-up test files of every supported type."""

from __future__ import annotations

from pathlib import Path

import pytest
from docx import Document
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.pdfgen import canvas
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table, TableStyle

REFUND = "Refunds on the Pro plan are available within 30 days of purchase."


def _scan_image(path: Path, lines: list[str]) -> None:
    img = Image.new("RGB", (1400, 140 + 120 * len(lines)), "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=44)
    for i, line in enumerate(lines):
        draw.text((60, 60 + i * 120), line, fill="black", font=font)
    img.save(path)


@pytest.fixture(scope="session")
def files(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    d = tmp_path_factory.mktemp("files")
    out: dict[str, Path] = {}

    styles = getSampleStyleSheet()
    pdf = d / "guide.pdf"
    # Docling reads very small tables (2 columns, 3 rows) as plain text; real pricing tables are detected.
    rows = [
        ["Plan", "Monthly price", "Seats", "Support"],
        ["Starter", "$9", "1", "Email"],
        ["Pro", "$29", "5", "Email and chat"],
        ["Business", "$99", "25", "Phone"],
    ]
    table = Table(rows, colWidths=[110, 110, 90, 150])
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 1, colors.black)]))
    SimpleDocTemplate(str(pdf), pagesize=A4).build(
        [
            Paragraph("Billing", styles["Heading1"]),
            Paragraph(REFUND, styles["BodyText"]),
            PageBreak(),
            Paragraph("Prices", styles["Heading1"]),
            table,
        ]
    )
    out["pdf"] = pdf

    locked = d / "locked.pdf"
    c = canvas.Canvas(str(locked), encrypt="secret-password")
    c.drawString(72, 720, "Confidential")
    c.save()
    out["locked"] = locked

    broken = d / "broken.pdf"
    broken.write_bytes(b"%PDF-1.7\n" + bytes(range(256)) * 20)
    out["broken"] = broken

    docx = d / "codes.docx"
    doc = Document()
    doc.add_heading("Error codes", level=1)
    doc.add_paragraph("ERR-4012 means the upload exceeded the size limit.")
    doc.save(docx)
    out["docx"] = docx

    pptx = d / "deck.pptx"
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "Support"
    slide.placeholders[1].text = "Email support replies within one business day."
    prs.save(pptx)
    out["pptx"] = pptx

    html = d / "faq.html"
    html.write_text(
        "<html><body><h1>FAQ</h1><p>Shipping takes 5 working days.</p></body></html>", encoding="utf-8"
    )
    out["html"] = html

    md = d / "notes.md"
    md.write_text("# Notes\n\nThe office is closed on public holidays.\n", encoding="utf-8")
    out["md"] = md

    txt = d / "plain.txt"
    txt.write_text("First paragraph about returns.\n\nSecond paragraph about exchanges.\n", encoding="utf-8")
    out["txt"] = txt

    png = d / "scan.png"
    _scan_image(png, ["Opening hours", "Monday to Friday, 9am to 5pm."])
    out["png"] = png

    jpg = d / "scan.jpg"
    _scan_image(jpg, ["Warranty lasts two years."])
    Image.open(jpg).convert("RGB").save(jpg, "JPEG", quality=95)
    out["jpg"] = jpg

    scanned_pdf = d / "scanned.pdf"
    img_path = d / "scanpage.png"
    _scan_image(img_path, ["Delivery is free over 50 euros."])
    c = canvas.Canvas(str(scanned_pdf), pagesize=A4)
    c.drawImage(str(img_path), 40, 500, width=500, height=110)
    c.save()
    out["scanned_pdf"] = scanned_pdf
    return out
