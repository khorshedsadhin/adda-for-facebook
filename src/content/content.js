// Finds parts of the Facebook page by role, label, link and size (never by
// CSS class, those change often) and marks them with data-adda-* attributes.
// All the visual work happens in theme.css and layout.css.
(() => {
  const root = document.documentElement;
  const CLOSE_CHAT = '[role="button"][aria-label^="Close chat" i]';
  const FEED_UNIT = '[aria-posinset], [data-pagelet^="FeedUnit"], [role="feed"] > div';

  let settings = { ...ADDA_DEFAULTS };

  // ---------- Settings ----------

  function setAttr(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  function applySettings() {
    setAttr(root, "data-adda", settings.on ? "on" : "off");
    setAttr(root, "data-adda-panel", settings.on && settings.panel ? "on" : "off");
    setAttr(root, "data-adda-hide", ADDA_HIDE_KEYS.filter((k) => settings[k]).join(" "));
    if (!settings.on || !settings.panel) releaseAllChats();
    if (!settings.on) clearBubbles();
    AddaUnread.setEnabled(settings.on && settings.panel, settings.hold);
    schedule();
  }

  chrome.storage.local.get(ADDA_DEFAULTS).then((saved) => {
    settings = saved;
    applySettings();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const own = Object.entries(changes).filter(([key]) => key in ADDA_DEFAULTS);
    if (!own.length) return;
    for (const [key, { newValue }] of own) {
      settings[key] = newValue ?? ADDA_DEFAULTS[key];
    }
    applySettings();
  });

  // ---------- Chat panel ----------

  const scrollers = new WeakMap(); // chat card -> its message list

  // The popup is the closest ancestor of its close button that is as big as a
  // chat window and holds the message box, if there is one.
  function findChatCard(button) {
    let fallback = null;
    for (let el = button.parentElement; el && el !== document.body; el = el.parentElement) {
      if (el.querySelectorAll(CLOSE_CHAT).length > 1) break;
      const r = el.getBoundingClientRect();
      if (r.width > 700) break;
      if (r.height < 300 || r.width < 240) continue;
      if (el.querySelector('[role="textbox"]')) return el;
      fallback ??= el;
    }
    return fallback;
  }

  // Wrappers of the same size stay behind when the card moves to the side.
  // Mark them so they turn invisible and let clicks through.
  function markShells(card) {
    const size = card.getBoundingClientRect();
    for (let el = card.parentElement; el && el !== document.body; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (Math.abs(r.width - size.width) > 2 || Math.abs(r.height - size.height) > 2) break;
      el.setAttribute("data-adda-shell", "");
    }
  }

  function releaseChat(card) {
    AddaUnread.forget(card);
    unfold(card);
    card.querySelectorAll(":scope > :is(.adda-fold, .adda-tuck)").forEach((el) => el.remove());
    tucked.delete(card);
    unseat(card);
    if (openCard === card) openCard = null;
    const names = ["data-adda-chat", "data-adda-field", "data-adda-col", "data-adda-fill", "data-adda-head", "data-adda-plain", "data-adda-list", "data-adda-foot"];
    for (const name of names) {
      card.removeAttribute(name);
      card.querySelectorAll(`[${name}]`).forEach((el) => el.removeAttribute(name));
    }
    for (let el = card.parentElement; el?.hasAttribute("data-adda-shell"); el = el.parentElement) {
      el.removeAttribute("data-adda-shell");
    }
    card.style.removeProperty("--adda-index");
    card.style.removeProperty("--adda-folded-count");
    scrollers.delete(card);
    shown.delete(card);
  }

  function releaseAllChats() {
    releaseInbox();
    document.querySelectorAll("[data-adda-chat]").forEach(releaseChat);
    document.querySelectorAll("[data-adda-lift]").forEach((el) => el.removeAttribute("data-adda-lift"));
    root.removeAttribute("data-adda-chatting");
    root.removeAttribute("data-adda-table");
  }

  function liftAncestors(card, owner = "") {
    for (let el = card.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const traps =
        cs.transform !== "none" ||
        cs.translate !== "none" ||
        cs.scale !== "none" ||
        cs.filter !== "none" ||
        cs.backdropFilter !== "none" ||
        cs.perspective !== "none" ||
        cs.clipPath !== "none" ||
        cs.contain !== "none" ||
        cs.containerType !== "normal" ||
        cs.contentVisibility === "auto" ||
        /transform|filter|perspective/.test(cs.willChange);
      if (traps) el.setAttribute("data-adda-lift", owner);
    }
  }

  function markHead(card, button) {
    const wide = (el) => el.getBoundingClientRect().width >= card.getBoundingClientRect().width * 0.9;
    let head = button.parentElement;
    while (head !== card && !wide(head)) head = head.parentElement;
    if (head === card || head.getBoundingClientRect().height > 90) return;
    head.setAttribute("data-adda-head", "");
    const layers = [...head.querySelectorAll("div")].filter(wide);
    for (let el = head.parentElement; el !== card && el.getBoundingClientRect().height <= 90; el = el.parentElement) {
      layers.push(el);
    }
    layers.forEach((el) => el.setAttribute("data-adda-plain", ""));
  }

  function markField(card) {
    const box = card.querySelector('[role="textbox"][contenteditable="true"]');
    if (!box || box.closest("[data-adda-field]")) return;
    const limit = card.getBoundingClientRect().width * 0.92;
    for (let el = box; el && el !== card; el = el.parentElement) {
      if (el.getBoundingClientRect().width > limit) return;
      if (hasFill(getComputedStyle(el))) return el.setAttribute("data-adda-field", "");
    }
  }

  // Keep the newest message in view when the panel or its content changes
  // size. Only scrolling up by hand turns this off.
  const follow = new WeakMap(); // message list -> is it kept at the end?
  let lastTouch = -Infinity;
  for (const type of ["wheel", "touchmove", "pointerdown", "keydown"]) {
    addEventListener(type, () => (lastTouch = performance.now()), { capture: true, passive: true });
  }
  const isAtEnd = (el) => Math.abs(el.scrollHeight - el.clientHeight - Math.abs(el.scrollTop)) < 40;
  const toEnd = (list) => {
    if (follow.get(list)) list.scrollTop = list.scrollHeight;
  };
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const list = follow.has(target) ? target : target.parentElement;
      if (list) toEnd(list);
    }
  });

  function followEnd(list) {
    if (follow.has(list) || getComputedStyle(list).flexDirection === "column-reverse") return;
    follow.set(list, true); // a chat opens at its newest message
    list.addEventListener(
      "scroll",
      () => {
        if (isAtEnd(list)) follow.set(list, true);
        else if (performance.now() - lastTouch < 1500) follow.set(list, false);
      },
      { passive: true }
    );
    sizes.observe(list);
    for (const child of list.children) sizes.observe(child);
    toEnd(list);
  }

  function findScroller(card) {
    let best = null;
    let bestArea = 0;
    for (const el of card.querySelectorAll("div")) {
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.height < 100 || area <= bestArea) continue;
      if (/auto|scroll/.test(getComputedStyle(el).overflowY)) [best, bestArea] = [el, area];
    }
    return best;
  }

  function stretch(card, scroller) {
    for (let el = scroller; el !== card; el = el.parentElement) {
      const parent = el.parentElement;
      const position = getComputedStyle(el).position;
      if (position === "absolute" || position === "fixed") continue; // follows its container
      const cs = getComputedStyle(parent);
      const inFlow = [...parent.children].filter((c) => {
        const s = getComputedStyle(c);
        return s.display !== "none" && s.position !== "absolute" && s.position !== "fixed";
      });
      const isRow = cs.display.includes("flex") && cs.flexDirection.startsWith("row") && inFlow.length > 1;
      if (!isRow) parent.setAttribute("data-adda-col", "");
      el.setAttribute("data-adda-fill", "");
    }
  }

  // The row with the message box: same color as the rest of the panel.
  function markFoot(card, scroller) {
    let foot = card.querySelector('[role="textbox"][contenteditable="true"]');
    if (!foot || foot.closest("[data-adda-foot]")) return;
    while (foot.parentElement !== card && !foot.parentElement.contains(scroller)) foot = foot.parentElement;
    if (foot.contains(scroller)) return;
    foot.setAttribute("data-adda-foot", "");
    const width = card.getBoundingClientRect().width * 0.92;
    for (const el of foot.querySelectorAll("div")) {
      if (el.getBoundingClientRect().width >= width) el.setAttribute("data-adda-plain", "");
    }
  }

  // ---------- Which chats are folded ----------

  const lastUsed = new WeakMap(); // chat card -> order of last use
  let useCount = 0;
  let openCard = null;
  const parkTried = new WeakSet();
  const tucked = new WeakSet(); // folded by hand in the table layout

  // Did the person just ask for a chat? A click in the page or in the list of
  // minimized chats counts. Typing in another chat does not.
  const PICK_TIME = 5000; // a chat can take a few seconds to appear
  let lastPick = -Infinity;
  const picked = () => performance.now() - lastPick < PICK_TIME;

  function notePick(e) {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest('[data-adda-chat], [aria-posinset], [role="article"], [role="textbox"]')) return;
    lastPick = performance.now();
  }
  addEventListener("pointerdown", notePick, true);
  addEventListener("keydown", notePick, true);

  function openChat(card) {
    openCard = card;
    tucked.delete(card);
    lastUsed.set(card, ++useCount);
    schedule();
  }

  addEventListener(
    "focusin",
    (e) => {
      const card = e.target instanceof Element && e.target.closest("[data-adda-chat]");
      if (!card) return;
      if (e.target.closest(".adda-fold, .adda-tuck")) return e.stopImmediatePropagation();
      // AddaUnread has already turned away focus that Facebook moved by itself.
      if (document.activeElement === e.target) openChat(card);
    },
    true
  );

  function tuck(card) {
    tucked.add(card);
    fold(card);
    card.querySelector(":scope > .adda-fold").focus();
    schedule();
  }

  // Facebook must not notice a click on a folded chat. It would put the cursor
  // in the message box, and that marks the chat as seen.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    addEventListener(
      type,
      (e) => {
        const button = e.target instanceof Element && e.target.closest(".adda-fold, .adda-tuck");
        if (!button) return;
        e.stopImmediatePropagation();
        if (type !== "click") return;
        if (button.classList.contains("adda-tuck")) tuck(button.parentElement);
        else openChat(button.parentElement);
      },
      true
    );
  }

  // Keeps the Tab key out of the parts that are cut off.
  const setInert = (card, value) => {
    for (const el of card.querySelectorAll("[data-adda-head], [data-adda-list]")) if (el.inert !== value) el.inert = value;
  };

  function fold(card) {
    card.setAttribute("data-adda-folded", "");
    setInert(card, true);
    let button = card.querySelector(":scope > .adda-fold");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "adda-fold";
      button.append(document.createElement("span"));
      card.append(button);
    }
    const news = AddaUnread.status(card);
    button.toggleAttribute("data-unread", !!news);
    if (button.firstChild.textContent !== news) button.firstChild.textContent = news;
    setAttr(button, "aria-label", `Open chat with ${AddaUnread.chatName(card) || "this person"}${news ? `, ${news}` : ""}`);
  }

  function unfold(card) {
    if (!card.hasAttribute("data-adda-folded")) return;
    const hadFocus = document.activeElement?.closest(".adda-fold")?.parentElement === card;
    card.removeAttribute("data-adda-folded");
    setInert(card, false);
    AddaUnread.opened(card);
    // Keep keyboard users in the chat, on something that does not mark it as seen.
    if (hadFocus) card.querySelector('.adda-strip button:not([hidden]), [data-adda-head] [role="button"]')?.focus();
  }

  function chooseOpen(cards, fresh) {
    // A chat that Facebook opens by itself never takes the place of the open one.
    if (fresh.length && picked()) openCard = fresh.at(-1);
    if (!cards.includes(openCard)) openCard = cards.length ? cards.reduce((a, b) => (lastUsed.get(b) > lastUsed.get(a) ? b : a)) : null;
  }

  // Uses Facebook's own minimize button, so the chat stays one click away.
  function parkExtraChats(cards) {
    const idle = cards
      .filter((card) => card !== openCard && !parkTried.has(card))
      .sort((a, b) => lastUsed.get(a) - lastUsed.get(b));
    for (const card of idle.slice(0, Math.max(0, cards.length - settings.maxChats))) {
      const button = card.querySelector('[role="button"][aria-label^="Minimi" i]');
      if (!button) continue;
      parkTried.add(card);
      shown.delete(card);
      card.setAttribute("data-adda-parked", "");
      setInert(card, false); // an inert button ignores clicks
      button.click();
      // If Facebook did not minimize it, show it again instead of losing it.
      setTimeout(() => {
        card.removeAttribute("data-adda-parked");
        schedule();
      }, 1500);
    }
    return cards.filter((card) => !card.hasAttribute("data-adda-parked"));
  }

  // ---------- Table layout ----------

  // With the feed hidden, the home page has room for the chats side by side in
  // the middle. Folded ones wait on the right.
  const SEAT_GAP = 12;
  const SEAT_RAIL = 72; // Facebook's column of minimized chats
  const SEAT_SIDE = 240; // a folded chat, also in layout.css
  const SEAT_MIN = 300;
  const INBOX_END = 8 + 360; // the right edge of the Messenger list, also in layout.css

  // The width of one seat, or 0 when the chats stay in the side panel. It is
  // never wider than that panel and does not change when chats are folded. With
  // room for it, the Messenger list takes the left side.
  function seats() {
    const none = { width: 0, inbox: false };
    if (!settings.feed || location.pathname !== "/") return none;
    const room = root.clientWidth;
    const count = settings.maxChats;
    const rail = innerWidth > 1500 ? 72 : 12; // as --adda-rail and --adda-panel-width in layout.css
    const panel = Math.min(440, Math.max(328, (room - 680) / 2 - rail - 24));
    const fit = (space, n) => Math.floor((space - SEAT_GAP * (n - 1)) / n);
    const side = SEAT_RAIL + SEAT_SIDE + SEAT_GAP; // the folded column
    // All chats open, or all but one next to the folded column.
    const widest = (left, right) => Math.min(panel, fit(room - left - SEAT_RAIL, count), count > 1 ? fit(room - left - right, count - 1) : Infinity);
    const beside = widest(INBOX_END + SEAT_GAP, side);
    if (beside >= SEAT_MIN && !inboxFailed) return { width: beside, inbox: true };
    const width = widest(SEAT_RAIL, side + side - SEAT_RAIL);
    return width >= SEAT_MIN ? { width, inbox: false } : none;
  }

  // Where the first open chat goes, so that they are in the middle of the free
  // space: between the list, if it is there, and the folded chats, if any.
  function firstSeat(open, folded, width, inbox) {
    const room = root.clientWidth;
    const total = open * width + (open - 1) * SEAT_GAP;
    const from = inbox ? INBOX_END : 0;
    const to = inbox && folded ? room - SEAT_RAIL - SEAT_SIDE : room;
    return Math.min((from + to - total) / 2, room - SEAT_RAIL - total);
  }

  // ---------- Messenger list on the left ----------

  // This is Facebook's own "Chats" popup, moved. pin.js keeps it from closing
  // on a press elsewhere. Facebook still closes it when a chat is picked from
  // it, so then it is opened again, with a still copy in its place meanwhile.
  const INBOX_SEARCH = 'input[aria-label="Search Messenger" i], input[placeholder="Search Messenger" i]';
  const INBOX_BUTTON = '[role="banner"] [role="button"][aria-label^="Messenger" i]';
  const INBOX_LOADING = 2000;
  let inboxOpenedAt = -Infinity;
  let inboxLoading = false;
  let inboxTries = 0;
  let inboxSeen = false;
  let inboxFailed = false; // it never showed up: keep the chats centered instead
  let inboxReturn = null; // { box, range }: where the cursor was before opening
  let inboxTimer = 0;
  let inboxList = null;
  let inboxScroller = null;
  let inboxTop = 0; // how far the list was scrolled
  let inboxReopened = false; // a new list should start where the old one was
  let inboxCopy = null;
  let lastKey = -Infinity;

  addEventListener("keydown", () => (lastKey = performance.now()), true);
  addEventListener("scroll", (e) => e.target === inboxScroller && (inboxTop = inboxScroller.scrollTop), true);

  function returnCursor() {
    if (!inboxReturn?.box.isConnected) return;
    const { box, range } = inboxReturn;
    inboxReturn = null;
    box.focus();
    if (!range?.startContainer.isConnected) return;
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }

  // Facebook moves the cursor into the popup it opens, a moment later. Give it
  // back, unless the person has done something since.
  addEventListener(
    "focusin",
    (e) => {
      if (performance.now() - inboxOpenedAt > INBOX_LOADING || lastTouch > inboxOpenedAt || !(e.target instanceof Element)) return;
      const popup = e.target.closest('[data-adda-inbox], [data-adda-inbox-shell], [role="dialog"]');
      if (!e.target.matches(INBOX_SEARCH) && !popup?.querySelector(INBOX_SEARCH)) return;
      e.target.blur();
      returnCursor();
    },
    true
  );

  function findInbox() {
    for (const input of document.querySelectorAll(INBOX_SEARCH)) {
      if (input.closest('[data-adda-chat], [data-adda-inbox-copy], [role="main"]')) continue;
      for (let el = input.parentElement; el && el !== document.body; el = el.parentElement) {
        const r = el.getBoundingClientRect();
        if (r.width > 420) break;
        if (r.width >= 300 && r.height >= 400) return el;
      }
    }
    return null;
  }

  // The popup's own box stays behind on the right when the list moves out of
  // it. Some wrappers in between have no size, so look past those. They are
  // marked too, for pin.js, but only a real box is hidden: Facebook's other
  // popups can share the rest.
  function markInboxShells(inner) {
    let changed = false;
    for (let el = inner.parentElement; el && el !== document.body; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.width > 480 || el.matches('[role="banner"]') || el.querySelector(INBOX_BUTTON)) break;
      const kind = r.width >= 100 && r.height >= 300 ? "box" : "";
      const old = el.getAttribute("data-adda-inbox-shell");
      if (old === kind || old === "box") continue;
      el.setAttribute("data-adda-inbox-shell", kind);
      changed = true;
    }
    return changed;
  }

  function markInbox(list) {
    const isNew = !list.hasAttribute("data-adda-inbox");
    const changed = markInboxShells(list);
    if (isNew) list.setAttribute("data-adda-inbox", "");
    if (isNew || changed) document.dispatchEvent(new CustomEvent("adda-pin"));
  }

  // Until it has loaded, the popup that Adda opened cannot be recognized by its
  // search box. Keep it out of sight, or it would flash on the right.
  function hideLoading() {
    if (!inboxLoading || lastTouch > inboxOpenedAt || performance.now() - inboxOpenedAt > INBOX_LOADING) return;
    for (const el of document.querySelectorAll('[role="dialog"]')) {
      if (el.closest("[data-adda-chat], [data-adda-inbox-copy]") || el.querySelector(CLOSE_CHAT) || !el.offsetHeight) continue;
      if (el.getBoundingClientRect().width > 480) continue;
      markInboxShells(el);
      el.setAttribute("data-adda-inbox-shell", "box");
    }
  }

  // The list is already there, so the Messenger button would only close it.
  // It goes to the search box of the list instead.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "keydown", "keyup"]) {
    addEventListener(
      type,
      (e) => {
        if (!e.isTrusted || !(e.target instanceof Element) || !e.target.closest(INBOX_BUTTON)) return;
        if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ") return;
        if (!document.querySelector("[data-adda-inbox], [data-adda-inbox-copy]")) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type === "click" || type === "keydown") document.querySelector("[data-adda-inbox]")?.querySelector(INBOX_SEARCH)?.focus();
      },
      true
    );
  }

  // Search results and the other tabs come with a scroller of their own.
  function unstretchInbox(list) {
    for (const name of ["data-adda-col", "data-adda-fill"]) {
      list.removeAttribute(name);
      list.querySelectorAll(`[${name}]`).forEach((el) => el.removeAttribute(name));
    }
    inboxScroller = null;
  }

  function unmarkInbox() {
    for (const el of document.querySelectorAll("[data-adda-inbox-shell]")) el.removeAttribute("data-adda-inbox-shell");
    // Facebook keeps the popup and places it with a transform. Left lifted, it
    // would open partly outside the window.
    for (const el of document.querySelectorAll('[data-adda-lift="inbox"]')) el.removeAttribute("data-adda-lift");
    for (const list of document.querySelectorAll("[data-adda-inbox]")) {
      list.removeAttribute("data-adda-inbox");
      unstretchInbox(list);
    }
    inboxScroller = null;
  }

  // Stands in for the list while Facebook builds a new one.
  function showCopy() {
    if (!inboxList || inboxCopy) return;
    const copy = inboxList.cloneNode(true);
    const searching = !!inboxList.querySelector("input")?.value;
    inboxList = null;
    inboxReopened = true;
    copy.removeAttribute("data-adda-inbox");
    copy.setAttribute("data-adda-inbox-copy", "");
    copy.setAttribute("aria-hidden", "true");
    copy.inert = true;
    document.body.append(copy);
    const scroller = findScroller(copy);
    if (scroller) {
      stretch(copy, scroller);
      scroller.scrollTop = inboxTop;
    }
    if (searching) inboxTop = 0; // that was the place in the results
    inboxCopy = copy;
    setTimeout(() => inboxCopy === copy && hideCopy(), 5000);
  }

  function hideCopy() {
    inboxCopy?.remove();
    inboxCopy = null;
  }

  // Another popup of Facebook's is open. Opening ours would close it.
  function otherPopup() {
    return [...document.querySelectorAll('[role="dialog"], [role="menu"]')].some(
      (el) => !el.closest("[data-adda-chat], [data-adda-inbox-copy]") && !el.querySelector(CLOSE_CHAT) && el.offsetHeight > 0 && el.checkVisibility({ visibilityProperty: true })
    );
  }

  function retryInbox(delay) {
    clearTimeout(inboxTimer);
    inboxTimer = setTimeout(schedule, delay);
  }

  function keepInbox() {
    let list = document.querySelector("[data-adda-inbox]");
    const button = document.querySelector(INBOX_BUTTON);
    // Facebook can keep a closed popup on the page, hidden, or reuse its box.
    // While searching, the search box can go by another name.
    if (!list || !list.offsetHeight || !(list.querySelector(INBOX_SEARCH) || (button?.getAttribute("aria-expanded") === "true" && list.querySelector("input")))) {
      const next = findInbox();
      if (inboxList && !next) showCopy();
      unmarkInbox();
      list = next;
    }
    if (list) {
      markInbox(list);
      inboxSeen = true;
      inboxLoading = false;
      inboxTries = 0;
      inboxList = list;
      if (Math.abs(list.getBoundingClientRect().left - 8) > 2) liftAncestors(list, "inbox");
      if (!inboxScroller?.isConnected || !inboxScroller.offsetHeight) {
        if (inboxScroller) unstretchInbox(list);
        inboxScroller = findScroller(list);
        if (inboxScroller) {
          stretch(list, inboxScroller);
          if (inboxReopened) inboxScroller.scrollTop = inboxTop;
          inboxReopened = false;
          inboxTop = inboxScroller.scrollTop;
        }
      }
      if (inboxScroller) hideCopy();
      return;
    }
    hideLoading();
    const wait = Math.max(lastKey + 1000, lastTouch + 300, inboxLoading ? inboxOpenedAt + INBOX_LOADING : 0) - performance.now();
    if (wait > 0) return retryInbox(wait + 20);
    if (!button || button.getAttribute("aria-expanded") === "true" || otherPopup()) return retryInbox(1000);
    if (inboxTries >= 3) {
      if (!inboxSeen) {
        inboxFailed = true;
        schedule();
      }
      return;
    }
    inboxTries++;
    inboxLoading = true;
    inboxOpenedAt = performance.now();
    // A chat's message box, or a field such as "To" in a new message.
    const box = document.activeElement?.closest('[data-adda-chat] [role="textbox"], input, textarea');
    const selection = getSelection();
    const range = box && selection.rangeCount && box.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    inboxReturn = box && { box, range };
    // Facebook remembers what had the cursor and puts it back there when the
    // popup closes. In a message box that would mark the chat as seen.
    box?.blur();
    button.click();
    setTimeout(() => {
      if (lastTouch < inboxOpenedAt && document.activeElement === document.body) returnCursor();
    }, 600);
    retryInbox(INBOX_LOADING + 100);
  }

  // Puts the popup back as Facebook had it, and closes it if it is still open.
  function releaseInbox() {
    const button = document.querySelector(INBOX_BUTTON);
    const wasOpen = (!!inboxList?.isConnected && inboxList.offsetHeight > 0) || (inboxLoading && button?.getAttribute("aria-expanded") === "true");
    clearTimeout(inboxTimer);
    hideCopy();
    inboxList = null;
    inboxLoading = false;
    if (document.querySelector('[data-adda-inbox], [data-adda-inbox-shell], [data-adda-lift="inbox"]')) unmarkInbox();
    if (wasOpen) button?.click();
  }

  function unseat(card) {
    card.removeAttribute("data-adda-seat");
    card.style.removeProperty("--adda-left");
    card.style.removeProperty("--adda-seat-width");
  }

  function seat(card, kind, left, width) {
    setAttr(card, "data-adda-seat", kind);
    card.style.setProperty("--adda-left", `${Math.round(left)}px`);
    card.style.setProperty("--adda-seat-width", `${width}px`);
    if (card.querySelector(":scope > .adda-tuck")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "adda-tuck";
    button.setAttribute("aria-label", "Fold this chat to the side");
    button.title = "Fold to the side";
    card.append(button);
  }

  // ---------- Which chats are on screen ----------

  // Facebook keeps minimized chats on the page, only hidden.
  const shown = new Set();
  const openedAt = new WeakMap(); // chat card -> order of opening, oldest on top
  const isShown = (card) => card.isConnected && card.checkVisibility({ visibilityProperty: true }) && card.offsetHeight > 0;

  function onScreen(cards) {
    const fresh = [];
    for (const card of shown) if (!card.isConnected) shown.delete(card);
    // Facebook puts the newest chat first, so go through them backwards.
    const visible = [...cards].reverse().filter((card) => {
      if (card.hasAttribute("data-adda-parked")) return false;
      if (isShown(card)) {
        if (!shown.has(card) && !parkTried.has(card)) {
          // Just opened or brought back.
          tucked.delete(card);
          lastUsed.set(card, ++useCount);
          openedAt.set(card, useCount);
          fresh.push(card);
        }
        shown.add(card);
        return true;
      }
      shown.delete(card);
      parkTried.delete(card);
      return false;
    });
    visible.sort((a, b) => openedAt.get(a) - openedAt.get(b));
    chooseOpen(visible, fresh);
    return visible;
  }

  // Hiding a chat or the Messenger list changes nothing that the page observer
  // below can see.
  setInterval(() => {
    if (document.hidden || !settings.on || !settings.panel) return;
    if (inboxList && !inboxList.offsetHeight) return schedule();
    for (const card of document.querySelectorAll("[data-adda-chat]:not([data-adda-parked])")) {
      if (isShown(card) !== shown.has(card)) return schedule();
    }
  }, 300);

  function updateChats() {
    if (!settings.on || !settings.panel) return;

    for (const card of document.querySelectorAll("[data-adda-chat]")) {
      if (card.querySelectorAll(CLOSE_CHAT).length !== 1) releaseChat(card);
    }

    let cards = [];
    for (const button of document.querySelectorAll(CLOSE_CHAT)) {
      let card = button.closest("[data-adda-chat]");
      if (!card) {
        card = findChatCard(button);
        if (!card) continue;
        markHead(card, button);
        markShells(card);
        card.setAttribute("data-adda-chat", "");
        liftAncestors(card);
      } else if (!card.querySelector("[data-adda-head]")) {
        markHead(card, button);
      }
      cards.push(card);
    }

    cards = parkExtraChats(onScreen(cards));
    const { width, inbox } = seats();
    const folded = cards.filter((card) => (width ? tucked.has(card) : card !== openCard));
    const open = cards.filter((card) => !folded.includes(card));
    const start = firstSeat(open.length, folded.length, width, inbox);
    cards.forEach((card) => {
      const isOpen = open.includes(card);
      // In the side panel the open chat sits below the folded ones. At the table
      // open chats share the top row and folded ones have a column of their own.
      const index = isOpen ? (width ? 0 : folded.length) : folded.indexOf(card);
      card.style.setProperty("--adda-index", index);
      card.style.setProperty("--adda-folded-count", width ? 0 : folded.length);
      if (!width) {
        unseat(card);
        card.querySelector(":scope > .adda-tuck")?.remove();
      } else if (isOpen) seat(card, "open", start + open.indexOf(card) * (width + SEAT_GAP), width);
      else seat(card, "side", root.clientWidth - SEAT_RAIL - SEAT_SIDE, width);

      markField(card);
      if (!scrollers.get(card)?.isConnected) {
        const scroller = findScroller(card);
        if (scroller) {
          followEnd(scroller);
          scroller.setAttribute("data-adda-list", "");
          stretch(card, scroller);
          scrollers.set(card, scroller);
        }
      }
      if (scrollers.has(card)) markFoot(card, scrollers.get(card));
      if (isOpen) unfold(card);
      else fold(card);
      const expectedTop = 72 + 76 * index; // see the sizes at the top of layout.css
      if (!card.getAnimations().length && Math.abs(card.getBoundingClientRect().top - expectedTop) > 2) liftAncestors(card);
    });

    root.toggleAttribute("data-adda-chatting", cards.length > 0);
    // With the list on the left the table stays set even with no chat open.
    if (inbox) setAttr(root, "data-adda-table", "inbox");
    else if (width && cards.length) setAttr(root, "data-adda-table", "");
    else root.removeAttribute("data-adda-table");
    if (inbox) keepInbox();
    else releaseInbox();
  }

  // ---------- Message bubbles ----------

  let seenText = new WeakSet();

  function clearBubbles() {
    document.querySelectorAll("[data-adda-bubble]").forEach((el) => el.removeAttribute("data-adda-bubble"));
    document.querySelectorAll("[data-adda-status]").forEach((el) => el.removeAttribute("data-adda-status"));
    document.querySelectorAll("[data-adda-note]").forEach((el) => el.removeAttribute("data-adda-note"));
    seenText = new WeakSet();
  }

  // ---------- Sent, delivered, seen ----------

  const STATUS = /^(?:message )?(sending|sent|delivered|seen)\b/i;

  // Facebook often shows the status as a tiny icon whose name is only in its
  // label. Put that name next to the icon. Status it writes as text is a note.
  // In a group every person who has seen a message gets a tiny picture. One
  // label for the whole line: two names, or a count when there are more.
  function joinSeen(found, seen) {
    const lines = [];
    for (const item of seen) {
      item.r = item.host.getBoundingClientRect();
      item.middle = item.r.top + item.r.height / 2;
      const line = lines.find((l) => Math.abs(l[0].middle - item.middle) < 8);
      if (line) line.push(item);
      else lines.push([item]);
    }
    for (const line of lines) {
      line.sort((a, b) => a.r.left - b.r.left);
      let box = line[0].host.parentElement;
      while (box.parentElement && !line.every((item) => box.contains(item.host))) box = box.parentElement;
      // Facebook sums up the people it has no room for as "+3".
      const more = line.length > 1 && [...box.querySelectorAll("*")].find((el) => !el.firstElementChild && /^\+\d+$/.test(el.textContent.trim()));
      const count = line.length + (more ? Number(more.textContent.trim().slice(1)) : 0);
      const moreIsFirst = more && more.getBoundingClientRect().left < line[0].r.left;
      const names = line.map((item) => item.who);
      found.set(moreIsFirst ? more : line[0].host, `Seen by ${count > 2 ? count : names.join(", ")}`);
    }
  }

  function markStatus(list) {
    const found = new Map();
    const seen = [];
    for (const el of list.querySelectorAll("[aria-label], [title], img[alt], svg > title")) {
      if (el.closest("[data-adda-bubble]")) continue;
      const isTitle = el.localName === "title";
      const name = isTitle ? el.textContent : el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "";
      const word = name.trim().match(STATUS)?.[1];
      if (!word) continue;
      const icon = isTitle ? el.parentElement : el;
      const r = icon.getBoundingClientRect();
      if (!r.width || r.width > 40 || r.height > 24 || icon.textContent.trim().length > (isTitle ? name.trim().length : 0)) continue;
      const host = icon instanceof HTMLElement && icon.localName !== "img" ? icon : icon.parentElement;
      if ([...found.keys(), ...seen.map((s) => s.host)].some((h) => h.contains(host) || host.contains(h))) continue;
      // "Seen" alone could be read as "you have seen it", so say who.
      const names = name.trim().match(/^seen by (.+)/i)?.[1].split(/\s+/) ?? [];
      const who = names.find((n) => !/^(md|mst|mohammad|mohammed|muhammad|mr|mrs|ms|dr)\.?$/i.test(n)) ?? names[0] ?? "them";
      if (/seen/i.test(word)) seen.push({ host, who });
      else found.set(host, word[0].toUpperCase() + word.slice(1).toLowerCase());
    }
    joinSeen(found, seen);
    for (const el of list.querySelectorAll("[data-adda-status]")) {
      if (!found.has(el)) el.removeAttribute("data-adda-status");
    }
    found.forEach((word, el) => setAttr(el, "data-adda-status", word));
  }

  // Small lines such as "Sent 1m ago" or the time are not messages.
  function isNote(text) {
    let el = text;
    while (el.firstElementChild && ![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.data.trim())) {
      el = el.firstElementChild;
    }
    return parseFloat(getComputedStyle(el).fontSize) < 14;
  }

  function roomColor() {
    const hex = getComputedStyle(root).getPropertyValue("--adda-room").trim();
    return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  }

  function hasFill(cs) {
    if (cs.backgroundImage !== "none") return true;
    return cs.backgroundColor !== "transparent" && !/,\s*0\)$/.test(cs.backgroundColor);
  }

  function markBubbles(list) {
    const room = roomColor();
    for (const text of list.querySelectorAll('[dir="auto"]')) {
      if (seenText.has(text)) continue;
      const lane = (text.closest('[role="row"]') || list).getBoundingClientRect();
      if (!lane.width || !text.getBoundingClientRect().width) continue;
      seenText.add(text);
      if (!text.closest("[data-adda-bubble]") && isNote(text)) {
        text.setAttribute("data-adda-note", "");
        continue;
      }
      let el = text;
      for (let depth = 0; depth < 7 && el && el !== list; depth++, el = el.parentElement) {
        if (el.hasAttribute("data-adda-bubble")) break;
        const r = el.getBoundingClientRect();
        if (r.width > lane.width * 0.92) break;
        const cs = getComputedStyle(el);
        // Rows are painted in the panel color. That is not a bubble.
        if (!hasFill(cs) || (cs.backgroundImage === "none" && cs.backgroundColor === room)) continue;
        const mine = lane.right - r.right < r.left - lane.left;
        el.setAttribute("data-adda-bubble", mine ? "mine" : "theirs");
        break;
      }
      // Checked last, so a real message that says "sent" stays a bubble.
      if (!text.closest("[data-adda-bubble]") && STATUS.test(text.textContent.trim())) text.setAttribute("data-adda-note", "");
    }
  }

  function updateBubbles() {
    if (!settings.on) return;
    for (const card of document.querySelectorAll("[data-adda-chat]")) {
      const list = scrollers.get(card);
      if (!list || !shown.has(card)) continue;
      markBubbles(list);
      markStatus(list);
      AddaUnread.track(card, list);
    }
    AddaUnread.sweep();
    if (location.pathname.startsWith("/messages")) {
      document.querySelectorAll('[role="main"] [role="row"]').forEach(markBubbles);
    }
  }

  // ---------- Menus ----------

  function partForLink(link) {
    let url;
    try {
      url = new URL(link.href, location.href);
    } catch {
      return "extra";
    }
    if (!/(^|\.)facebook\.com$/.test(url.hostname)) return "extra";
    const path = url.pathname;
    if (/^\/(reel|reels|watch)(\/|$)/.test(path)) return "reels";
    if (/^\/(marketplace|gaming|games)(\/|$)/.test(path)) return "market";
    if (/^\/(friends|saved)(\/|$)/.test(path)) return "keep";
    if (/^\/groups\/?(feed\/?)?$/.test(path)) return "keep";
    if (path === "/") return "keep";
    return "extra";
  }

  const menuItem = (el) => {
    const li = el.closest("li");
    return li && !li.querySelector("li") ? li : el;
  };

  function updateMenus() {
    for (const link of document.querySelectorAll('[role="banner"] [role="navigation"] a[href]')) {
      const part = partForLink(link);
      if (part === "reels" || part === "market") setAttr(menuItem(link), "data-adda-part", part);
    }

    for (const nav of document.querySelectorAll('[role="navigation"]')) {
      if (nav.closest('[role="banner"]')) continue;
      // Groups, Friends and others have their own sidebars. Leave those alone.
      const isHomeMenu =
        location.pathname === "/" && !!nav.querySelector('a[href*="/friends"]') && !!nav.querySelector('a[href*="/groups"]');
      nav.toggleAttribute("data-adda-nav", isHomeMenu);
      if (!isHomeMenu) {
        nav.querySelectorAll("[data-adda-part]").forEach((el) => el.removeAttribute("data-adda-part"));
        continue;
      }
      const links = [...nav.querySelectorAll("a[href]")];
      links.forEach((link, i) => {
        // The first entry is always the person's own profile.
        setAttr(menuItem(link), "data-adda-part", i === 0 ? "keep" : partForLink(link));
      });
      for (const button of nav.querySelectorAll('[role="button"]')) {
        if (!button.closest("a") && !button.querySelector("a") && !button.closest('[data-adda-part="keep"]')) {
          setAttr(menuItem(button), "data-adda-part", "extra");
        }
      }
    }
  }

  // ---------- Feed ----------

  function distinct(scope, selector, key) {
    return new Set([...scope.querySelectorAll(selector)].map(key).filter(Boolean)).size;
  }

  const linkPath = (a) => a.pathname;
  const storyOwner = (a) => a.pathname.split("/")[2];
  const reelId = (a) => a.pathname.match(/^\/reel\/(\d+)/)?.[1];

  // Grow to the wrapper that holds only this element, so no empty gap stays.
  function outerWrapper(el, stop) {
    while (el.parentElement && el.parentElement !== stop && !el.parentElement.matches('[role="main"], [role="complementary"]')) {
      const siblings = [...el.parentElement.children].filter((c) => c !== el && c.getBoundingClientRect().height > 1);
      if (siblings.length) break;
      el = el.parentElement;
    }
    return el;
  }

  function updateFeed() {
    const main = document.querySelector('[role="main"]');
    main?.toggleAttribute("data-adda-home", location.pathname === "/");
    if (location.pathname !== "/") return;
    if (!main) return;

    // The story row above the feed is not a feed unit.
    for (const link of main.querySelectorAll('a[href*="/stories/"]')) {
      if (link.closest(`[data-adda-part], ${FEED_UNIT}`)) continue;
      let row = link;
      while (row && row !== main && distinct(row, 'a[href*="/stories/"]', linkPath) < 3) row = row.parentElement;
      if (!row || row === main || row.querySelector(FEED_UNIT)) continue;
      const r = row.getBoundingClientRect();
      if (r.height > 0 && r.height <= 330) setAttr(outerWrapper(row, main), "data-adda-part", "stories");
    }

    const hasTopRow = [...main.querySelectorAll('[data-adda-part="stories"]')].some((el) => !el.closest(FEED_UNIT));

    for (const unit of main.querySelectorAll(FEED_UNIT)) {
      // A second story row is only a repeat when there is one above the feed.
      if (unit.dataset.addaPart === "stories" && hasTopRow) setAttr(unit, "data-adda-part", "stories-repeat");
      if (unit.closest("[data-adda-part]")) continue;
      if (distinct(unit, 'a[href*="/stories/"]', storyOwner) >= 3) {
        setAttr(unit, "data-adda-part", hasTopRow ? "stories-repeat" : "stories");
      }
      else if (distinct(unit, 'a[href*="/reel/"]', reelId) >= 3) setAttr(unit, "data-adda-part", "reels");
      else if (unit.querySelectorAll('[role="button"][aria-label^="Add friend" i]').length >= 3) {
        setAttr(unit, "data-adda-part", "suggest");
      }
    }
  }

  function updateRightSide() {
    for (const side of document.querySelectorAll('[role="complementary"]')) {
      side.toggleAttribute("data-adda-contacts", location.pathname === "/");
      if (location.pathname !== "/") continue;
      const ad = side.querySelector('a[rel*="nofollow"][target="_blank"], a[aria-label="Advertiser"]');
      if (!ad || ad.closest("[data-adda-part]")) continue;
      // The ad box is the largest wrapper with a single heading of its own.
      let box = ad;
      while (box.parentElement !== side && box.parentElement.querySelectorAll("h2, h3").length <= 1) box = box.parentElement;
      if (box.querySelector("h2, h3")) setAttr(box, "data-adda-part", "ads");
    }
  }

  // ---------- Run on page changes ----------

  let framePending = false;
  let slowPending = false;

  function fastPass() {
    framePending = false;
    updateChats();
    updateBubbles();
    updateMenus();
  }

  function slowPass() {
    slowPending = false;
    if (!settings.on) return;
    updateFeed();
    updateRightSide();
  }

  function schedule() {
    if (!framePending) {
      framePending = true;
      requestAnimationFrame(fastPass);
    }
    if (!slowPending) {
      slowPending = true;
      setTimeout(slowPass, 250);
    }
  }

  new MutationObserver(() => {
    if (inboxLoading) hideLoading(); // before it is painted, not a frame later
    schedule();
  }).observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-label"], // a status icon can change from sent to delivered
  });
  addEventListener("resize", schedule);
  AddaUnread.onChange(schedule);
  applySettings();

  // ---------- Layout report ----------
  // For fixing the design after Facebook changes something. Contains element
  // types, sizes and colors only: no names, messages, links or photos.

  const SAFE_WORDS = /^(close|minimi[sz]e|message|messages|start|stories|reels|home|new|choose|attach|marketplace|groups|friends|shortcuts|facebook)$/i;

  function describe(el, depth, lines) {
    if (depth > 40 || lines.length > 1500) return;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const label = (el.getAttribute("aria-label") || "").split(/\s/)[0];
    const marks = [...el.attributes].filter((a) => a.name.startsWith("data-adda")).map((a) => `${a.name.slice(10)}=${a.value}`);
    lines.push(
      [
        " ".repeat(depth) + el.tagName.toLowerCase(),
        el.getAttribute("role") || "-",
        label ? (SAFE_WORDS.test(label) ? label : "*") : "-",
        `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`,
        cs.position,
        cs.display + (cs.display.includes("flex") ? ":" + cs.flexDirection : "") + (cs.visibility === "visible" ? "" : " " + cs.visibility) + (cs.opacity === "1" ? "" : " opacity " + cs.opacity) + (el.style.transform ? " placed" : ""),
        cs.overflowY,
        cs.backgroundColor + (cs.backgroundImage !== "none" ? "+image" : ""),
        marks.join(" "),
      ].join(" | ")
    );
    if (el.tagName.toLowerCase() === "svg") return;
    for (const child of el.children) describe(child, depth + 1, lines);
  }

  // What Adda could not find on this page, in words for the settings window.
  function findProblems() {
    const problems = [];
    if (!settings.on) return problems;
    if (!root.classList.contains("__fb-dark-mode")) problems.push("Turn on dark mode in Facebook. Adda is made for it.");
    if (root.lang && !root.lang.startsWith("en")) problems.push("Set Facebook to English. Adda finds some buttons by their names.");
    const isHome = location.pathname === "/";
    if (isHome && !document.querySelector("[data-adda-home]")) problems.push("The feed was not found.");
    if (isHome && innerWidth > 1100 && !document.querySelector("[data-adda-nav]")) problems.push("The menu on the left was not found.");
    if (settings.panel) {
      for (const button of document.querySelectorAll(CLOSE_CHAT)) {
        if (!button.checkVisibility({ visibilityProperty: true }) || button.closest("[data-adda-parked]")) continue;
        const card = button.closest("[data-adda-chat]");
        if (!card) problems.push("An open chat was not recognized.");
        else if (!card.querySelector("[data-adda-head]") || !scrollers.has(card)) problems.push("Part of an open chat was not found.");
      }
    }
    return [...new Set(problems)];
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message === "adda-check") return void reply({ problems: findProblems(), chats: document.querySelectorAll("[data-adda-chat]").length });
    if (message !== "adda-report") return;
    const lines = [`window ${innerWidth}x${innerHeight}, dark ${root.classList.contains("__fb-dark-mode")}, ${JSON.stringify(settings)}`];
    const targets = [
      ...document.querySelectorAll("[data-adda-chat]"),
      ...[...document.querySelectorAll(CLOSE_CHAT)].filter((b) => !b.closest("[data-adda-chat]")).map((b) => {
        let el = b;
        for (let i = 0; i < 10 && el.parentElement !== document.body; i++) el = el.parentElement;
        return el;
      }),
      ...document.querySelectorAll('[role="navigation"]'),
      // With the wrappers it came out of.
      ...[...document.querySelectorAll("[data-adda-inbox]")].map((el) => {
        while (el.parentElement !== document.body && !el.parentElement.querySelector(INBOX_BUTTON)) el = el.parentElement;
        return el;
      }),
    ];
    for (const el of targets) {
      lines.push("----");
      describe(el, 0, lines);
    }
    lines.push("---- status words and icons, last 12");
    const spots = [...document.querySelectorAll("[data-adda-list] :is([aria-label], [title], title, [data-adda-note])")];
    const words = spots
      .map((el) => {
        const text = el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent;
        const word = text.trim().match(STATUS)?.[1];
        return word && `${el.localName}: ${word}${el.hasAttribute("data-adda-note") ? " (written by Facebook)" : ""}`;
      })
      .filter(Boolean);
    lines.push(...words.slice(-12), "---- what the page knows");
    document.addEventListener("adda-probe-result", (e) => lines.push(String(e.detail)), { once: true });
    document.dispatchEvent(new CustomEvent("adda-probe"));
    reply(lines.join("\n"));
  });
})();
