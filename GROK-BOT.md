# Grok Bot: save dance links to the Moves app

Paste this block into the Grok bot's description (the one Nick texts links to). It runs on the Mac Mini,
where Google Drive for desktop is signed in.

```
DANCE CLIPS (Nick, 2026-12-16)
When Nick sends a link to a dance video (Instagram, TikTok, YouTube or similar) and wants it saved, or says "save this move", run exactly:
  ~/Code/dance-moves/tools/save-clip.sh "<the link>" "<optional short name Nick gave>"
Leave the name out if Nick didn't give one. Reply with the script's last line ("Saved to Swing Dance › Inbox: …") and nothing else.
If it fails, reply with its error in one line. Don't retry with other tools, cookies or logins.
The clip shows up in the Moves app the next time it opens (or on the Clips tab, tap ↻).
```
