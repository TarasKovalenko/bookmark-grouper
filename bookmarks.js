// Shared bookmark data layer. Attaches helpers to window.BG.
(function () {
  const BG = (window.BG = window.BG || {});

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

  BG.flattenBookmarks = flattenBookmarks;
  BG.dedupeByUrl = dedupeByUrl;
  BG.listFolders = listFolders;
  BG.getTreeFlat = getTreeFlat;
  BG.getTreeRaw = getTreeRaw;
  BG.createFolder = createFolder;
  BG.moveBookmark = moveBookmark;
  BG.removeBookmark = removeBookmark;
  BG.removeFolderTree = removeFolderTree;
})();
