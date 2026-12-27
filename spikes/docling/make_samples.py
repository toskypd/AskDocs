"""Generate made-up sample files (PDF, DOCX, PPTX, PNG) for the Docling spike."""
import sys
from pathlib import Path

from docx import Document
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table

out = Path(sys.argv[1])
body = "Refunds on the Pro plan are available within 30 days of purchase. " * 8

styles = getSampleStyleSheet()
story = []
for page in range(1, 4):
    story += [Paragraph(f"Section {page}: Billing", styles["Heading1"]), Paragraph(body, styles["BodyText"])]
    if page == 2:
        story.append(Table([["Plan", "Price"], ["Starter", "$9"], ["Pro", "$29"]]))
    story.append(PageBreak())
SimpleDocTemplate(str(out / "sample.pdf"), pagesize=A4).build(story)

d = Document()
d.add_heading("Error codes", level=1)
d.add_paragraph("ERR-4012 means the upload exceeded the size limit.")
t = d.add_table(rows=2, cols=2)
t.cell(0, 0).text, t.cell(0, 1).text, t.cell(1, 0).text, t.cell(1, 1).text = "Code", "Meaning", "ERR-4012", "Too large"
d.save(out / "sample.docx")

p = Presentation()
for title, text in [("Pricing", "Starter is $9 a month."), ("Support", "Email support replies within one day.")]:
    s = p.slides.add_slide(p.slide_layouts[1])
    s.shapes.title.text, s.placeholders[1].text = title, text
p.save(out / "sample.pptx")

img = Image.new("RGB", (1400, 500), "white")
draw = ImageDraw.Draw(img)
font = ImageFont.load_default(size=40)
for i, line in enumerate(["Opening hours", "Monday to Friday, 9am to 5pm.", "Closed on public holidays."]):
    draw.text((60, 60 + i * 120), line, fill="black", font=font)
img.save(out / "scan.png")
print(sorted(f.name for f in out.iterdir()))
