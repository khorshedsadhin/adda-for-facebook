// Runs in the page's own world, because it has to answer Facebook's code.
//
// Facebook closes the Messenger popup when a press lands outside it, and asks
// popup.contains(target) to find out. While content.js keeps that popup on the
// left, a press anywhere counts as inside. Every other question gets the real
// answer, and so does everything once the marks are gone.
document.addEventListener("adda-pin", () => {
  const PINNED = "[data-adda-inbox], [data-adda-inbox-shell]";
  for (const el of document.querySelectorAll(PINNED)) {
    if (Object.hasOwn(el, "contains")) continue;
    el.contains = function (node) {
      if (Node.prototype.contains.call(this, node)) return true;
      const press = window.event;
      return !!press && /^(pointerdown|pointerup|click)$/.test(press.type) && press.target === node && this.matches(PINNED);
    };
  }
});
