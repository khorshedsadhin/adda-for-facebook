# Contributing

Thanks for helping with Adda.

## Set up

1. Fork and clone the repository.
2. Load the folder in `chrome://extensions` with **Load unpacked**.
3. After each edit, click reload on the extension card, then refresh Facebook.

There is nothing to install and no build step.

## Guidelines

- **Never select by Facebook's CSS classes.** They change often. Use roles, labels, links and sizes, then mark the element with a `data-adda-*` attribute.
- **Keep looks in CSS.** `src/content/content.js` finds and marks elements. `src/styles/` decides how they look.
- **Prefer Facebook's design tokens** when changing colors. See the top of `src/styles/theme.css`.
- **Keep it private.** No network requests, no analytics, no new permissions without discussing it in an issue first.
- **Keep it small.** No frameworks or dependencies.

## Before you open a pull request

Check these on Facebook with a real chat:

- One chat, two chats, and opening a third
- Switching between the open chat and a folded one
- With the feed hidden: the Messenger list stays on the left (also after opening a chat from it, or the notifications), typing is not interrupted, chats side by side, folding and unfolding, and typing in one while another gets a message (it must not show "Seen")
- In that Messenger list: the menu behind the three dots opens and its items work, search results show and scroll, the tabs work, and a new message keeps the cursor in "To"
- A new message in a folded chat: it is counted, and the other person does not see "Seen"
- Sending and receiving a message
- Bangla and English messages
- Turning Adda off and on in the settings window

Say what you changed and why. For visual changes, add before and after screenshots with names and messages covered.
