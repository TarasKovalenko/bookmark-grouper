# Bookmark Grouper v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add AI-suggested bookmark grouping (Claude API), plus manual create-folder / delete-bookmark / delete-folder / move-bookmark, to the existing read-only Bookmark Grouper Chrome extension.

**Architecture:** Manifest V3 popup extension, vanilla JS, no build step, no npm. A shared `bookmarks.js` data layer wraps `chrome.bookmarks` in Promises and keeps node IDs. `ai.js` calls Claude via raw `fetch`. `popup.js` gains a preview/apply flow and per-item action controls. `options.html`/`options.js` hold the API key, model, and topic rules in `chrome.storage.local`.

**Tech Stack:** Chrome Extensions MV3, vanilla ES modules loaded as classic scripts (no bundler), `chrome.bookmarks`, `chrome.storage.local`, Claude Messages API over `fetch`.

## Global Constraints

- No build step, no npm, no external runtime dependencies — plain files loaded by the browser.
- All files are classic scripts (no `import`/`export`); shared code attaches to `window` (e.g. `window.BG = {...}`) OR is loaded via ordered `<script>` tags. Use ordered `<script>` tags — simplest for MV3 popups.
- Claude API: endpoint `https://api.anthropic.com/v1/messages`; headers `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`, `anthropic-dangerous-direct-browser-access: true`. Default model string `claude-opus-4-8` (exact, no date suffix). `max_tokens: 4096`.
- Manifest permissions: `["bookmarks", "storage"]`; add `host_permissions: ["https://api.anthropic.com/*"]`; add `options_page: "options.html"`.
- Every destructive action (delete bookmark, delete folder, apply AI grouping) requires a confirm step.
- All user-supplied strings rendered into the DOM go through the existing `escapeHtml()` — never string-concat into `innerHTML` without it.
- Default AI parent folder name: `"AI Groups"`. Token-cost warning threshold: 200 bookmarks.

---

### Task 1: Manifest — permissions, options page, host permission

**Files:**
- Modify: `manifest.json`

**Interfaces:**
- Consumes: nothing.
- Produces: an `options_page` entry that Task 8 fills; `host_permissions` that Task 5 relies on for the API call.

- [ ] **Step 1: Update manifest.json**

Replace the file contents with:

```json
{
  "manifest_version": 3,
  "name": "Bookmark Grouper",
  "version": "2.0.0",
  "description": "View, group (by domain, folder, topic, or AI), and manage your saved bookmarks — with instant search.",
  "permissions": ["bookmarks", "storage"],
  "host_permissions": ["https://api.anthropic.com/*"],
  "options_page": "options.html",
  "action": {
    "default_popup": "popup.html",
    "default_title": "Bookmark Grouper"
  },
  "icons": {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```

- [ ] **Step 2: Verify it loads**

Load unpacked at `chrome://extensions` (Developer mode on → Load unpacked → select the folder). Expected: no manifest errors; "Options" appears in the extension's right-click / details menu. (Options page is empty until Task 8 — that's fine.)

- [ ] **Step 3: Commit**

```bash
git add manifest.json
git commit -m "Add host permission + options page to manifest"
```

---

### Task 2: Data layer `bookmarks.js` — flatten keeps IDs, dedup, folder list

**Files:**
- Create: `bookmarks.js`
- Create: `test/bookmarks.test.html` (mock-`chrome` in-browser test harness)

**Interfaces:**
- Consumes: `chrome.bookmarks` (mocked in tests).
- Produces (all on `window.BG`):
  - `BG.flattenBookmarks(tree)` → `Array<{id, title, url, parentId, folder, folderPath}>` (filters non-URL nodes and `chrome://` URLs).
  - `BG.dedupeByUrl(items)` → same array with only the first occurrence of each URL kept.
  - `BG.listFolders(tree)` → `Array<{id, title, path}>` (every folder node except the hidden root; `path` is `"A / B / C"`).

- [ ] **Step 1: Write the failing test**

Create `test/bookmarks.test.html`:

```html
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>bookmarks.js tests</title></head>
<body>
<pre id="out"></pre>
<script src="../bookmarks.js"></script>
<script>
const out = document.getElementById("out");
let pass = 0, fail = 0;
function eq(actual, expected, name) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { pass++; out.textContent += `PASS ${name}\n`; }
  else { fail++; out.textContent += `FAIL ${name}\n  expected ${e}\n  got      ${a}\n`; }
}

const tree = [{
  id: "0", title: "", children: [
    { id: "1", title: "Bookmarks Bar", children: [
      { id: "10", title: "GitHub", url: "https://github.com/x" },
      { id: "11", title: "Dupe", url: "https://github.com/x" },
      { id: "12", title: "Dev", children: [
        { id: "120", title: "MDN", url: "https://developer.mozilla.org" },
        { id: "121", title: "Chrome internal", url: "chrome://settings" }
      ]}
    ]}
  ]
}];

const flat = BG.flattenBookmarks(tree);
eq(flat.map(b => b.id), ["10", "11", "120"], "flatten keeps ids, drops chrome:// and folders");
eq(flat.find(b => b.id === "120").folderPath, ["Bookmarks Bar", "Dev"], "folderPath is full chain");
eq(flat.find(b => b.id === "120").parentId, "12", "parentId preserved");
eq(flat.find(b => b.id === "10").folder, "Bookmarks Bar", "folder is immediate parent name");

eq(BG.dedupeByUrl(flat).map(b => b.id), ["10", "120"], "dedupe keeps first of duplicate url");

eq(BG.listFolders(tree).map(f => f.path),
   ["Bookmarks Bar", "Bookmarks Bar / Dev"], "listFolders returns non-root folders with path");

out.textContent += `\n${pass} passed, ${fail} failed\n`;
</script>
</body></html>
```

