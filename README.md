<div align="center">

<img src="assets/icons/128.png" width="96" alt="">

# Adda for Facebook

A browser extension that turns desktop Facebook into a calm place to chat.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Manifest V3](https://img.shields.io/badge/manifest-v3-blue.svg)
![Version 2.0.0](https://img.shields.io/badge/version-2.0.0-blue.svg)

</div>

In Bangla, an *adda* is a long, easy conversation with friends. Adda gives your chats the full height of the window, hides the noisy parts of Facebook, and lets you read a message before it is marked as seen.

It has no server, no account and no tracking. Everything runs in your browser.

## Features

- **Full-height chat panel.** Up to two chats stay open beside the feed. Older ones are minimized, one click away.
- **Seen when you decide.** An open chat is not marked as seen until you click its message box or press **Mark as seen**.
- **Unread status.** Each chat shows what is new, and remembers it after a refresh.
- **A quieter page.** Hide stories, Reels, Marketplace, friend suggestions, extra menu items and the ads beside the feed.
- **Readable Bangla.** Inter and Noto Sans Bengali are built in, with line height that suits Bangla text.

## Install

Adda is not in the Chrome Web Store yet, so you load it by hand.

1. Download this repository with **Code > Download ZIP** and unzip it, or clone it:

   ```sh
   git clone https://github.com/khorshedsadhin/adda-for-facebook.git
   ```

2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Refresh Facebook.

Set Facebook to dark mode and English. If you use another extension that restyles Facebook, such as F.B. Purity, turn it off first.

To change settings, click the Adda icon in the toolbar. Changes apply right away.

## How seen and unread work

Facebook marks a chat as seen while its message box has focus. Adda takes focus away 4 seconds after your last key press, and when you leave the window. It does not block or change any network request.

| What happens | Result |
|---|---|
| You click the message box, press **Mark as seen**, or open a link or photo in the chat | Seen |
| You open a chat from the Messenger list or the full Messenger page | Seen |
| A message arrives within 4 seconds of your typing | Seen |
| Facebook opens a chat by itself for a new message | Stays unseen, shows **New message** |

This relies on how Facebook behaves today, so do not count on it for anything important.

After a refresh, a chat Adda has not met before may say **May be unread**. Opening the Messenger list settles it.

## Privacy

- Adda makes no network requests of its own. Its fonts are built in.
- It runs only on `www.facebook.com`, and its only permission is `storage`.
- It stores your settings and which chats you have read, on your computer only. Chats are stored as short hashes, not as names or messages.

## Known limits

- Facebook must be in dark mode. Light mode is not styled yet.
- Facebook must be in English, because Adda finds some buttons by their labels.
- Sponsored posts inside the feed are not hidden.
- On narrow windows the chat panel can cover part of the feed.

## Project structure

```text
manifest.json            Extension entry point
src/
  content/
    content.js           Finds parts of the page and marks them for the CSS
    unread.js            Holds back "seen" and shows the unread status
    probe.js             Extra details for the layout report
  popup/                 Settings window
  shared/settings.js     Default settings
  styles/
    theme.css            Colors, type and shapes
    layout.css           Hidden parts, chat panel, message bubbles
assets/
  fonts/                 Embedded fonts and their license
  icons/                 Extension icons
```

There is no build step. Edit a file, click reload on the extension card, then refresh Facebook.

## If the layout breaks

Facebook changes its page from time to time. Open Facebook with a chat open, click the Adda icon, choose **Copy layout report**, and paste it into a [new issue](https://github.com/khorshedsadhin/adda-for-facebook/issues/new/choose). The report has element types, sizes, colors and your Adda settings. It is made to leave out names and messages, but read it before you post it.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is under the [MIT License](LICENSE). The embedded fonts are under the [SIL Open Font License](assets/fonts/FONT-LICENSE.txt).

Adda is an independent project. It is not made, endorsed or supported by Meta. Facebook and Messenger are trademarks of Meta Platforms, Inc.
