"""Real Docling parsing of every supported file type. Slow: loads the layout and OCR models once."""

from __future__ import annotations

import pytest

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