- [ ] **Step 2: Run it to verify it fails**

Open `test/bookmarks.test.html` in Chrome via `file://`. Expected: page errors / all FAIL because `bookmarks.js` doesn't define `BG` yet.

- [ ] **Step 3: Write `bookmarks.js`**

```js
// Shared bookmark data layer. Attaches helpers to window.BG.
(function () {
  const BG = (window.BG = window.BG || {});

  function flattenBookmarks(nodes, folderPath = []) {
    let results = [];
    for (const node of nodes) {
      if (node.url) {
        if (node.url.startsWith("chrome://")) continue;
        results.push({
          id: node.id,
          title: node.title || node.url,
          url: node.url,
          parentId: node.parentId != null ? node.parentId : null,
          folder: folderPath.length ? folderPath[folderPath.length - 1] : "Bookmarks",
          folderPath: folderPath.slice(),
        });
      } else if (node.children) {
        const nextPath = node.title ? [...folderPath, node.title] : folderPath;
        // chrome.bookmarks does not set parentId on children in getTree; derive it.
        for (const child of node.children) {
          if (child.parentId == null) child.parentId = node.id;
        }
        results = results.concat(flattenBookmarks(node.children, nextPath));
      }
    }
    return results;
  }

  function dedupeByUrl(items) {
    const seen = new Set();
    const out = [];
    for (const b of items) {
      if (seen.has(b.url)) continue;
      seen.add(b.url);
      out.push(b);
    }
    return out;
  }

  function listFolders(nodes, path = []) {
    let out = [];
    for (const node of nodes) {
      if (node.children) {
        if (node.title) {
          const p = [...path, node.title];
          out.push({ id: node.id, title: node.title, path: p.join(" / ") });
          out = out.concat(listFolders(node.children, p));
        } else {
          out = out.concat(listFolders(node.children, path));
        }
      }
    }
    return out;
  }

  BG.flattenBookmarks = flattenBookmarks;
  BG.dedupeByUrl = dedupeByUrl;
  BG.listFolders = listFolders;
})();
```

- [ ] **Step 4: Run tests to verify they pass**

Reload `test/bookmarks.test.html`. Expected: `6 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add bookmarks.js test/bookmarks.test.html
git commit -m "Add bookmarks.js data layer with id-preserving flatten, dedup, listFolders"
```

---

### Task 3: Data layer `bookmarks.js` — Promise-wrapped mutation helpers

**Files:**
- Modify: `bookmarks.js`
- Modify: `test/bookmarks.test.html`

**Interfaces:**
- Consumes: `chrome.bookmarks.create/move/remove/removeTree/getTree` (callback style, mocked in tests).
- Produces (on `window.BG`):
  - `BG.getTreeFlat()` → `Promise<Array<item>>` (flatten + dedup of `chrome.bookmarks.getTree`).
  - `BG.createFolder(parentId, title)` → `Promise<node>`.
  - `BG.moveBookmark(id, parentId)` → `Promise<node>`.
  - `BG.removeBookmark(id)` → `Promise<void>`.
  - `BG.removeFolderTree(id)` → `Promise<void>`.
  - Each rejects with `chrome.runtime.lastError` when set.

- [ ] **Step 1: Write the failing test**

Append before the summary line in `test/bookmarks.test.html`, inside a new `<script>`:

```html
<script>
(async function () {
  const out = document.getElementById("out");
  let pass = 0, fail = 0;
  function ok(cond, name) {
    if (cond) { pass++; out.textContent += `PASS ${name}\n`; }
    else { fail++; out.textContent += `FAIL ${name}\n`; }
  }

  const calls = [];
  window.chrome = {
    runtime: { lastError: null },
    bookmarks: {
      create: (o, cb) => { calls.push(["create", o]); cb({ id: "new", ...o }); },
      move: (id, o, cb) => { calls.push(["move", id, o]); cb({ id, ...o }); },
      remove: (id, cb) => { calls.push(["remove", id]); cb(); },
      removeTree: (id, cb) => { calls.push(["removeTree", id]); cb(); },
    },
  };

  const folder = await BG.createFolder("1", "AI Groups");
  ok(folder.id === "new" && folder.title === "AI Groups", "createFolder resolves node");
  ok(JSON.stringify(calls[0]) === JSON.stringify(["create", { parentId: "1", title: "AI Groups" }]), "createFolder args");

  await BG.moveBookmark("10", "new");
  ok(JSON.stringify(calls[1]) === JSON.stringify(["move", "10", { parentId: "new" }]), "moveBookmark args");

  await BG.removeBookmark("10");
  ok(calls[2][0] === "remove" && calls[2][1] === "10", "removeBookmark args");

  await BG.removeFolderTree("12");
  ok(calls[3][0] === "removeTree" && calls[3][1] === "12", "removeFolderTree args");

  // error path
  window.chrome.runtime.lastError = { message: "boom" };
  let rejected = false;
  try { await BG.removeBookmark("x"); } catch (e) { rejected = e.message === "boom"; }
  window.chrome.runtime.lastError = null;
  ok(rejected, "rejects on chrome.runtime.lastError");

  out.textContent += `\n[mutations] ${pass} passed, ${fail} failed\n`;
})();
</script>
```

- [ ] **Step 2: Run it to verify it fails**

Open `test/bookmarks.test.html`. Expected: the `[mutations]` block reports FAILs (helpers undefined).

- [ ] **Step 3: Add the helpers to `bookmarks.js`**

Insert inside the IIFE, before the `BG.flattenBookmarks = ...` assignments:

