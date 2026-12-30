"""Real Docling parsing of every supported file type. Slow: loads the layout and OCR models once."""

from __future__ import annotations

import zipfile

import pytest
from reportlab.pdfgen import canvas

from docs_ai import parsing
from docs_ai.errors import ParseError
from docs_ai.parsing import parse_file


def text_of(result: dict) -> str:
    return "\n".join(b.get("text") or b.get("markdown") or "" for b in result["blocks"])


def test_pdf_headings_paragraphs_tables_and_pages(files):
    result = parse_file(str(files["pdf"]), "guide.pdf")
    assert result["pageCount"] == 2
    headings = [b for b in result["blocks"] if b["type"] == "heading"]
    assert [h["text"] for h in headings] == ["Billing", "Prices"]
    assert any("30 days" in b.get("text", "") and b["page"] == 1 for b in result["blocks"])
    tables = [b for b in result["blocks"] if b["type"] == "table"]
    assert len(tables) == 1
    assert "Starter" in tables[0]["markdown"] and "$29" in tables[0]["markdown"]
    assert tables[0]["page"] == 2


@pytest.mark.parametrize(
    ("key", "name", "expected"),
    [
        ("docx", "codes.docx", "ERR-4012"),
        ("pptx", "deck.pptx", "one business day"),
        ("html", "faq.html", "5 working days"),
        ("md", "notes.md", "public holidays"),
        ("txt", "plain.txt", "Second paragraph"),
    ],
)
def test_office_and_text_formats(files, key, name, expected):
    assert expected in text_of(parse_file(str(files[key]), name))


@pytest.mark.parametrize(
    ("key", "name", "expected"),
    [
        ("png", "scan.png", "9am to 5pm"),
        ("jpg", "scan.jpg", "two years"),
        ("scanned_pdf", "scanned.pdf", "free over 50"),
    ],
)
def test_images_and_scanned_pages_use_ocr(files, key, name, expected):
    assert expected in text_of(parse_file(str(files[key]), name))


def test_password_protected_pdf_is_a_permanent_clear_error(files):
    with pytest.raises(ParseError) as err:
        parse_file(str(files["locked"]), "locked.pdf")
    assert err.value.code == "PASSWORD_PROTECTED"
    assert err.value.status == 422
    assert "password" in err.value.message.lower()


def test_broken_file_is_a_permanent_error(files):
    with pytest.raises(ParseError) as err:
        parse_file(str(files["broken"]), "broken.pdf")
    assert err.value.code == "UNREADABLE_FILE"
    assert err.value.status == 422


def test_unsupported_extension(files):
    with pytest.raises(ParseError) as err:
        parse_file(str(files["txt"]), "virus.exe")
    assert err.value.status == 415


def test_pdf_with_too_many_pages_is_refused_before_parsing(tmp_path, monkeypatch):
    monkeypatch.setattr(parsing, "MAX_PAGES", 3)
    path = tmp_path / "long.pdf"
    c = canvas.Canvas(str(path))
    for i in range(4):
        c.drawString(72, 720, f"Page {i + 1}")
        c.showPage()
    c.save()
    with pytest.raises(ParseError) as err:
        parse_file(str(path), "long.pdf")
    assert err.value.code == "TOO_MANY_PAGES"
    assert err.value.status == 422
    assert "3" in err.value.message


def test_office_file_that_unpacks_too_large_is_refused(files, tmp_path, monkeypatch):
    """A ZIP bomb: a few kilobytes on disk that would expand to far more than the limit in memory."""
    monkeypatch.setattr(parsing, "MAX_UNPACKED_BYTES", 1_000_000)
    bomb = tmp_path / "bomb.docx"
    with zipfile.ZipFile(files["docx"]) as src, zipfile.ZipFile(bomb, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            dst.writestr(item, src.read(item.filename))
        dst.writestr("word/media/padding.bin", b"\0" * 5_000_000)
    assert bomb.stat().st_size < 200_000
    with pytest.raises(ParseError) as err:
        parse_file(str(bomb), "bomb.docx")
    assert err.value.code == "FILE_TOO_COMPLEX"
    assert err.value.status == 422


def test_office_file_with_too_many_parts_or_slides_is_refused(files, monkeypatch):
    monkeypatch.setattr(parsing, "MAX_ZIP_ENTRIES", 5)
    with pytest.raises(ParseError) as err:
        parse_file(str(files["pptx"]), "deck.pptx")
    assert err.value.code == "FILE_TOO_COMPLEX"
    monkeypatch.setattr(parsing, "MAX_ZIP_ENTRIES", 10_000)
    monkeypatch.setattr(parsing, "MAX_PAGES", 0)
    with pytest.raises(ParseError) as err:
        parse_file(str(files["pptx"]), "deck.pptx")
    assert err.value.code == "TOO_MANY_PAGES"


def test_a_damaged_office_file_is_unreadable_not_a_crash(tmp_path):
    path = tmp_path / "broken.docx"
    path.write_bytes(b"PK\x03\x04 not really a zip")
    with pytest.raises(ParseError) as err:
        parse_file(str(path), "broken.docx")
    assert err.value.code == "UNREADABLE_FILE"
