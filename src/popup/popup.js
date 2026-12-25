const switches = [...document.querySelectorAll("input[data-key]")];
const options = document.getElementById("options");
const note = document.getElementById("note");

function showState() {
  const on = switches.find((s) => s.dataset.key === "on").checked;
  options.classList.toggle("off", !on);
  switches.forEach((s) => (s.disabled = !on && s.dataset.key !== "on"));
}

chrome.storage.local.get(ADDA_DEFAULTS).then((saved) => {
  switches.forEach((s) => (s.checked = saved[s.dataset.key]));
  showState();
});

switches.forEach((s) =>
  s.addEventListener("change", () => {
    chrome.storage.local.set({ [s.dataset.key]: s.checked });
    showState();
  })
);

document.getElementById("report").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const report = await chrome.tabs.sendMessage(tab.id, "adda-report");
    await navigator.clipboard.writeText(report);
    note.textContent = "Copied. Paste it where you want the layout fixed.";
  } catch {
    note.textContent = "Open facebook.com in this tab, refresh it, then try again.";
  }
});