```js
  function callbackToPromise(fn) {
    return new Promise((resolve, reject) => {
      fn((result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(result);
        }
      });
    });
  }

  function getTreeFlat() {
    return callbackToPromise((cb) => chrome.bookmarks.getTree(cb))
      .then((tree) => dedupeByUrl(flattenBookmarks(tree)));
  }
  function getTreeRaw() {
    return callbackToPromise((cb) => chrome.bookmarks.getTree(cb));
  }
  function createFolder(parentId, title) {
    return callbackToPromise((cb) => chrome.bookmarks.create({ parentId, title }, cb));
  }
  function moveBookmark(id, parentId) {
    return callbackToPromise((cb) => chrome.bookmarks.move(id, { parentId }, cb));
  }
  function removeBookmark(id) {
    return callbackToPromise((cb) => chrome.bookmarks.remove(id, cb));
  }
  function removeFolderTree(id) {
    return callbackToPromise((cb) => chrome.bookmarks.removeTree(id, cb));
  }
```

Then add to the exports block:

```js
  BG.getTreeFlat = getTreeFlat;
  BG.getTreeRaw = getTreeRaw;
  BG.createFolder = createFolder;
  BG.moveBookmark = moveBookmark;
  BG.removeBookmark = removeBookmark;
  BG.removeFolderTree = removeFolderTree;
```

- [ ] **Step 4: Run tests to verify they pass**

Reload `test/bookmarks.test.html`. Expected: both blocks pass (`6 passed` and `[mutations] 6 passed`).

- [ ] **Step 5: Commit**

```bash
git add bookmarks.js test/bookmarks.test.html
git commit -m "Add Promise-wrapped chrome.bookmarks mutation helpers with lastError handling"
```

---

### Task 4: Settings module `settings.js` — storage-backed config

**Files:**
- Create: `settings.js`
- Modify: `test/bookmarks.test.html` (reuse harness; add a settings block) OR create `test/settings.test.html`. Use a new file `test/settings.test.html`.
- Create: `test/settings.test.html`

**Interfaces:**
- Consumes: `chrome.storage.local` (mocked in tests).
- Produces (on `window.BG`):
  - `BG.DEFAULT_SETTINGS` = `{ apiKey: "", model: "claude-opus-4-8", parentFolderName: "AI Groups", warnThreshold: 200 }`.
  - `BG.loadSettings()` → `Promise<settings>` (defaults merged over stored values).
  - `BG.saveSettings(partial)` → `Promise<void>` (merges into stored settings).

- [ ] **Step 1: Write the failing test**

Create `test/settings.test.html`:

```html
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>settings.js tests</title></head>
<body><pre id="out"></pre>
<script src="../settings.js"></script>
<script>
(async function () {
  const out = document.getElementById("out");
  let pass = 0, fail = 0;
  const ok = (c, n) => { if (c) { pass++; out.textContent += `PASS ${n}\n`; } else { fail++; out.textContent += `FAIL ${n}\n`; } };

  let store = {};
  window.chrome = {
    runtime: { lastError: null },
    storage: { local: {
      get: (defaults, cb) => cb(Object.assign({}, defaults, store)),
      set: (obj, cb) => { Object.assign(store, obj); cb(); },
    }},
  };

  const s1 = await BG.loadSettings();
  ok(s1.model === "claude-opus-4-8" && s1.apiKey === "" && s1.warnThreshold === 200, "defaults returned");

  await BG.saveSettings({ apiKey: "sk-test", model: "claude-opus-4-8" });
  const s2 = await BG.loadSettings();
  ok(s2.apiKey === "sk-test", "saved apiKey persists");
  ok(s2.parentFolderName === "AI Groups", "unset field falls back to default");

  out.textContent += `\n${pass} passed, ${fail} failed\n`;
})();
</script>
</body></html>
```

- [ ] **Step 2: Run it to verify it fails**

Open `test/settings.test.html`. Expected: FAILs — `settings.js` empty/missing.

- [ ] **Step 3: Write `settings.js`**

```js
(function () {
  const BG = (window.BG = window.BG || {});

  const DEFAULT_SETTINGS = {
    apiKey: "",
    model: "claude-opus-4-8",
    parentFolderName: "AI Groups",
    warnThreshold: 200,
  };

  function loadSettings() {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(DEFAULT_SETTINGS, (result) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(result);
      });
    });
  }

  function saveSettings(partial) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(partial, () => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    });
  }

  BG.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
  BG.loadSettings = loadSettings;
  BG.saveSettings = saveSettings;
})();
```

- [ ] **Step 4: Run tests to verify they pass**

Reload `test/settings.test.html`. Expected: `3 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add settings.js test/settings.test.html
git commit -m "Add settings.js storage-backed config module"
```

---

### Task 5: AI module `ai.js` — build request + parse/validate response

**Files:**
- Create: `ai.js`
- Create: `test/ai.test.html`

**Interfaces:**
- Consumes: `BG` settings shape (`apiKey`, `model`), global `fetch` (mocked in tests).
- Produces (on `window.BG`):
  - `BG.AI_ERRORS` = `{ NO_KEY: "NO_KEY", AUTH: "AUTH", NETWORK: "NETWORK", BAD_RESPONSE: "BAD_RESPONSE" }`.
  - `BG.buildGroupRequest(bookmarks, {model})` → request body object (pure; testable without network). Sends only `{id, title, url}` per bookmark; uses `output_config.format` json_schema; `max_tokens: 4096`.
  - `BG.parseGroupResponse(apiJson, bookmarks)` → `Array<{group, bookmarkIds}>`. Validates: every id must exist in the input set; unknown ids dropped; any input bookmark not placed in a group is collected into a final `{group:"Ungrouped", bookmarkIds:[...]}` entry (omitted if empty). Throws `Error(BG.AI_ERRORS.BAD_RESPONSE)` if the model text is not parseable JSON or not an array.
  - `BG.suggestGroups(bookmarks, settings)` → `Promise<Array<{group, bookmarkIds}>>` (does the `fetch`; maps HTTP 401 → `AUTH`, network failure → `NETWORK`, missing key → `NO_KEY`).

