# Bookmark Grouper — Chrome Extension

Shows all your saved bookmarks in one popup, automatically grouped and searchable.

## Features
- **By Site** — groups bookmarks by domain (e.g. all github.com links together)
- **By Folder** — groups by the Chrome bookmark folder they're saved in
- **By Topic** — auto-categorizes into Development, Video & Streaming, Social, Shopping, News, Docs & Reference, Productivity, AI Tools, Other
- Live search across titles and URLs
- Click any group header to collapse/expand it
- Click any bookmark to open it in a new tab

## Install (Developer Mode)
1. Unzip this folder somewhere permanent (don't delete it after installing).
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `bookmark-grouper` folder.
5. Pin the extension (puzzle-piece icon in the toolbar → pin) for quick access.

## Notes
- It only reads your existing Chrome bookmarks (`bookmarks` permission) — nothing is sent anywhere.
- To tweak the topic categories, edit the `TOPIC_RULES` array at the top of `popup.js`.
