// Shared by the content script and the popup.
// Each "hide" key matches a data-adda-hide word used in layout.css.
const ADDA_DEFAULTS = {
  on: true,
  panel: true,
  hold: true,
  maxChats: 2, // how many chats stay on screen: one open, the rest folded
  feed: false,
  stories: false,
  reels: true,
  market: true,
  suggest: true,
  extra: true,
  ads: true,
};

const ADDA_HIDE_KEYS = ["feed", "stories", "reels", "market", "suggest", "extra", "ads"];
