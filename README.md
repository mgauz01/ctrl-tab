# Ctrl+Q MRU Switcher

This extension is a recent-tab switcher for Chromium browsers. It works like the switcher in Firefox.

The switcher shows a maximum of 5 tabs from the current window. It shows the most recently used tab first. Each tab has a preview image.

## Setup

1. Install the dependencies:

   ```bash
   npm install
   ```

2. Build the extension:

   ```bash
   npm run build
   ```

3. Open `chrome://extensions`.
4. Set **Developer mode** to on.
5. Click **Load unpacked**.
6. Select the root folder of this repository.
7. Open `chrome://extensions/shortcuts`.
8. Make sure that the two shortcuts are set.

After each new build, click the reload icon on the extension card.

## Shortcuts

| Command | Windows and Linux | macOS |
|---|---|---|
| Open the switcher, or go to the next older tab | **Ctrl+Q** | **Control+Q** |
| Open the switcher, or go to the next newer tab | **Ctrl+Shift+Q** | **Control+Shift+Q** |

In this document, the shortcut key is the key that you hold: **Ctrl**, **Control**, **Option**, or **Command**.

You can set different shortcuts at `chrome://extensions/shortcuts`. These rules apply:

- A shortcut must include **Ctrl**, **Alt** (**Option** on macOS), or **Command**.
- The browser does not permit the **Tab** key in an extension shortcut.
- On macOS, do not use **Command+Q**. That shortcut quits the browser.
- On some Linux desktops, **Ctrl+Q** quits the active application. If this occurs, set a different shortcut.

### Note for macOS

In a Chrome manifest, `Ctrl` in a `mac` shortcut means the **Command** key. The manifest of this extension uses `MacCtrl`, which means the **Control** key.

## Usage

1. Hold the shortcut key.
2. Press **Q** to open the switcher.
3. Press **Q** again to go to the next older tab.
4. Release the shortcut key to go to the selected tab.

You can also use these controls while the switcher is open:

- **Shift+Q** selects the next newer tab.
- The arrow keys move the selection.
- **Tab** and **Shift+Tab** move the selection, if the browser does not use that key combination. The browser uses **Ctrl+Tab**.
- **Enter** goes to the selected tab.
- **Esc** closes the switcher. The current tab stays active.
- A click on a tab goes to that tab.
- The pointer selects a tab while you hold the shortcut key.

### Quick switch

Press the shortcut and release the shortcut key immediately. The browser then goes to the previous tab, and the switcher does not open.

Sometimes the page cannot see the key release. For example, the cursor is in the address bar. The switcher then stays open. Move the pointer, and the switcher goes to the selected tab.

## Restricted pages

The browser does not permit an in-page switcher on these pages:

- `chrome://` pages
- the New Tab Page
- the Web Store
- PDF viewer pages

On these pages, the switcher opens in a small popup window near the bottom of the screen. Release the shortcut key to go to a tab in the initial window. The popup then closes automatically. The switcher does not record the popup as a recent tab.

## Privacy

The switcher shows the titles and preview images of your other tabs. On a web page, the switcher is in a closed shadow root. The scripts and the styles of that page cannot read the contents of the switcher.

The extension keeps a maximum of 10 preview images. Each image is a JPEG that is 240 pixels wide. The extension keeps the images in session storage. The browser deletes session storage when you close the browser.

## Testing

Install the test browser one time:

```bash
npx playwright install chromium
```

Then use these commands:

| Command | Function |
|---|---|
| `npm test` | Does the unit tests and the integration tests. The integration tests use a mock of the Chrome API. |
| `npm run test:coverage` | Makes a coverage report for the unit tests and the integration tests. |
| `npm run test:e2e` | Builds the extension and does the browser tests in Chromium. |
| `npm run check` | Does the type check, the unit tests, the integration tests, the build, and the browser tests. |

The browser tests load the unpacked extension in Chromium. They open the switcher on a web page, examine the preview image, and go to a different tab.

## Optional: use Ctrl+Tab

The browser keeps **Ctrl+Tab** for its own tab order. An extension cannot use that shortcut. To use **Ctrl+Tab**, a different program must change **Ctrl+Tab** into **Ctrl+Q**.

The [`scripts/`](scripts/) folder contains examples:

- **Windows**: [`scripts/remap-ctrl-tab.ahk`](scripts/remap-ctrl-tab.ahk) uses AutoHotkey v2.
- **Linux (X11)**: [`scripts/remap-ctrl-tab.sh`](scripts/remap-ctrl-tab.sh) uses xbindkeys and xdotool.

This repository does not contain a script for macOS.

## License

MIT
