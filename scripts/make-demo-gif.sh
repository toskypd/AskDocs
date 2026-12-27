#!/usr/bin/env bash
# Turns the video from scripts/record-demo.ts into docs/demo.gif. Waiting spans (from waits.json) play 6x faster.
# Needs ffmpeg. Usage: scripts/make-demo-gif.sh [width] [fps]
set -euo pipefail
cd "$(dirname "$0")/.."
in=.data/demo/demo.webm
width=${1:-960}
fps=${2:-10}
speed=6

# Build a filter that cuts the video at each waiting span and speeds those parts up.
filter=$(node -e '
const waits = JSON.parse(require("fs").readFileSync(".data/demo/waits.json", "utf8"));
const speed = Number(process.argv[1]);
const parts = []; let t = 0;
for (const [a, b] of waits) { parts.push([t, a, 1]); parts.push([a, b, speed]); t = b; }
parts.push([t, null, 1]);
const chains = parts.map(([a, b, s], i) =>
  `[0:v]trim=start=${a}${b === null ? "" : `:end=${b}`},setpts=(PTS-STARTPTS)/${s}[p${i}]`);
console.log(`${chains.join(";")};${parts.map((_, i) => `[p${i}]`).join("")}concat=n=${parts.length}:v=1:a=0[v]`);
' "$speed")

ffmpeg -y -loglevel error -i "$in" -filter_complex \
  "$filter;[v]fps=$fps,scale=$width:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
  docs/demo.gif
echo "docs/demo.gif: $(du -h docs/demo.gif | cut -f1)"