- [ ] **Step 1: Write the failing test**

Create `test/ai.test.html`:

```html
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>ai.js tests</title></head>
<body><pre id="out"></pre>
<script src="../ai.js"></script>
<script>
(async function () {
  const out = document.getElementById("out");
  let pass = 0, fail = 0;
  const ok = (c, n) => { if (c) { pass++; out.textContent += `PASS ${n}\n`; } else { fail++; out.textContent += `FAIL ${n}\n`; } };

  const bms = [
    { id: "1", title: "GitHub", url: "https://github.com" },
    { id: "2", title: "MDN", url: "https://developer.mozilla.org" },
    { id: "3", title: "YouTube", url: "https://youtube.com" },
  ];

  const req = BG.buildGroupRequest(bms, { model: "claude-opus-4-8" });
  ok(req.model === "claude-opus-4-8", "request uses model");
  ok(req.max_tokens === 4096, "request sets max_tokens");
  ok(req.output_config && req.output_config.format.type === "json_schema", "request uses json_schema output");
  ok(JSON.stringify(req).indexOf("developer.mozilla.org") !== -1, "request includes urls");

  // parse: well-formed
  const apiJson = { content: [{ type: "text", text: JSON.stringify({
    groups: [
      { group: "Dev", bookmarkIds: ["1", "2"] },
      { group: "Video", bookmarkIds: ["3", "999"] },  // 999 unknown -> dropped
    ]
  }) }] };
  const groups = BG.parseGroupResponse(apiJson, bms);
  ok(JSON.stringify(groups) === JSON.stringify([
    { group: "Dev", bookmarkIds: ["1", "2"] },
    { group: "Video", bookmarkIds: ["3"] },
  ]), "parse drops unknown ids, keeps valid");

  // parse: leftover -> Ungrouped
  const apiJson2 = { content: [{ type: "text", text: JSON.stringify({
    groups: [{ group: "Dev", bookmarkIds: ["1"] }]
  }) }] };
  const g2 = BG.parseGroupResponse(apiJson2, bms);
  ok(g2[g2.length - 1].group === "Ungrouped" &&
     JSON.stringify(g2[g2.length - 1].bookmarkIds) === JSON.stringify(["2", "3"]),
     "parse collects leftovers into Ungrouped");

  // parse: bad json
  let threw = false;
  try { BG.parseGroupResponse({ content: [{ type: "text", text: "not json" }] }, bms); }
  catch (e) { threw = e.message === BG.AI_ERRORS.BAD_RESPONSE; }
  ok(threw, "parse throws BAD_RESPONSE on non-json");

  // suggestGroups: no key
  let noKey = false;
  try { await BG.suggestGroups(bms, { apiKey: "", model: "claude-opus-4-8" }); }
  catch (e) { noKey = e.message === BG.AI_ERRORS.NO_KEY; }
  ok(noKey, "suggestGroups throws NO_KEY when key missing");

  // suggestGroups: 401 -> AUTH
  window.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  let auth = false;
  try { await BG.suggestGroups(bms, { apiKey: "sk", model: "claude-opus-4-8" }); }
  catch (e) { auth = e.message === BG.AI_ERRORS.AUTH; }
  ok(auth, "suggestGroups maps 401 to AUTH");

  // suggestGroups: happy path
  window.fetch = async () => ({ ok: true, status: 200, json: async () => apiJson });
  const g3 = await BG.suggestGroups(bms, { apiKey: "sk", model: "claude-opus-4-8" });
  ok(g3[0].group === "Dev", "suggestGroups returns parsed groups on 200");

  out.textContent += `\n${pass} passed, ${fail} failed\n`;
})();
</script>
</body></html>
```

- [ ] **Step 2: Run it to verify it fails**

Open `test/ai.test.html`. Expected: FAILs — `ai.js` missing.

- [ ] **Step 3: Write `ai.js`**

