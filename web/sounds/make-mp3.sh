#!/bin/sh
# Makes the MP3 copy of a sample set used by the web app (smaller download).
# The WAV set stays the master copy (release zip, calibration).
# Usage: sh make-mp3.sh 0salazar4     → 0salazar4-mp3/
set -e
src="$1"; dst="$1-mp3"
mkdir -p "$dst"
for f in "$src"/plank*.wav; do
  b=$(basename "$f" .wav)
  ffmpeg -v error -y -i "$f" -ac 1 -c:a libmp3lame -b:a 160k "$dst/$b.mp3"
done
ls "$dst" | grep '\.mp3$' | python3 -c 'import sys, json; print(json.dumps([l.strip() for l in sys.stdin]))' > "$dst/index.json"
