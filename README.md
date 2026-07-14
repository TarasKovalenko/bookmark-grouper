# Bookmark Grouper — Chrome Extension

Shows all your saved bookmarks in one popup, automatically grouped and searchable.

## Features
- **By Site / By Folder / By Topic** — automatic grouping, as before.
- **✨ AI Group** — Claude clusters your bookmarks into named groups. You review a preview, then click Apply to create real Chrome folders and move the bookmarks in.
- **Manage** — delete a bookmark (✕), move a bookmark to another folder (📁), create a folder (＋ Folder), or delete a folder and its contents (🗑, in By-Folder view).
- Live search across titles and URLs; click a group header to collapse/expand.

## AI setup
1. Right-click the extension → **Options** (or chrome://extensions → Details → Extension options).
2. Paste an Anthropic API key, pick a model, Save.
3. Click **✨ AI Group** in the popup.

## Install (Developer Mode)
1. Unzip this folder somewhere permanent (don't delete it after installing).
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `bookmark-grouper` folder.
5. Pin the extension (puzzle-piece icon in the toolbar → pin) for quick access.

## Privacy
- The local grouping modes (Site/Folder/Topic) send nothing to any server. (Favicons are still fetched from Google, which reveals bookmark domains to Google — same as before.)
- **AI grouping is opt-in and off by default.** It only works once you add your own Anthropic API key. When used, it sends your bookmark **titles and URLs** to Anthropic (`api.anthropic.com`). No page contents are sent.

## Notes
- To tweak the built-in topic categories, edit the `TOPIC_RULES` array at the top of `popup.js`.
