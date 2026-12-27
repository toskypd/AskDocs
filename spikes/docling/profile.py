"""Find the slow stage: layout only (no OCR) versus raw RapidOCR on the same image."""
import sys
import time

from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions
from docling.document_converter import DocumentConverter, ImageFormatOption

opts = PdfPipelineOptions(artifacts_path="/root/.cache/docling/models", do_ocr=False, do_table_structure=False)
conv = DocumentConverter(format_options={InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts)})
conv.convert(sys.argv[1])
t = time.perf_counter(); conv.convert(sys.argv[1]); print(f"docling without OCR or tables: {time.perf_counter() - t:.2f}s")

