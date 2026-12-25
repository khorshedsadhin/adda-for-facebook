// Shared by the content script and the popup.
// Each "hide" key matches a data-adda-hide word used in layout.css.
const ADDA_DEFAULTS = {
  on: true,
  panel: true,
  hold: true,
  stories: false,
  reels: true,
  market: true,
  suggest: true,
  extra: true,
  ads: true,
};

const ADDA_HIDE_KEYS = ["stories", "reels", "market", "suggest", "extra", "ads"];
