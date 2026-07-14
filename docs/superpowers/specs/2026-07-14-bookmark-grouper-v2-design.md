# Bookmark Grouper v2 — Design Spec

Date: 2026-07-14
Status: Approved (brainstorming), pending implementation plan

## Goal

Extend the read-only Bookmark Grouper Chrome extension (MV3) with:

1. **AI grouping** — Claude clusters saved bookmarks into named groups; user reviews a preview and applies to create real Chrome folders.
2. **Manual CRUD** — delete bookmark, create folder, delete folder, move bookmark to folder.
3. Supporting fixes to the current code found during review.

Non-goals: syncing to a backend, tagging, cross-browser support, page-content scraping.

## Decisions (from brainstorming)

- **AI backend:** Claude API, user supplies their own Anthropic API key. Key stored in `chrome.storage.local`. Direct browser `fetch` to `api.anthropic.com`.
- **Apply mode:** Suggest → preview → user confirms → apply. Never auto-restructure.
- **Manual actions:** delete bookmark, create folder, delete folder, move bookmark — all four.
- **Settings:** dedicated `options.html` page (API key, model, editable topic rules).

## Architecture

### Files

| File | Responsibility |
|------|----------------|
| `manifest.json` | Add `host_permissions: ["https://api.anthropic.com/*"]`, add `options_page: "options.html"`. Keep `bookmarks`, `storage`. |
| `bookmarks.js` | Shared data layer. Promise-based wrappers over `chrome.bookmarks`. Flatten tree (keeping `id`, `parentId`, full folder path), list folders, create/move/remove/removeTree. Dedup helpers. |
| `ai.js` | `suggestGroups(bookmarks, {apiKey, model})` → `Promise<[{group, bookmarkIds}]>`. Builds the Claude request, parses/validates the JSON response. |
| `popup.html` / `popup.js` / `popup.css` | Bookmarks UI + AI Group button + preview panel + manual action controls. |
| `options.html` / `options.js` | API key, model selector, editable topic rules. Persists to `chrome.storage.local`. |

### Data layer (`bookmarks.js`)

`flattenBookmarks(tree)` returns items shaped:

```js
{ id, title, url, parentId, folder, folderPath }  // folderPath = ["Bookmarks Bar", "Dev", ...]
```

- Keeps `id` and `parentId` — required for delete/move/apply. (Current code drops these — the main review gap.)
- `folder` = immediate parent name (back-compat with existing "By Folder" mode).
- Filters out `chrome://` and non-URL nodes as today.

Wrappers (all return Promises, all check `chrome.runtime.lastError`):

- `listFolders()` → `[{id, title, path}]` for dropdowns / parent pickers.
- `createFolder(parentId, title)` → node.
- `moveBookmark(id, parentId)`.
- `removeBookmark(id)`.
- `removeFolderTree(id)`.
- `getTreeFlat()` → flattened list (used by popup on every re-render after a mutation).

### AI layer (`ai.js`)

`suggestGroups(bookmarks, {apiKey, model})`:

- Sends only `{id, title, url}` per bookmark — never page content.
- `fetch("https://api.anthropic.com/v1/messages", ...)` with headers:
  - `x-api-key: <key>`
  - `anthropic-version: <version>`
  - `anthropic-dangerous-direct-browser-access: true` (required for direct browser calls / CORS)
  - `content-type: application/json`
- Exact model id, endpoint shape, and `anthropic-version` value are taken from the `claude-api` skill at implementation time — not hardcoded from memory. Default model: latest Sonnet.
- Prompt asks Claude to return **only** a JSON array `[{ "group": "<name>", "bookmarkIds": ["<id>", ...] }]`. Response parsed and validated: every id must exist in the input set; unknown ids dropped; bookmarks not assigned fall into an "Ungrouped" bucket in the preview.
- Throws typed errors: `NO_KEY`, `AUTH` (401), `NETWORK`, `BAD_RESPONSE` (unparseable/invalid JSON).

## Flows

### AI grouping

1. User clicks **✨ AI Group**.
2. If no key in storage → inline notice linking to options page. Stop.
3. Send current bookmark list (respecting active search filter? — send full set; grouping is global) to `suggestGroups`.
4. If count is large, show a one-line token-cost warning before sending (threshold configurable, default 200).
5. Render **preview panel**: each proposed group with name + item count, editable name, per-group remove, per-item remove. An "Ungrouped" bucket for leftovers.
6. **[Apply]**:
   - Ensure a parent folder exists (default "AI Groups" under Bookmarks Bar; created if missing).
   - For each group: `createFolder(parent, name)` then `moveBookmark(id, folderId)` for its items.
   - Show progress; on completion re-fetch tree + re-render.
7. **[Cancel]** discards the preview, no tree changes.
8. Errors surface inline in the preview panel; no partial apply on failure mid-batch is acceptable but each move is independent — report which succeeded.

### Manual CRUD

- **Delete bookmark** — ✕ button per item → confirm → `removeBookmark(id)` → re-render. Offer transient Undo (recreate from stashed `{title, url, parentId}`).
- **Create folder** — **＋ Folder** control → name input + parent dropdown (`listFolders`) → `createFolder`.
- **Delete folder** — ✕ on folder headers (visible in "By Folder" mode) → confirm showing item count → `removeFolderTree(id)`. Warned as **not undoable**.
- **Move bookmark** — per-item folder dropdown (`listFolders`) → `moveBookmark(id, parentId)` → re-render.

## Error handling

- All `chrome.bookmarks` wrappers check `chrome.runtime.lastError` and reject.
- Every destructive action (delete bookmark, delete folder, apply) requires a confirm step.
- Transient **Undo** for single-bookmark delete and for AI apply (stash moved item ids + prior parentIds). Folder-tree delete is explicitly non-undoable and labeled so.
- AI errors map to friendly inline messages by type.
- Loading / empty / error states in the popup (currently only empty exists).

## Review fixes folded in

- Keep `node.id` / `parentId` in flatten (blocker for all mutations).
- `chrome.runtime.lastError` handling everywhere.
- Dedup bookmarks by URL for display counts (keep first occurrence; note dupes still individually deletable).
- Loading state on initial tree fetch.
- README updated: AI mode sends titles + URLs to Anthropic, opt-in via user key, off by default; local modes still send nothing (except existing google favicon fetch, which is documented).

## Testing

- **Unit (with a mock `chrome.bookmarks`):** flatten/dedup/folder-path logic in `bookmarks.js`, and `ai.js` response parsing/validation (feed canned JSON, malformed JSON, unknown ids, unassigned bookmarks).
- **Manual checklist:** load unpacked, verify each CRUD action, AI preview→apply, undo, error paths (bad key, offline). UI/`chrome.*` integration is manual.

## Open items

- None blocking. Token-cost warning threshold and default parent folder name are tunable defaults.
