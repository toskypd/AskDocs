"""Compare OCR time and output at different RapidOCR scales."""
import sys
import time

from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
from docling.document_converter import DocumentConverter, ImageFormatOption

for scale in (3.0, 2.0, 1.5):
    opts = PdfPipelineOptions(artifacts_path="/root/.cache/docling/models", do_ocr=True, ocr_options=RapidOcrOptions(backend="onnxruntime", scale=scale))
    conv = DocumentConverter(format_options={InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts)})
    conv.convert(sys.argv[1])  # warm
    t = time.perf_counter()
    md = conv.convert(sys.argv[1]).document.export_to_markdown()
    print(f"scale={scale}: {time.perf_counter() - t:.2f}s -> {md.replace(chr(10), ' | ')}")
