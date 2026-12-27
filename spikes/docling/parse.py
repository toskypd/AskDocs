"""Parse each sample with Docling in a fresh process; record time, peak memory, pages and blocks."""
import json
import multiprocessing as mp
import resource
import sys
import time


def run(path, q):
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
    from docling.document_converter import DocumentConverter, ImageFormatOption, PdfFormatOption

    opts = PdfPipelineOptions(artifacts_path="/root/.cache/docling/models", do_ocr=True, ocr_options=RapidOcrOptions(backend="onnxruntime"))  # OCR only on bitmap regions; text pages use the text layer
    conv = DocumentConverter(format_options={
        InputFormat.PDF: PdfFormatOption(pipeline_options=opts),
        InputFormat.IMAGE: ImageFormatOption(pipeline_options=opts),
    })
    t = time.perf_counter()
    doc = conv.convert(path).document
    elapsed = time.perf_counter() - t
    labels = {}
    for item, _ in doc.iterate_items():
        labels[str(item.label)] = labels.get(str(item.label), 0) + 1
    text = doc.export_to_markdown()
    q.put({
        "file": path.rsplit("/", 1)[-1], "seconds": round(elapsed, 2), "pages": len(doc.pages),
        "blocks": labels, "peakRssMB": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024,
        "preview": text[:160].replace("\n", " | "),
    })


if __name__ == "__main__":
    ctx = mp.get_context("spawn")
    for path in sys.argv[1:]:
        q = ctx.Queue()
        p = ctx.Process(target=run, args=(path, q))
        p.start()
        p.join(300)
        if p.is_alive():
            p.kill()
            print(json.dumps({"file": path, "error": "timeout"}))
        else:
            print(json.dumps(q.get() if not q.empty() else {"file": path, "error": f"exit {p.exitcode}"}))
