// Keeps an open chat from being marked as seen by itself, and shows whether it
// has unread messages.
//
// Facebook marks a chat as seen while its message box has focus. So the box is
// put to rest shortly after the last key press, and when the window loses
// focus. Nothing is blocked or changed on the network.
const AddaUnread = (() => {
  const REST_AFTER = 4000;
  const LOADING_TIME = 1500; // messages that appear this early are old ones
  const BOX = '[role="textbox"][contenteditable="true"]';
  const CARD = "[data-adda-chat]";
  const CLOSE_CHAT = '[role="button"][aria-label^="Close chat" i]';
  const OPENED_BY_PERSON = 5000; // a chat can take a few seconds to appear after a click
  const PAGE_START = 8000; // chats restored after a refresh are not new

  let enabled = false; // watch for new messages
  let holding = false; // and keep chats from being marked as seen by themselves
  let notify = () => {};
  let resting = null; // { box, range } of the box we last put to rest
  let restTimer = 0;
  // card -> { strip, text, button, fresh, label, last, lastSide, readyAt, waiting, changedAt }
  // waiting: not opened by the person, so its last message may be unread.
  const chats = new Map();

  // ---------- Did the person do this, or Facebook? ----------

  const lastInside = new WeakMap(); // chat card -> the last action inside it
  let lastOutside = -Infinity; // the last action that was not inside a chat
  let quietUntil = 0;
  const refused = new WeakMap(); // box -> { times, at }: how often its own focus was refused lately

  function noteAction(e) {
    if (!e.isTrusted) return; // clicks made by Adda or Facebook
    // Clicking around in posts never opens a chat.
    if (e.target instanceof Element && e.target.closest('[aria-posinset], [role="article"], .adda-fold, .adda-tuck')) return;
    const card = e.target instanceof Element && e.target.closest(CARD);
    if (card) lastInside.set(card, performance.now());
    else lastOutside = performance.now();
  }

  // Typing in one chat does not open another.
  const byPerson = () => performance.now() - lastOutside < OPENED_BY_PERSON;
  // Typing in one chat says nothing about another one, open or folded.
  const wants = (box) => {
    const card = box.closest(`${CARD}:not([data-adda-folded])`);
    return performance.now() - Math.max(lastOutside, lastInside.get(card) ?? -Infinity) < OPENED_BY_PERSON;
  };
  const settling = () => performance.now() < Math.max(PAGE_START, quietUntil);

  function inChatPopup(box) {
    if (box.closest(CARD)) return true;
    if (box.closest('[role="main"], [role="dialog"], [role="article"]')) return false;
    for (let el = box.parentElement; el && el !== document.body; el = el.parentElement) {
      if (el.getBoundingClientRect().width > 700) return false;
      if (el.querySelector(CLOSE_CHAT)) return true;
    }
    return false;
  }

  function activeBox() {
    const el = document.activeElement;
    return el?.matches(BOX) && el.closest(CARD) ? el : null;
  }

  // ---------- Status strip ----------

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  // In words, or "" when all is read.
  function status(card) {
    const chat = chats.get(card);
    const count = chat?.fresh.size;
    if (!count) return "";
    // Without having watched them arrive, unread messages cannot be counted.
    return chat.label ? (count > 1 ? "New messages" : chat.label) : `${count} new`;
  }

  function render(card) {
    notify();
    const chat = chats.get(card);
    if (!chat?.strip) return;
    const count = chat.fresh.size;
    chat.strip.toggleAttribute("data-unread", count > 0);
    setText(chat.text, status(card) || "All read");
    chat.button.hidden = !count;
    chat.strip.style.top = `${card.querySelector("[data-adda-head]")?.offsetHeight ?? 0}px`;
    if (!chat.strip.isConnected) card.append(chat.strip);
  }

  function addStrip(card, chat) {
    if (!holding || chat.strip) return;
    chat.strip = document.createElement("div");
    chat.strip.className = "adda-strip";
    chat.text = document.createElement("span");
    chat.text.setAttribute("role", "status");
    chat.button = document.createElement("button");
    chat.button.type = "button";
    chat.button.textContent = "Mark as seen";
    chat.button.addEventListener("click", () => {
      const box = card.querySelector(BOX);
      if (document.activeElement === box) box.blur();
      markRead(card);
      box?.focus();
    });
    chat.strip.append(chat.text, chat.button);
  }

  function markRead(card) {
    const chat = chats.get(card);
    if (!chat) return;
    chat.fresh.forEach((el) => el.removeAttribute("data-adda-new"));
    chat.fresh.clear();
    chat.waiting = false;
    chat.label = "";
    chat.changedAt = Date.now();
    addStrip(card, chat);
    render(card);
    chat.judged = true;
    if (holding) remember(card, "read");
  }

  function flagLast(card, label) {
    const chat = chats.get(card);
    if (chat.fresh.size && chat.label === label) return;
    chat.judged = true;
    chat.last.setAttribute("data-adda-new", "");
    chat.fresh.add(chat.last);
    chat.label = label;
    chat.changedAt = Date.now();
    addStrip(card, chat);
    render(card);
  }

  // ---------- Remembering across refreshes ----------

  // Kept on this computer only, as scrambled numbers: no names, no messages.
  let memory = {};
  const memoryReady = chrome.storage.local.get({ chats: {} }).then((saved) => (memory = saved.chats));

  function scramble(text) {
    let h = 5381;
    for (const c of text) h = ((h * 33) ^ c.codePointAt(0)) >>> 0;
    return h.toString(36);
  }

  function chatName(card) {
    const head = card.querySelector("[data-adda-head]");
    const walker = head && document.createTreeWalker(head, NodeFilter.SHOW_TEXT);
    while (walker?.nextNode()) {
      const text = walker.currentNode.data.trim();
      if (text) return text;
    }
    return "";
  }

  // Identifies the end of a chat: the last text, plus how many photos or
  // videos follow it.
  function endOf(card) {
    const list = card.querySelector("[data-adda-list]");
    if (!list) return "";
    const messages = messagesIn(list).sort((a, b) => b.r.bottom - a.r.bottom);
    let media = 0;
    let top = Infinity;
    for (const { el, r } of messages) {
      if (el.hasAttribute("data-adda-bubble")) return `${scramble(el.textContent)}-${media}`;
      if (r.bottom <= top + 1) media++;
      top = Math.min(top, r.top);
    }
    return `-${media}`;
  }

  async function remember(card, state) {
    const name = chatName(card);
    const end = endOf(card);
    if (!name || !end) return;
    await memoryReady;
    const key = scramble(name);
    if (memory[key]?.end === end && memory[key].state === state) return;
    delete memory[key]; // re-adding moves it to the end, so the oldest go first
    memory[key] = { end, state };
    for (const old of Object.keys(memory).slice(0, -200)) delete memory[old];
    if (!chrome.runtime?.id) return; // Adda was reloaded, this tab still runs the old copy
    chrome.storage.local.set({ chats: memory });
  }

  // ---------- Checking against the Messenger list ----------

  // While the list is open it shows Facebook's own answer: an unread chat has
  // a bold preview line under the name.
  function unreadInList(name) {
    const quoted = name.includes('"') ? `'${name}'` : `"${name}"`;
    if (name.includes('"') && name.includes("'")) return null;
    const hits = document.evaluate(`//*[text()[normalize-space()=${quoted}]]`, document.body, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE);
    for (let i = 0; i < hits.snapshotLength; i++) {
      const el = hits.snapshotItem(i);
      if (el.closest(`${CARD}, [aria-posinset], [role="article"], [data-adda-contacts]`)) continue;
      const nameBox = el.getBoundingClientRect();
      if (!nameBox.width) continue;
      let row = el;
      while (row && row.getBoundingClientRect().height < 48) row = row.parentElement;
      const size = row?.getBoundingClientRect();
      if (!size || size.height > 110 || size.width > 700) continue;
      const preview = [...row.querySelectorAll("*")].filter((e) => {
        const own = [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && /[\p{L}\p{N}]/u.test(n.data));
        const r = e.getBoundingClientRect();
        return own && r.width > 1 && r.height > 1 && r.top >= nameBox.bottom - 4;
      });
      if (preview.length) return preview.some((e) => parseInt(getComputedStyle(e).fontWeight) >= 600);
    }
    return null;
  }

  setInterval(() => {
    if (!enabled || document.hidden) return;
    for (const [card, chat] of chats) {
      // Give the list a moment to catch up after any change.
      if (!card.isConnected || !card.checkVisibility({ visibilityProperty: true }) || !chat.last?.isConnected || Date.now() < Math.max(chat.readyAt, (chat.changedAt ?? 0) + 3000)) continue;
      if (inView(card) || activeBox()?.closest(CARD) === card) continue;
      const name = chatName(card);
      const unread = name ? unreadInList(name) : null;
      if (unread === true && chat.lastSide === "theirs" && (!chat.fresh.size || chat.label === "May be unread")) {
        chat.waiting = true;
        flagLast(card, "Unread");
        remember(card, "unread");
      } else if (unread === false && (chat.fresh.size || !chat.judged)) {
        markRead(card);
      }
    }
  }, 1000);

  // ---------- Spotting new messages ----------

  // Without holding back, a chat that is open and not folded counts as read.
  const inView = (card) => !holding && !card.hasAttribute("data-adda-folded");

  // Decide once the messages have loaded whether the last one is unread.
  async function judge(card, restored, triesLeft = 20) {
    await memoryReady;
    const chat = chats.get(card);
    if (!enabled || !chat || chat.judged || !card.isConnected || chat.fresh.size) return;
    if (!chat.last || Date.now() < chat.readyAt) {
      if (triesLeft) setTimeout(judge, 500, card, restored, triesLeft - 1);
      return;
    }
    // Opening a chat from the list marks it as seen on Facebook too.
    if (inView(card) || !chat.waiting || activeBox()?.closest(CARD) === card || chat.lastSide !== "theirs") return markRead(card);
    if (!restored) {
      flagLast(card, "New message");
      return remember(card, "unread");
    }
    const known = memory[scramble(chatName(card))];
    if (!known) return flagLast(card, "May be unread");
    if (known.end === endOf(card) && known.state === "read") return markRead(card);
    flagLast(card, "Unread");
    remember(card, "unread");
  }

  // Text bubbles are already marked. Photos, videos, reels, stickers and voice
  // messages are found by size, leaving out the small profile pictures.
  function messagesIn(list) {
    const lane = list.getBoundingClientRect();
    const found = [...list.querySelectorAll("[data-adda-bubble]")].map((el) => ({
      el,
      r: el.getBoundingClientRect(),
      side: el.dataset.addaBubble,
    }));
    for (const el of list.querySelectorAll('img, video, svg, [role="slider"]')) {
      if (el.closest("[data-adda-bubble], [data-adda-status]")) continue;
      const r = el.getBoundingClientRect();
      const left = r.left - lane.left;
      const right = lane.right - r.right;
      const isMedia = r.height >= 60 || (r.height >= 28 && r.width >= 28 && left >= 44 && right >= 44);
      if (isMedia) found.push({ el, r, side: right < left ? "mine" : "theirs" });
    }
    return found;
  }

  // Called after the bubbles in a chat have been marked. A new message is one
  // that shows up below the previous last one. Older history loads above it.
  function track(card, list) {
    if (!enabled) return;
    let chat = chats.get(card);
    if (!chat) {
      const restored = settling();
      chat = { fresh: new Set(), label: "", last: null, lastSide: "", readyAt: 0, waiting: restored || !byPerson() };
      chats.set(card, chat);
      stayAwake(); // the box may have had focus before the chat was recognized
      judge(card, restored);
    }

    const messages = messagesIn(list);
    if (!messages.length) return;
    const last = messages.reduce((a, b) => (b.r.bottom >= a.r.bottom ? b : a));
    if (!chat.readyAt) chat.readyAt = Date.now() + LOADING_TIME;

    if (chat.last?.isConnected && last.el !== chat.last && Date.now() > chat.readyAt) {
      const line = chat.last.getBoundingClientRect().bottom - 1;
      const added = messages.filter((m) => m.r.top >= line);
      const open = inView(card) || (document.hasFocus() && activeBox()?.closest(CARD) === card);
      if (open || (last.side === "mine" && added.length)) {
        markRead(card);
      } else {
        for (const { el, side } of added) {
          if (side !== "theirs") continue;
          el.setAttribute("data-adda-new", "");
          chat.fresh.add(el);
        }
        if (chat.fresh.size) addStrip(card, chat);
        chat.changedAt = Date.now();
        render(card);
        if (chat.fresh.size) remember(card, "unread");
      }
    }
    chat.last = last.el;
    chat.lastSide = last.side;
  }

  // ---------- Resting the message box ----------

  let lastRange = null; // { box, range } of the cursor in the active box

  document.addEventListener("selectionchange", () => {
    const box = holding && activeBox();
    const selection = getSelection();
    if (box && selection.rangeCount && box.contains(selection.anchorNode)) lastRange = { box, range: selection.getRangeAt(0).cloneRange() };
  });

  // Puts the cursor back where it was.
  function wake(box, range) {
    box.focus();
    if (!range?.startContainer.isConnected) return;
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }

  function rest() {
    clearTimeout(restTimer);
    const box = activeBox();
    if (!holding || !box) return;
    const selection = getSelection();
    const range = selection.rangeCount && box.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    box.blur();
    resting = { box, range };
  }

  function stayAwake() {
    clearTimeout(restTimer);
    if (holding && activeBox()) restTimer = setTimeout(rest, REST_AFTER);
  }

  function hasUnread(card) {
    const chat = chats.get(card);
    return !!chat && (chat.waiting || chat.fresh.size > 0);
  }

  addEventListener("blur", (e) => e.target === window && rest(), true);

  addEventListener(
    "focusin",
    (e) => {
      if (!enabled || !e.target.matches?.(BOX)) return;
      // Facebook moved the cursor here by itself. That would mark it as seen.
      const before = refused.get(e.target);
      const times = before && performance.now() - before.at < 2000 ? before.times : 0;
      if ((holding || e.target.closest("[data-adda-folded]")) && !wants(e.target) && times < 3 && inChatPopup(e.target)) {
        refused.set(e.target, { times: times + 1, at: performance.now() });
        e.stopImmediatePropagation();
        const from = e.relatedTarget; // the chat the person was writing in
        const range = from === lastRange?.box ? lastRange.range : null;
        e.target.blur();
        if (from?.matches?.(BOX) && from.closest(CARD)) wake(from, range);
        return;
      }
      const card = e.target.closest(CARD);
      if (!card) return;
      resting = null;
      markRead(card);
      stayAwake();
    },
    true
  );

  // Typing again continues in the box that was put to rest.
  addEventListener(
    "keydown",
    (e) => {
      noteAction(e);
      stayAwake();
      if (!holding || !resting || document.activeElement !== document.body) return;
      if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey || e.altKey) return;
      const { box, range } = resting;
      if (!box.isConnected || hasUnread(box.closest(CARD))) return;
      e.stopImmediatePropagation(); // Facebook has single-key shortcuts
      wake(box, range);
    },
    true
  );

  // Clicking empty space or text in an unread chat, for example to copy it,
  // does not count as opening it. Links, photos and buttons still work.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    addEventListener(
      type,
      (e) => {
        if (!enabled || !(e.target instanceof Element)) return;
        noteAction(e);
        if (!holding) return;
        if (type === "pointerdown") resting = null;
        const card = e.target.closest(CARD);
        if (!card || !hasUnread(card) || !e.target.closest("[data-adda-list]")) return;
        if (e.target.closest('a, button, img, video, [role="button"], [role="link"]')) {
          if (type === "click") markRead(card);
          return;
        }
        e.stopImmediatePropagation();
      },
      true
    );
  }

  function forget(card) {
    const chat = chats.get(card);
    if (!chat) return;
    chat.strip?.remove();
    chat.fresh.forEach((el) => el.removeAttribute("data-adda-new"));
    chats.delete(card);
  }

  return {
    track,
    forget,
    sweep() {
      for (const card of chats.keys()) if (!card.isConnected) chats.delete(card);
    },
    status,
    chatName,
    onChange(callback) {
      notify = callback;
    },
    // The chat was unfolded.
    opened(card) {
      if (!holding) markRead(card);
    },
    setEnabled(value, hold) {
      hold = value && hold;
      if (value === enabled && hold === holding) return;
      clearTimeout(restTimer);
      resting = null;
      [...chats.keys()].forEach(forget);
      enabled = value;
      holding = hold;
      if (!value) return;
      quietUntil = performance.now() + 2000;
      stayAwake();
    },
  };
})();
