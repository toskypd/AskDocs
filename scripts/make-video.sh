#!/usr/bin/env bash
# Turns the recording from scripts/record-video.ts into a 1080p MP4 for social posts. The waiting span
# (from waits.json) plays at the speed the on-screen caption states. Needs ffmpeg. Usage: scripts/make-video.sh
set -euo pipefail
cd "$(dirname "$0")/.."
in=.data/video/raw.webm
out=.data/video/askdocs-demo-1080p.mp4

filter=$(node -e '
const { speed, waits } = JSON.parse(require("fs").readFileSync(".data/video/waits.json", "utf8"));
const parts = []; let t = 0;
for (const [a, b] of waits) { parts.push([t, a, 1]); parts.push([a, b, speed]); t = b; }
parts.push([t, null, 1]);
const chains = parts.map(([a, b, s], i) =>
  `[0:v]trim=start=${a}${b === null ? "" : `:end=${b}`},setpts=(PTS-STARTPTS)/${s}[p${i}]`);
console.log(`${chains.join(";")};${parts.map((_, i) => `[p${i}]`).join("")}concat=n=${parts.length}:v=1:a=0[v]`);
')

ffmpeg -y -loglevel error -i "$in" -filter_complex "$filter;[v]fps=30,format=yuv420p[out]" -map "[out]" \
  -c:v libx264 -preset slow -crf 18 -profile:v high -movflags +faststart "$out"
echo "$out: $(du -h "$out" | cut -f1)"
