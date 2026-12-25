#!/bin/sh
# Makes the files e2e/attach.mjs sends. Needs ffmpeg and python3.
# Usage: e2e/make-media.sh <out dir> <speech.wav>
#   speech.wav: someone (or text to speech) saying "What number is written on the card I'm holding up?"
set -eu
out=$1
speech=$2
mkdir -p "$out"
cd "$out"
q() { ffmpeg -loglevel error -y "$@"; }

# A 4000x3000 photo with "CAT", and EXIF data with a made-up location the app must drop.
q -f lavfi -i "color=c=white:s=4000x3000:d=1" -vf "drawtext=text='CAT':x=(w-text_w)/2:y=(h-text_h)/2:fontsize=900:fontcolor=black" -frames:v 1 -q:v 3 cat-plain.jpg
python3 - <<'EOF'
import struct
raw = open("cat-plain.jpg", "rb").read()
desc = b"SECRET-LOCATION-52.37N\x00"
tiff = b"MM\x00\x2a" + struct.pack(">I", 8) + struct.pack(">H", 1) + struct.pack(">HHII", 0x010E, 2, len(desc), 26) + struct.pack(">I", 0) + desc
app1 = b"Exif\x00\x00" + tiff
open("cat.jpg", "wb").write(raw[:2] + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + raw[2:])
EOF
rm cat-plain.jpg

q -f lavfi -i "color=c=yellow:s=800x600:d=1" -vf "drawtext=text='DOG':x=(w-text_w)/2:y=(h-text_h)/2:fontsize=220:fontcolor=black" -frames:v 1 dog.png

# A 10 s portrait phone clip stored sideways with a rotation tag, as phones do: an orange card with 42,
# then a blue card with 17, and the spoken question.
q -f lavfi -i "color=c=0x303030:s=720x1280:r=30:d=10" -i "$speech" -filter_complex \
  "[0:v]drawbox=x=110:y=390:w=500:h=500:color=0xF28C28:t=fill:enable='lt(t,5)',drawbox=x=110:y=390:w=500:h=500:color=0x2060E0:t=fill:enable='gte(t,5)',drawtext=text='42':x=(w-text_w)/2:y=(h-text_h)/2:fontsize=260:fontcolor=white:enable='lt(t,5)',drawtext=text='17':x=(w-text_w)/2:y=(h-text_h)/2:fontsize=260:fontcolor=white:enable='gte(t,5)',transpose=1[v];[1:a]adelay=500|500,apad[a]" \
  -map "[v]" -map "[a]" -t 10 -c:v libx264 -pix_fmt yuv420p -b:v 3M -c:a aac talk-flat.mp4
q -i talk-flat.mp4 -c copy -metadata:s:v:0 rotate=90 -movflags +faststart talk.mp4
rm talk-flat.mp4

# 75 s with a counter ("T 0" … "T 74"), no sound: cut to its first minute.
q -f lavfi -i "testsrc2=s=640x360:r=30:d=75" -vf "drawtext=text='T %{eif\:floor(t)\:d}':x=20:y=290:fontsize=48:fontcolor=white:box=1:boxcolor=black" \
  -c:v libx264 -b:v 600k -pix_fmt yuv420p -movflags +faststart long75.mp4

# 1080p, 30 s, about 30 MB, with a tone: like a phone clip.
q -f lavfi -i "testsrc2=s=1920x1080:r=30:d=30" -f lavfi -i "sine=frequency=440:duration=30" \
  -c:v libx264 -b:v 8M -maxrate 8M -bufsize 16M -pix_fmt yuv420p -c:a aac -movflags +faststart big.mp4

for i in 1 2 3 4 5 6 7; do q -f lavfi -i "color=c=0x$(printf '%02X6090' $((i * 30))):s=96x96:d=1" -frames:v 1 "tiny$i.png"; done
printf 'just some notes\n' > notes.txt
printf 'not really a photo\n' > fake.jpg
ls -la
