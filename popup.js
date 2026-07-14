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

// --- Flatten the bookmark tree into a list of {title, url, folderPath} ---
function flattenBookmarks(nodes, folderPath = []) {
  let results = [];
  for (const node of nodes) {
    if (node.url) {
      results.push({
        title: node.title || node.url,
        url: node.url,
        folder: folderPath.length ? folderPath[folderPath.length - 1] : "Bookmarks",
      });
    } else if (node.children) {
      // Skip the invisible root; keep folder names for the rest
      const nextPath = node.title ? [...folderPath, node.title] : folderPath;
      results = results.concat(flattenBookmarks(node.children, nextPath));
    }
  }
  return results;
}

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

    const itemsEl = document.createElement("div");
    itemsEl.className = "items";
    for (const b of groupItems) {
      const a = document.createElement("a");
      a.className = "item";
      a.href = b.url;
      a.target = "_blank";
      a.title = b.url;
      a.innerHTML = `
        <img class="favicon" src="${faviconUrl(b.url)}" alt="" />
        <span class="title">${escapeHtml(b.title)}</span>
      `;
      itemsEl.appendChild(a);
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

function init() {
  chrome.bookmarks.getTree((tree) => {
    ALL_BOOKMARKS = flattenBookmarks(tree).filter((b) => b.url && !b.url.startsWith("chrome://"));
    render();
  });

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