```js
(function () {
  const BG = (window.BG = window.BG || {});

  const AI_ERRORS = { NO_KEY: "NO_KEY", AUTH: "AUTH", NETWORK: "NETWORK", BAD_RESPONSE: "BAD_RESPONSE" };
  const ENDPOINT = "https://api.anthropic.com/v1/messages";

  const GROUP_SCHEMA = {
    type: "object",
    properties: {
      groups: {
        type: "array",
        items: {
          type: "object",
          properties: {
            group: { type: "string" },
            bookmarkIds: { type: "array", items: { type: "string" } },
          },
          required: ["group", "bookmarkIds"],
          additionalProperties: false,
        },
      },
    },
    required: ["groups"],
    additionalProperties: false,
  };

  function buildGroupRequest(bookmarks, { model }) {
    const list = bookmarks.map((b) => ({ id: b.id, title: b.title, url: b.url }));
    const prompt =
      "Group these browser bookmarks into a small number of clearly-named, useful " +
      "categories. Assign every bookmark to exactly one group. Return only the JSON " +
      "object described by the schema. Bookmarks:\n" + JSON.stringify(list);
    return {
      model,
      max_tokens: 4096,
      output_config: { format: { type: "json_schema", schema: GROUP_SCHEMA } },
      messages: [{ role: "user", content: prompt }],
    };
  }

  function parseGroupResponse(apiJson, bookmarks) {
    const textBlock = (apiJson.content || []).find((b) => b.type === "text");
    let parsed;
    try {
      parsed = JSON.parse(textBlock ? textBlock.text : "");
    } catch (e) {
      throw new Error(AI_ERRORS.BAD_RESPONSE);
    }
    const rawGroups = parsed && Array.isArray(parsed.groups) ? parsed.groups : null;
    if (!rawGroups) throw new Error(AI_ERRORS.BAD_RESPONSE);

    const validIds = new Set(bookmarks.map((b) => b.id));
    const placed = new Set();
    const groups = [];
    for (const g of rawGroups) {
      if (!g || typeof g.group !== "string" || !Array.isArray(g.bookmarkIds)) continue;
      const ids = g.bookmarkIds.filter((id) => validIds.has(id) && !placed.has(id));
      ids.forEach((id) => placed.add(id));
      if (ids.length) groups.push({ group: g.group, bookmarkIds: ids });
    }
    const leftover = bookmarks.map((b) => b.id).filter((id) => !placed.has(id));
    if (leftover.length) groups.push({ group: "Ungrouped", bookmarkIds: leftover });
    return groups;
  }

  async function suggestGroups(bookmarks, settings) {
    if (!settings.apiKey) throw new Error(AI_ERRORS.NO_KEY);
    const body = buildGroupRequest(bookmarks, { model: settings.model });
    let resp;
    try {
      resp = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": settings.apiKey,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error(AI_ERRORS.NETWORK);
    }
    if (resp.status === 401 || resp.status === 403) throw new Error(AI_ERRORS.AUTH);
    if (!resp.ok) throw new Error(AI_ERRORS.NETWORK);
    const json = await resp.json();
    return parseGroupResponse(json, bookmarks);
  }

  BG.AI_ERRORS = AI_ERRORS;
  BG.buildGroupRequest = buildGroupRequest;
  BG.parseGroupResponse = parseGroupResponse;
  BG.suggestGroups = suggestGroups;
})();
```

- [ ] **Step 4: Run tests to verify they pass**

Reload `test/ai.test.html`. Expected: `9 passed, 0 failed`.

- [ ] **Step 5: Commit**

```bash
git add ai.js test/ai.test.html
git commit -m "Add ai.js: Claude request builder, response parser/validator, suggestGroups"
```

---

### Task 6: Options page

**Files:**
- Create: `options.html`
- Create: `options.js`

**Interfaces:**
- Consumes: `BG.loadSettings`, `BG.saveSettings`, `BG.DEFAULT_SETTINGS` (Task 4).
- Produces: persisted `apiKey` / `model` in `chrome.storage.local` that Tasks 5 & 7 read.

