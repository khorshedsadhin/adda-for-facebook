const switches = [...document.querySelectorAll("input[data-key]")];
const presetButtons = [...document.querySelectorAll("[data-preset]")];
const countButtons = [...document.querySelectorAll("[data-chats]")];
const note = document.getElementById("note");

// ---------- Presets ----------

const everything = Object.fromEntries(ADDA_HIDE_KEYS.map((key) => [key, true]));
const PRESETS = {
  calm: { ...everything, feed: false, stories: false },
  chat: everything,
};
const ABOUT = {
  calm: "A quiet feed, with chat on the side.",
  chat: "Hides the feed and the stories. Only chat stays.",
  custom: "Your own mix of the switches below.",
};

let settings = { ...ADDA_DEFAULTS };
let custom = null; // the last mix that is not one of the presets

const hidden = () => Object.fromEntries(ADDA_HIDE_KEYS.map((key) => [key, settings[key]]));
const matches = (preset) => ADDA_HIDE_KEYS.every((key) => settings[key] === preset[key]);

function show() {
  const preset = Object.keys(PRESETS).find((name) => matches(PRESETS[name])) ?? "custom";
  switches.forEach((s) => (s.checked = settings[s.dataset.key]));
  presetButtons.forEach((b) => b.setAttribute("aria-pressed", b.dataset.preset === preset));
  countButtons.forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.chats) === settings.maxChats));
  document.getElementById("options").disabled = !settings.on;
  document.getElementById("about").textContent = ABOUT[preset];
  if (preset === "custom") custom = hidden();
}

function save(changes) {
  Object.assign(settings, changes);
  show();
  chrome.storage.local.set(custom ? { ...changes, custom } : changes);
}

chrome.storage.local.get({ ...ADDA_DEFAULTS, custom: null }).then(({ custom: saved, ...rest }) => {
  settings = rest;
  custom = saved;
  show();
});

switches.forEach((s) => s.addEventListener("change", () => save({ [s.dataset.key]: s.checked })));
countButtons.forEach((b) => b.addEventListener("click", () => save({ maxChats: Number(b.dataset.chats) })));
presetButtons.forEach((b) =>
  b.addEventListener("click", () => {
    const mix = PRESETS[b.dataset.preset] ?? custom;
    if (mix) save({ ...mix });
    else document.getElementById("about").textContent = "Change any switch under Hide from Facebook to make your own mix.";
  })
);

// ---------- Layout check ----------

async function ask(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return chrome.tabs.sendMessage(tab.id, message);
}

function showCheck(lines, isProblem) {
  const items = lines.map((line) => {
    const li = document.createElement("li");
    li.textContent = line;
    li.classList.toggle("problem", isProblem);
    return li;
  });
  document.getElementById("check").replaceChildren(...items);
}

ask("adda-check")
  .then(({ problems, chats }) => {
    if (problems.length) showCheck(problems, true);
    else showCheck([chats ? "Everything on the page was found." : "The page looks right. Open a chat to check the chat panel too."], false);
  })
  .catch(() => showCheck(["Open facebook.com in this tab to check it."], false));

document.getElementById("report").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(await ask("adda-report"));
    note.textContent = "Copied. Paste it into a new issue on GitHub.";
  } catch {
    note.textContent = "Open facebook.com in this tab, refresh it, then try again.";
  }
});
