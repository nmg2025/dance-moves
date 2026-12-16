#!/bin/bash
# Save a dance video from a link (Instagram, TikTok, YouTube, …) into Drive's Swing Dance › Inbox folder.
# Google Drive for desktop uploads it; the Moves app shows it on its next refresh.
# Usage: save-clip.sh <link> [name]
set -euo pipefail
url="${1:?usage: save-clip.sh <video link> [name]}"
dest=$(ls -d "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive/NM OS 2.0/NMG Journal/Swing Dance/Inbox" 2>/dev/null | head -1 || true)
[ -n "$dest" ] && [ -d "$dest" ] || { echo "Drive folder Swing Dance/Inbox not found (is Google Drive running?)" >&2; exit 1; }
case "$url" in http://*|https://*) ;; *) echo "Not a link: $url" >&2; exit 1 ;; esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# The name goes into yt-dlp's -o template: a / would make a subfolder and a lone % breaks it.
shopt -s extglob
clean_name() {
  local n="${1//[\/\\]/-}"
  n="${n##+([[:space:].-])}"; n="${n%%+([[:space:]])}"
  printf '%s' "${n//%/%%}"
}
name=$(clean_name "${2:-}")
[ -n "$name" ] || name='%(title).70B'
# Prefer H.264 + AAC MP4 so it plays everywhere, iPhone included.
yt-dlp --no-playlist --no-progress \
  -f "bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[ext=mp4][vcodec^=avc1]/bv*+ba/b" \
  --merge-output-format mp4 --remux-video mp4 \
  -o "$tmp/$name.%(ext)s" -- "$url" >&2

for f in "$tmp"/*.mp4; do
  [ -e "$f" ] || { echo "Download produced no video." >&2; exit 1; }
  base=$(basename "$f")
  target="$dest/$base"
  n=2
  while [ -e "$target" ]; do target="$dest/${base%.mp4} ($n).mp4"; n=$((n + 1)); done
  mv "$f" "$target"
  echo "Saved to Swing Dance › Inbox: $(basename "$target")"
done
