#!/usr/bin/env bash
# Builds the video and audio test files in src/modules/video/fixtures/ with ffmpeg (libx264, libx265,
# AAC, libmp3lame).
# Tiny synthetic clips (160x90, under two seconds) made to behave like real ones: H.264 with
# B-frames, AAC with its priming delay (an edit list), phone-style HEVC stored sideways with a
# rotation, and one clip for each way clips can fail to match.
#
# Run: bash scripts/make-video-fixtures.sh   (needs ffmpeg with libx264, libx265 and libmp3lame)
set -euo pipefail
cd "$(dirname "$0")/../src/modules/video/fixtures"
in=(-v error -y -threads 1)
out=(-fflags +bitexact -map_metadata -1)
h264=(-c:v libx264 -preset veryfast -pix_fmt yuv420p -flags:v +bitexact -x264-params threads=1)
hevc=(-c:v libx265 -preset fast -pix_fmt yuv420p -tag:v hvc1 -x265-params log-level=error:pools=1:frame-threads=1)
aac=(-c:a aac -b:a 48k -flags:a +bitexact)

# clip NAME SECONDS HUE TONE [extra ffmpeg options...]
clip() {
  local name=$1 seconds=$2 hue=$3 tone=$4
  shift 4
  ffmpeg "${in[@]}" -f lavfi -i "testsrc2=size=160x90:rate=30:duration=$seconds,hue=h=$hue" \
    -f lavfi -i "sine=frequency=$tone:sample_rate=44100:duration=$seconds" "$@" "${out[@]}" -shortest "$name"
}

# Mark NAME as recorded in portrait: the frames stay stored sideways, and only the display
# rotation (the track's transformation matrix) says to turn them, as phones do. Copied, not
# re-encoded. ffmpeg's -display_rotation goes counter-clockwise: -90 is "turn 90 degrees clockwise".
portrait() {
  ffmpeg "${in[@]}" -display_rotation:v:0 -90 -i "$1" -c copy "${out[@]}" "rotating-$1"
  mv "rotating-$1" "$1"
}

# Three clips that join losslessly: same H.264 and AAC settings, different picture and tone.
# clip-1 also carries a GPS location, as phone videos do ('©xyz'), which a merge must not copy.
clip clip-1.mp4 1 0 440 "${h264[@]}" "${aac[@]}" -ac 1 -metadata location=+52.3676+004.9041/
clip clip-2.mp4 1.5 120 660 "${h264[@]}" "${aac[@]}" -ac 1
clip clip-3.mov 0.5 240 880 "${h264[@]}" "${aac[@]}" -ac 1 -f mov

# Phone-style: HEVC ('hvc1', as iPhones write it), recorded in portrait (stored sideways, rotated 90 degrees).
clip phone-1.mp4 0.5 30 440 "${hevc[@]}" "${aac[@]}" -ac 1
clip phone-2.mp4 0.7 200 550 "${hevc[@]}" "${aac[@]}" -ac 1
portrait phone-1.mp4
portrait phone-2.mp4

# One clip for each way of not matching clip-1.mp4.
clip wide.mp4 0.5 60 440 "${h264[@]}" "${aac[@]}" -ac 1 -vf scale=320:180
clip rotated.mp4 0.5 90 440 "${h264[@]}" "${aac[@]}" -ac 1
portrait rotated.mp4
clip stereo.mp4 0.5 150 440 "${h264[@]}" -c:a aac -b:a 96k -flags:a +bitexact -ac 2 -ar 48000
ffmpeg "${in[@]}" -f lavfi -i "testsrc2=size=160x90:rate=30:duration=0.5,hue=h=300" "${h264[@]}" "${out[@]}" silent.mp4

# For trimming: 4 seconds with a key frame every second (30 frames), so a fast trim has key frames to snap to.
clip long.mp4 4 20 330 "${h264[@]}" -g 30 -keyint_min 30 -sc_threshold 0 "${aac[@]}" -ac 1

# Sound only: M4A (AAC, as iTunes and phones' voice memos write it), MP3 and WAV, two of each that join
# losslessly, and an MP3 with another sample rate.
tone() {
  local name=$1 seconds=$2 tone=$3 rate=$4
  shift 4
  ffmpeg "${in[@]}" -f lavfi -i "sine=frequency=$tone:sample_rate=$rate:duration=$seconds" -ac 1 "$@" "${out[@]}" "$name"
}
tone tone-1.m4a 1 440 44100 "${aac[@]}"
tone tone-2.m4a 0.5 660 44100 "${aac[@]}"
tone tone-1.mp3 1 440 44100 -c:a libmp3lame -b:a 64k -flags:a +bitexact -id3v2_version 3
tone tone-2.mp3 0.5 660 44100 -c:a libmp3lame -b:a 64k -flags:a +bitexact -id3v2_version 3
tone tone-48k.mp3 0.5 880 48000 -c:a libmp3lame -b:a 64k -flags:a +bitexact -id3v2_version 3
tone tone-1.wav 1 440 44100 -c:a pcm_s16le
tone tone-2.wav 0.5 660 44100 -c:a pcm_s16le

ls -l
