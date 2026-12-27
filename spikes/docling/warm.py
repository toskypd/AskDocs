"""Separate model-load time from per-document time, and dump the PDF markdown."""
import resource
import sys
import time

from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
from docling.document_converter import DocumentConverter, ImageFormatOption, PdfFormatOption

opts = PdfPipelineOptions(artifacts_path="/root/.cache/docling/models", do_ocr=True, ocr_options=RapidOcrOptions(backend="onnxruntime"))
conv = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts), InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts)})
for label, path in [("cold", sys.argv[1]), ("warm", sys.argv[1]), ("first-ocr", sys.argv[2]), ("warm-ocr", sys.argv[2])]:
    t = time.perf_counter()
    doc = conv.convert(path).document
    print(f"{label} {path.rsplit('/', 1)[-1]}: {time.perf_counter() - t:.2f}s, {len(doc.pages)} pages")
print("peak RSS MB:", resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024)