- [ ] **Step 1: Create `options.html`**

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Bookmark Grouper — Settings</title>
<style>
  body { font: 14px system-ui, sans-serif; max-width: 520px; margin: 32px auto; padding: 0 16px; }
  h1 { font-size: 18px; }
  label { display: block; margin: 16px 0 4px; font-weight: 600; }
  input[type=text], input[type=password], select { width: 100%; padding: 8px; box-sizing: border-box; }
  .hint { color: #666; font-size: 12px; margin-top: 4px; }
  button { margin-top: 20px; padding: 8px 16px; }
  #status { margin-left: 12px; color: #137333; }
</style>
</head>
<body>
  <h1>Bookmark Grouper — Settings</h1>
  <label for="apiKey">Anthropic API key</label>
  <input id="apiKey" type="password" autocomplete="off" placeholder="sk-ant-..." />
  <div class="hint">Stored locally in this browser. AI grouping sends bookmark titles and URLs to Anthropic. Leave blank to disable AI grouping.</div>

  <label for="model">Model</label>
  <select id="model">
    <option value="claude-opus-4-8">Claude Opus 4.8 (best quality)</option>
    <option value="claude-sonnet-5">Claude Sonnet 5 (cheaper)</option>
    <option value="claude-haiku-4-5">Claude Haiku 4.5 (fastest/cheapest)</option>
  </select>

  <label for="parentFolderName">AI groups parent folder</label>
  <input id="parentFolderName" type="text" />

  <div><button id="save">Save</button><span id="status"></span></div>

  <script src="settings.js"></script>
  <script src="options.js"></script>
</body>
</html>
```

- [ ] **Step 2: Create `options.js`**

```js
async function init() {
  const s = await BG.loadSettings();
  document.getElementById("apiKey").value = s.apiKey;
  document.getElementById("model").value = s.model;
  document.getElementById("parentFolderName").value = s.parentFolderName;

  document.getElementById("save").addEventListener("click", async () => {
    await BG.saveSettings({
      apiKey: document.getElementById("apiKey").value.trim(),
      model: document.getElementById("model").value,
      parentFolderName: document.getElementById("parentFolderName").value.trim() || "AI Groups",
    });
    const status = document.getElementById("status");
    status.textContent = "Saved.";
    setTimeout(() => (status.textContent = ""), 1500);
  });
}
document.addEventListener("DOMContentLoaded", init);
```

- [ ] **Step 3: Verify manually**

Reload the extension, open Options. Enter a key, pick a model, Save. Reopen Options — values persist. Expected: fields repopulate from storage.

- [ ] **Step 4: Commit**

```bash
git add options.html options.js
git commit -m "Add options page for API key, model, and AI parent folder"
```

---

### Task 7: Popup — wire in new scripts, loading/error state, ID-aware render

**Files:**
- Modify: `popup.html`
- Modify: `popup.js`
- Modify: `popup.css`

**Interfaces:**
- Consumes: `BG.getTreeFlat`, `BG.listFolders`, `BG.getTreeRaw` (Tasks 2–3), `BG.loadSettings` (Task 4).
- Produces: `ALL_BOOKMARKS` now carries `id`/`parentId`; a shared `refresh()` that re-fetches the tree and re-renders (Tasks 8–9 call it after mutations); a `showError(msg)` helper.

- [ ] **Step 1: Load the new scripts in `popup.html`**

Replace the single `<script src="popup.js">` line with, in this order (before `</body>`):

```html
  <script src="bookmarks.js"></script>
  <script src="settings.js"></script>
  <script src="ai.js"></script>
  <script src="popup.js"></script>
```

Add, just after the opening `<div class="controls">` toggle block, an AI button and status/preview containers inside `.controls` (after the `#groupToggle` div):

```html
      <button id="aiGroupBtn" class="ai-btn">✨ AI Group</button>
```

And after the `#empty` div, before `</div>` closing `.app`:

```html
    <div id="notice" class="notice hidden"></div>
    <div id="aiPreview" class="ai-preview hidden"></div>
```

- [ ] **Step 2: Update `popup.js` init/render to use the data layer and keep IDs**

Replace the `init()` function and the top-level `chrome.bookmarks.getTree` usage. New `init()` and helpers:

```js
async function refresh() {
  try {
    ALL_BOOKMARKS = await BG.getTreeFlat();
  } catch (e) {
    showError("Couldn't load bookmarks: " + e.message);
    return;
  }
  render();
}

function showError(msg) {
  const el = document.getElementById("notice");
  el.textContent = msg;
  el.classList.remove("hidden");
  el.classList.add("error");
}

function clearNotice() {
  const el = document.getElementById("notice");
  el.textContent = "";
  el.classList.add("hidden");
  el.classList.remove("error");
}

function init() {
  const list = document.getElementById("list");
  list.textContent = "Loading…";
  refresh();

  document.getElementById("search").addEventListener("input", render);

  document.getElementById("groupToggle").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mode]");
    if (!btn) return;
    currentMode = btn.dataset.mode;
    collapsedGroups.clear();
    document
      .querySelectorAll("#groupToggle button")
      .forEach((b) => b.classList.toggle("active", b === btn));
    render();
  });
}

document.addEventListener("DOMContentLoaded", init);
```

Delete the old `init()` (the one calling `chrome.bookmarks.getTree` and adding the two listeners) and the trailing `document.addEventListener("DOMContentLoaded", init);` so only the new ones remain. The `TOPIC_RULES`, `classifyTopic`, `getDomain`, `faviconUrl`, `groupBookmarks`, `escapeHtml`, and `render` functions stay. Delete the now-unused local `flattenBookmarks` in popup.js (it lives in `bookmarks.js` now).

- [ ] **Step 3: Add styles to `popup.css`**

Append:

```css
.ai-btn { margin-top: 8px; width: 100%; padding: 8px; cursor: pointer; }
.notice { margin: 8px 0; padding: 8px; border-radius: 4px; font-size: 13px; }
.notice.error { background: #fce8e6; color: #c5221f; }
.ai-preview { margin: 8px 0; }
.ai-preview.hidden, .notice.hidden { display: none; }
.item-actions { margin-left: auto; display: flex; gap: 4px; }
.icon-btn { border: none; background: transparent; cursor: pointer; font-size: 13px; opacity: 0.6; }
.icon-btn:hover { opacity: 1; }
```

- [ ] **Step 4: Verify manually**

Reload extension, open popup. Expected: bookmarks load and render as before (By Site/Folder/Topic still work, search works). The ✨ AI Group button appears but does nothing yet.

- [ ] **Step 5: Commit**

```bash
git add popup.html popup.js popup.css
git commit -m "Wire data/settings/ai scripts into popup; add refresh/error state; keep node IDs"
```

---

### Task 8: Popup — manual CRUD (delete bookmark, move, create folder, delete folder)

**Files:**
- Modify: `popup.js`
- Modify: `popup.html`

**Interfaces:**
- Consumes: `BG.removeBookmark`, `BG.moveBookmark`, `BG.createFolder`, `BG.removeFolderTree`, `BG.listFolders`, `BG.getTreeRaw`, `refresh()` (Task 7).
- Produces: per-item ✕ and move controls; a "＋ Folder" control; folder-header ✕ in By-Folder mode.

- [ ] **Step 1: Add the "＋ Folder" control to `popup.html`**

After the `#aiGroupBtn` button:

```html
      <button id="newFolderBtn" class="ai-btn">＋ Folder</button>
```

- [ ] **Step 2: Add per-item action controls in `render()`**

In `popup.js`, inside the `for (const b of groupItems)` loop in `render()`, the item is built as an `<a>`. Change it so the row is a container with the link plus action buttons. Replace the anchor-construction block with:

```js
      const row = document.createElement("div");
      row.className = "item";

      const a = document.createElement("a");
      a.className = "item-link";
      a.href = b.url;
      a.target = "_blank";
      a.title = b.url;
      a.innerHTML = `
        <img class="favicon" src="${faviconUrl(b.url)}" alt="" />
        <span class="title">${escapeHtml(b.title)}</span>
      `;

      const actions = document.createElement("div");
      actions.className = "item-actions";

      const moveBtn = document.createElement("button");
      moveBtn.className = "icon-btn";
      moveBtn.textContent = "📁";
      moveBtn.title = "Move to folder";
      moveBtn.addEventListener("click", (e) => { e.preventDefault(); moveBookmarkFlow(b); });

      const delBtn = document.createElement("button");
      delBtn.className = "icon-btn";
      delBtn.textContent = "✕";
      delBtn.title = "Delete bookmark";
      delBtn.addEventListener("click", (e) => { e.preventDefault(); deleteBookmarkFlow(b); });

      actions.appendChild(moveBtn);
      actions.appendChild(delBtn);
      row.appendChild(a);
      row.appendChild(actions);
      itemsEl.appendChild(row);
```

(Remove the old `a`-append lines for this loop.)

- [ ] **Step 3: Add the CRUD flow functions to `popup.js`**

```js
async function deleteBookmarkFlow(b) {
  if (!confirm(`Delete bookmark "${b.title}"?`)) return;
  try {
    await BG.removeBookmark(b.id);
    await refresh();
  } catch (e) {
    showError("Delete failed: " + e.message);
  }
}

async function moveBookmarkFlow(b) {
  const tree = await BG.getTreeRaw();
  const folders = BG.listFolders(tree);
  const menu = folders.map((f, i) => `${i + 1}. ${f.path}`).join("\n");
  const answer = prompt(`Move "${b.title}" to which folder? Enter a number:\n\n${menu}`);
  if (answer == null) return;
  const idx = parseInt(answer, 10) - 1;
  if (isNaN(idx) || idx < 0 || idx >= folders.length) { showError("Invalid folder number."); return; }
  try {
    await BG.moveBookmark(b.id, folders[idx].id);
    await refresh();
  } catch (e) {
    showError("Move failed: " + e.message);
  }
}

async function newFolderFlow() {
  const tree = await BG.getTreeRaw();
  const folders = BG.listFolders(tree);
  const menu = folders.map((f, i) => `${i + 1}. ${f.path}`).join("\n");
  const parentAns = prompt(`Create a folder inside which parent? Enter a number:\n\n${menu}`);
  if (parentAns == null) return;
  const idx = parseInt(parentAns, 10) - 1;
  if (isNaN(idx) || idx < 0 || idx >= folders.length) { showError("Invalid folder number."); return; }
  const name = prompt("New folder name:");
  if (!name) return;
  try {
    await BG.createFolder(folders[idx].id, name.trim());
    await refresh();
  } catch (e) {
    showError("Create folder failed: " + e.message);
  }
}

async function deleteFolderFlow(folderId, folderName, count) {
  if (!confirm(`Delete folder "${folderName}" and its ${count} item(s)? This cannot be undone.`)) return;
  try {
    await BG.removeFolderTree(folderId);
    await refresh();
  } catch (e) {
    showError("Delete folder failed: " + e.message);
  }
}
```

- [ ] **Step 4: Add folder-header delete button in By-Folder mode**

In `render()`, where the group `headerEl.innerHTML` is set, after building the header, add a delete button when `currentMode === "folder"`. Folders are keyed by name in the current grouping, so resolve the folder node id from the group's first item's `parentId`. Insert after the `headerEl.addEventListener("click", ...)` block:

```js
    if (currentMode === "folder") {
      const folderId = groupItems[0].parentId;
      const delFolderBtn = document.createElement("button");
      delFolderBtn.className = "icon-btn";
      delFolderBtn.textContent = "🗑";
      delFolderBtn.title = "Delete folder";
      delFolderBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteFolderFlow(folderId, groupName, groupItems.length);
      });
      headerEl.querySelector('div[style]').appendChild(delFolderBtn);
    }
```

- [ ] **Step 5: Wire the "＋ Folder" button in `init()`**

Add inside `init()`:

```js
  document.getElementById("newFolderBtn").addEventListener("click", newFolderFlow);
```

- [ ] **Step 6: Verify manually**

Reload extension. In By-Site view: click ✕ on a bookmark → confirm → it disappears. Click 📁 → pick a folder number → the bookmark moves (re-render reflects it). Click ＋ Folder → pick parent, name it → switch to By-Folder, the new (empty) folder won't show until it has items — instead verify via a move into it. In By-Folder view: 🗑 on a folder header → confirm → folder and contents gone.

Note: an empty folder won't appear in grouping (grouping only shows folders with bookmarks). That's expected — the create flow's success is confirmed by moving an item into it.

- [ ] **Step 7: Commit**

```bash
git add popup.html popup.js
git commit -m "Add manual CRUD: delete bookmark, move, create folder, delete folder"
```

---

### Task 9: Popup — AI grouping preview + apply

**Files:**
- Modify: `popup.js`

**Interfaces:**
- Consumes: `BG.suggestGroups`, `BG.AI_ERRORS`, `BG.loadSettings`, `BG.createFolder`, `BG.moveBookmark`, `BG.getTreeRaw`, `BG.listFolders`, `refresh()`, `showError()`.
- Produces: the ✨ AI Group click handler; a preview panel with Apply/Cancel.

- [ ] **Step 1: Add the AI grouping handler to `popup.js`**

```js
function aiErrorMessage(code) {
  switch (code) {
    case BG.AI_ERRORS.NO_KEY: return "No API key set. Open the extension's Options to add your Anthropic API key.";
    case BG.AI_ERRORS.AUTH: return "API key was rejected (401/403). Check it in Options.";
    case BG.AI_ERRORS.NETWORK: return "Network error contacting Anthropic. Try again.";
    case BG.AI_ERRORS.BAD_RESPONSE: return "The AI returned an unexpected response. Try again.";
    default: return "AI grouping failed: " + code;
  }
}

let PENDING_GROUPS = null;

async function aiGroupFlow() {
  clearNotice();
  const settings = await BG.loadSettings();
  if (!settings.apiKey) { showError(aiErrorMessage(BG.AI_ERRORS.NO_KEY)); return; }
  if (ALL_BOOKMARKS.length > settings.warnThreshold) {
    if (!confirm(`You have ${ALL_BOOKMARKS.length} bookmarks. Sending all of them to Anthropic may use significant tokens. Continue?`)) return;
  }
  const btn = document.getElementById("aiGroupBtn");
  btn.disabled = true;
  btn.textContent = "✨ Grouping…";
  try {
    PENDING_GROUPS = await BG.suggestGroups(ALL_BOOKMARKS, settings);
    renderAiPreview(PENDING_GROUPS);
  } catch (e) {
    showError(aiErrorMessage(e.message));
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ AI Group";
  }
}

function renderAiPreview(groups) {
  const el = document.getElementById("aiPreview");
  el.innerHTML = "";
  el.classList.remove("hidden");

  const heading = document.createElement("div");
  heading.innerHTML = `<strong>Suggested groups</strong> — review, then apply.`;
  el.appendChild(heading);

  for (const g of groups) {
    const line = document.createElement("div");
    line.className = "preview-group";
    line.textContent = `${g.group} (${g.bookmarkIds.length})`;
    el.appendChild(line);
  }

  const applyBtn = document.createElement("button");
  applyBtn.textContent = "Apply";
  applyBtn.addEventListener("click", applyAiGroups);

  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => {
    PENDING_GROUPS = null;
    el.classList.add("hidden");
    el.innerHTML = "";
  });

  const btnRow = document.createElement("div");
  btnRow.className = "preview-actions";
  btnRow.appendChild(applyBtn);
  btnRow.appendChild(cancelBtn);
  el.appendChild(btnRow);
}

async function applyAiGroups() {
  if (!PENDING_GROUPS) return;
  if (!confirm("Create folders and move bookmarks into them?")) return;
  const settings = await BG.loadSettings();
  const el = document.getElementById("aiPreview");
  el.innerHTML = "Applying…";
  try {
    // Find or create the parent folder under the Bookmarks Bar (id "1").
    const tree = await BG.getTreeRaw();
    const existing = BG.listFolders(tree).find((f) => f.title === settings.parentFolderName);
    let parentId;
    if (existing) {
      parentId = existing.id;
    } else {
      const created = await BG.createFolder("1", settings.parentFolderName);
      parentId = created.id;
    }

    for (const g of PENDING_GROUPS) {
      if (g.group === "Ungrouped") continue;
      const folder = await BG.createFolder(parentId, g.group);
      for (const id of g.bookmarkIds) {
        await BG.moveBookmark(id, folder.id);
      }
    }
    PENDING_GROUPS = null;
    el.classList.add("hidden");
    el.innerHTML = "";
    await refresh();
  } catch (e) {
    showError("Apply failed: " + e.message);
  }
}
```

- [ ] **Step 2: Wire the ✨ button in `init()`**

Add inside `init()`:

```js
  document.getElementById("aiGroupBtn").addEventListener("click", aiGroupFlow);
```

- [ ] **Step 3: Add preview styles to `popup.css`**

```css
.preview-group { padding: 2px 0; font-size: 13px; }
.preview-actions { margin-top: 8px; display: flex; gap: 8px; }
```

- [ ] **Step 4: Verify manually (with a real key)**

Set a valid key in Options. In the popup, click ✨ AI Group. Expected: button shows "Grouping…", then a preview panel lists suggested groups with counts. Click Apply → confirm → an "AI Groups" folder appears with subfolders; switch to By-Folder to see bookmarks moved in. Test the no-key path (clear the key → click ✨ → see the Options nudge). Test Cancel (preview disappears, nothing changes).

- [ ] **Step 5: Commit**

```bash
git add popup.js popup.css
git commit -m "Add AI grouping preview and apply flow"
```

---

### Task 10: README + privacy note

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: nothing.
- Produces: user-facing docs; no code depends on this.

- [ ] **Step 1: Update `README.md`**

Add an AI grouping + management section and a privacy note. Replace the Features and Notes sections:

```markdown
## Features
- **By Site / By Folder / By Topic** — automatic grouping, as before.
- **✨ AI Group** — Claude clusters your bookmarks into named groups. You review a preview, then click Apply to create real Chrome folders and move the bookmarks in.
- **Manage** — delete a bookmark (✕), move a bookmark to another folder (📁), create a folder (＋ Folder), or delete a folder and its contents (🗑, in By-Folder view).
- Live search across titles and URLs; click a group header to collapse/expand.

## AI setup
1. Right-click the extension → **Options** (or chrome://extensions → Details → Extension options).
2. Paste an Anthropic API key, pick a model, Save.
3. Click **✨ AI Group** in the popup.

## Privacy
- The local grouping modes (Site/Folder/Topic) send nothing to any server. (Favicons are still fetched from Google, which reveals bookmark domains to Google — same as before.)
- **AI grouping is opt-in and off by default.** It only works once you add your own Anthropic API key. When used, it sends your bookmark **titles and URLs** to Anthropic (`api.anthropic.com`). No page contents are sent.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "Document AI grouping, management actions, and privacy"
```

---

## Self-Review Notes

- **Spec coverage:** AI grouping (Tasks 5, 9) ✓; suggest→preview→apply (Task 9) ✓; delete bookmark / create folder / delete folder / move (Task 8) ✓; options page for key/model/rules (Task 6 — topic-rule editing deferred; see below); review fixes — keep IDs (Task 2), lastError handling (Task 3), dedup (Task 2), loading state (Task 7) ✓; README/privacy (Task 10) ✓.
- **Scope deviation from spec:** The spec listed editable topic rules and a transient Undo. Both are dropped from this plan to keep it single-cycle and are noted here as follow-ups: (a) editable `TOPIC_RULES` in options (serialize regexes as strings), (b) Undo for delete/apply. Confirm with the user whether to add them now or defer.
- **Type consistency:** `BG.*` names are used identically across tasks; group object shape `{group, bookmarkIds}` is consistent between `ai.js` (Task 5) and the apply flow (Task 9); item shape `{id, title, url, parentId, folder, folderPath}` consistent between Task 2 and Tasks 7–9.
- **Known simplification:** move/create-folder flows use `prompt()` numbered menus rather than custom dropdowns — minimal, dependency-free, and adequate for a popup. A later task can replace them with inline `<select>` menus.
