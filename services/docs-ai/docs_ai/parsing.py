"""Turns a file into ordered blocks (headings, paragraphs, tables). Runs inside the parse worker process."""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any

from .errors import ParseError, password_protected, unreadable, unsupported

log = logging.getLogger("docs_ai.parsing")

DOCLING_EXTENSIONS = {".pdf", ".docx", ".pptx", ".html", ".htm", ".md", ".markdown", ".png", ".jpg", ".jpeg"}
TEXT_EXTENSIONS = {".txt"}

_converter: Any = None


def _build_converter() -> Any:
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
    from docling.document_converter import DocumentConverter, ImageFormatOption, PdfFormatOption

    artifacts = os.environ.get("DOCLING_ARTIFACTS_PATH") or None
    # OCR runs only on bitmap regions: text pages use their text layer, scanned pages and images get OCR.
    opts = PdfPipelineOptions(
        artifacts_path=artifacts,
        do_ocr=True,
        do_table_structure=True,
        ocr_options=RapidOcrOptions(backend="onnxruntime"),
    )
    return DocumentConverter(
        allowed_formats=[
            InputFormat.PDF,
            InputFormat.DOCX,
            InputFormat.PPTX,
            InputFormat.HTML,
            InputFormat.MD,
            InputFormat.IMAGE,
        ],
        format_options={
            InputFormat.PDF: PdfFormatOption(pipeline_options=opts),
            InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts),
        },
    )


def warm() -> None:
    """Loads the models once so the first real document is not slow."""
    global _converter
    if _converter is None:
        from docling.datamodel.base_models import InputFormat

        _converter = _build_converter()
        _converter.initialize_pipeline(InputFormat.PDF)


def parse_file(path: str, filename: str) -> dict[str, Any]:
    ext = Path(filename).suffix.lower()
    if ext in TEXT_EXTENSIONS:
        return _parse_text(Path(path).read_text(encoding="utf-8", errors="replace"))
    if ext not in DOCLING_EXTENSIONS:
        raise unsupported(ext)
    if ext == ".pdf":
        _check_pdf(path)
    warm()
    try:
        # Docling picks the backend from the extension, so give it a path with the right one.
        source = path if path.lower().endswith(ext) else _with_extension(path, ext)
        result = _converter.convert(source, raises_on_error=True)
    except ParseError:
        raise
    except Exception as exc:  # Docling raises many types for damaged files.
        log.info("docling could not convert file", extra={"ext": ext, "error": type(exc).__name__})
        raise unreadable() from exc
    return _blocks_from_document(result.document)


def _with_extension(path: str, ext: str) -> str:
    target = f"{path}{ext}"
    if not os.path.exists(target):
        os.link(path, target)
    return target


def _check_pdf(path: str) -> None:
    import pypdfium2 as pdfium

    try:
        pdf = pdfium.PdfDocument(path)
        pdf.close()
    except pdfium.PdfiumError as exc:
        if "password" in str(exc).lower():
            raise password_protected() from exc
        raise unreadable() from exc


def _parse_text(text: str) -> dict[str, Any]:
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text.replace("\r\n", "\n")) if p.strip()]
    return {"pageCount": 0, "blocks": [{"type": "paragraph", "text": p, "page": None} for p in paragraphs]}


def _blocks_from_document(doc: Any) -> dict[str, Any]:
    from docling_core.types.doc import DocItemLabel, SectionHeaderItem, TableItem, TextItem, TitleItem

    blocks: list[dict[str, Any]] = []
    skip = {DocItemLabel.PAGE_HEADER, DocItemLabel.PAGE_FOOTER}
    for item, _level in doc.iterate_items():
        label = getattr(item, "label", None)
        if label in skip:
            continue
        page = item.prov[0].page_no if getattr(item, "prov", None) else None
        if isinstance(item, TableItem):
            markdown = item.export_to_markdown(doc=doc).strip()
            if markdown:
                blocks.append({"type": "table", "markdown": markdown, "page": page})
        elif isinstance(item, TitleItem):
            if item.text.strip():
                blocks.append({"type": "heading", "level": 1, "text": item.text.strip(), "page": page})
        elif isinstance(item, SectionHeaderItem):
            if item.text.strip():
                level = min(max(int(getattr(item, "level", 1) or 1) + 1, 2), 6)
                blocks.append({"type": "heading", "level": level, "text": item.text.strip(), "page": page})
        elif isinstance(item, TextItem):
            text = item.text.strip()
            if not text:
                continue
            if label == DocItemLabel.LIST_ITEM:
                marker = getattr(item, "marker", None) or "-"
                text = f"{marker} {text}" if not text.startswith(marker) else text
            blocks.append({"type": "paragraph", "text": text, "page": page})
    return {"pageCount": len(doc.pages), "blocks": blocks}
