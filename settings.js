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
