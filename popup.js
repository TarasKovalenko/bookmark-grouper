// --- Topic keyword map for "By Topic" grouping ---
const TOPIC_RULES = [
  { name: "Development", test: /github|gitlab|stackoverflow|npmjs|developer\.mozilla|codepen|replit|leetcode|jsfiddle|vercel|netlify/i },
  { name: "Video & Streaming", test: /youtube|netflix|vimeo|twitch|hulu|primevideo|disneyplus/i },
  { name: "Social", test: /facebook|twitter|x\.com|instagram|linkedin|reddit|tiktok|threads\.net|mastodon/i },
  { name: "Shopping", test: /amazon|ebay|etsy|aliexpress|walmart|shopify/i },
  { name: "News", test: /nytimes|bbc|cnn|reuters|theguardian|bloomberg|techcrunch|arstechnica/i },
  { name: "Docs & Reference", test: /docs\.|wikipedia|readthedocs|wiki\./i },
  { name: "Productivity", test: /notion|trello|asana|slack|google\.com\/(docs|sheets|drive)|calendar/i },
  { name: "AI Tools", test: /openai|anthropic|claude\.ai|chatgpt|midjourney|huggingface/i },
];

function classifyTopic(url, title) {
  const combo = `${url} ${title}`;
  for (const rule of TOPIC_RULES) {
    if (rule.test.test(combo)) return rule.name;
  }
  return "Other";
}

function getDomain(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}

function faviconUrl(pageUrl) {
  try {
    const u = new URL(pageUrl);
    return `https://www.google.com/s2/favicons?sz=32&domain=${u.hostname}`;
  } catch {
    return "";
  }
}

// Flatten/dedupe/folder helpers now live in bookmarks.js (window.BG).

let ALL_BOOKMARKS = [];
let currentMode = "domain";
let collapsedGroups = new Set();

function groupBookmarks(items, mode) {
  const groups = new Map();
  for (const item of items) {
    let key;
    if (mode === "domain") key = getDomain(item.url);
    else if (mode === "folder") key = item.folder || "Bookmarks";
    else key = classifyTopic(item.url, item.title);

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  // sort groups by size desc, then alpha
  return [...groups.entries()].sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return a[0].localeCompare(b[0]);
  });
}

function render() {
  const listEl = document.getElementById("list");
  const emptyEl = document.getElementById("empty");
  const query = document.getElementById("search").value.trim().toLowerCase();

  let items = ALL_BOOKMARKS;
  if (query) {
    items = items.filter(
      (b) =>
        b.title.toLowerCase().includes(query) ||
        b.url.toLowerCase().includes(query)
    );
  }

  document.getElementById("count").textContent = `${ALL_BOOKMARKS.length} saved`;

  if (items.length === 0) {
    listEl.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }
  emptyEl.classList.add("hidden");

  const grouped = groupBookmarks(items, currentMode);
  listEl.innerHTML = "";

  for (const [groupName, groupItems] of grouped) {
    const groupEl = document.createElement("div");
    groupEl.className = "group";
    if (collapsedGroups.has(groupName)) groupEl.classList.add("collapsed");

    const headerEl = document.createElement("div");
    headerEl.className = "group-header";

    const sampleUrl = groupItems[0].url;
    headerEl.innerHTML = `
      <div class="group-title">
        <img class="favicon" src="${faviconUrl(sampleUrl)}" alt="" />
        <span class="name">${escapeHtml(groupName)}</span>
      </div>
      <div style="display:flex;align-items:center;">
        <span class="badge">${groupItems.length}</span>
        <span class="chevron">▾</span>
      </div>
    `;
    headerEl.addEventListener("click", () => {
      if (collapsedGroups.has(groupName)) collapsedGroups.delete(groupName);
      else collapsedGroups.add(groupName);
      groupEl.classList.toggle("collapsed");
    });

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
      headerEl.querySelector("div[style]").appendChild(delFolderBtn);
    }

    const itemsEl = document.createElement("div");
    itemsEl.className = "items";
    for (const b of groupItems) {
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
    }

    groupEl.appendChild(headerEl);
    groupEl.appendChild(itemsEl);
    listEl.appendChild(groupEl);
  }
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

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

  document.getElementById("newFolderBtn").addEventListener("click", newFolderFlow);
  document.getElementById("aiGroupBtn").addEventListener("click", aiGroupFlow);
}

document.addEventListener("DOMContentLoaded", init);
