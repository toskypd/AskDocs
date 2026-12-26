"""Spike 4: score 40 passages with FastEmbed TextCrossEncoder and time it."""
import resource
import time

from fastembed.rerank.cross_encoder import TextCrossEncoder

MODEL = "Xenova/ms-marco-MiniLM-L-6-v2"
query = "How do I get a refund on the Pro plan?"
passages = [
    "Refunds on the Pro plan are available within 30 days of purchase.",
    "Error ERR-4012 means the upload exceeded the size limit.",
    "Our office is closed on public holidays.",
] + [f"Filler passage number {i} about unrelated product features and settings, " * 6 for i in range(37)]

t0 = time.perf_counter()
enc = TextCrossEncoder(model_name=MODEL)
load = time.perf_counter() - t0
list(enc.rerank(query, passages[:2]))  # warm-up
runs = []
for _ in range(5):
    t = time.perf_counter()
    scores = list(enc.rerank(query, passages))
    runs.append(time.perf_counter() - t)
order = sorted(range(len(scores)), key=lambda i: -scores[i])
print(f"model={MODEL} passages={len(passages)} load={load:.2f}s")
print("rerank 40 times (s):", [round(r, 3) for r in runs], "median:", round(sorted(runs)[2], 3))
print("top3:", [(i, round(scores[i], 2)) for i in order[:3]])
print("peak RSS MB:", resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024)
print("PASS" if order[0] == 0 and sorted(runs)[2] < 2 else "FAIL")
