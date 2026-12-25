// Runs only when "Copy layout report" is pressed. Looks at what Facebook's own
// page code knows about the last messages (sent, delivered, seen) and reports
// the names of those fields. Texts, people and ids are never included.
document.addEventListener("adda-probe", () => {
  const WANTED = /deliver|receipt|watermark|sendstatus|messagestatus|readby|seenby|issent|isread/i;
  const STATE = /^(sending|sent|delivered|read|seen|failed|pending)$/i;
  const lines = new Set();

  const describe = (v) => {
    if (v === null || typeof v === "boolean" || v === undefined) return String(v);
    if (typeof v === "string") return STATE.test(v) ? v : "text";
    if (typeof v === "number" || typeof v === "bigint") return v >= 0 && v < 20 ? String(v) : "number";
    if (Array.isArray(v)) return `list of ${v.length}`;
    return typeof v;
  };

  function look(value, path, depth, seen) {
    if (!value || typeof value !== "object" || depth > 4 || seen.has(value) || value instanceof Node || lines.size > 150) return;
    seen.add(value);
    for (const key of Object.keys(value).slice(0, 60)) {
      if (!/^[A-Za-z_]\w{0,40}$/.test(key) || /^(_owner|return|stateNode|children)$/.test(key)) continue;
      let v;
      try {
        v = value[key];
      } catch {
        continue;
      }
      if (WANTED.test(key)) lines.add(`${path}.${key} = ${describe(v)}`);
      look(v, `${path}.${key}`, depth + 1, seen);
    }
  }

  for (const list of document.querySelectorAll("[data-adda-list]")) {
    const spots = ['[data-adda-bubble="mine"]', "[data-adda-note]", "[data-adda-status]"].flatMap((s) => [...list.querySelectorAll(s)].slice(-2));
    for (const el of spots) {
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
      const seen = new Set();
      for (let fiber = el[key], up = 0; fiber && up < 30; fiber = fiber.return, up++) look(fiber.memoizedProps, `up${up}`, 0, seen);
    }
  }
  document.dispatchEvent(new CustomEvent("adda-probe-result", { detail: [...lines].join("\n") || "nothing found" }));
});
