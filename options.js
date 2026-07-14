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
