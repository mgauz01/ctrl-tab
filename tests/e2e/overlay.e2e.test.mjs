import { chromium, expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("built overlay renders, cycles, and commits the selected tab", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const listeners = [];
    const sentMessages = [];

    window.__runtimeMessages = sentMessages;
    window.__deliverExtensionMessage = async (message) =>
      await new Promise((resolve) => {
        for (const listener of listeners) {
          listener(message, {}, resolve);
        }
      });

    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: {
        runtime: {
          onMessage: {
            addListener(listener) {
              listeners.push(listener);
            },
          },
          async sendMessage(message) {
            sentMessages.push(message);
            return { ok: true };
          },
        },
      },
    });
  });
  await page.goto("about:blank");
  await page.setContent("<!doctype html><html><body><main>Host page</main></body></html>");
  // A classic script, as chrome.scripting.executeScript runs it.
  await page.addScriptTag({ path: path.join(projectRoot, "dist/overlay.js") });

  await page.evaluate(async () => {
    await window.__deliverExtensionMessage({
      type: "ctrl-tab:show",
      payload: {
        windowId: 10,
        selectedIndex: 1,
        tabs: [
          { id: 1, title: "Current", url: "https://current.test" },
          { id: 2, title: "Recent", url: "https://recent.test" },
          { id: 3, title: "Older", url: "https://older.test" },
        ],
      },
    });
  });

  await expect(page.locator("#ctrl-tab-root")).toBeVisible();
  // The switcher lives in a closed shadow root: the page sees the host only.
  await expect(page.locator(".ctrl-tab-card")).toHaveCount(0);
  expect(
    await page.evaluate(() => ({
      shadowRoot: document.getElementById("ctrl-tab-root").shadowRoot,
      position: getComputedStyle(document.getElementById("ctrl-tab-root")).position,
      pageText: document.documentElement.innerText,
    }))
  ).toEqual({ shadowRoot: null, position: "fixed", pageText: "Host page" });

  // Tab moves the selection from "Recent" to "Older".
  await page.keyboard.press("Tab");

  await page.keyboard.down("Control");
  await page.keyboard.up("Control");
  await expect(page.locator("#ctrl-tab-root")).toHaveCount(0);
  await expect
    .poll(async () => await page.evaluate(() => window.__runtimeMessages))
    .toContainEqual({ type: "COMMIT", tabId: 3, windowId: 10 });
});

test("unpacked extension injects the switcher into a page and switches tabs", async () => {
  const userDataDir = await mkdtemp(path.join(tmpdir(), "ctrl-tab-e2e-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${projectRoot}`,
      `--load-extension=${projectRoot}`,
    ],
  });

  try {
    // A strict policy: the switcher must not depend on inline page styles.
    await context.route("https://switcher.test/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        headers: {
          "content-security-policy":
            "default-src 'none'; style-src 'self'; img-src data:; frame-src https://frame.test",
        },
        body: '<!doctype html><title>Host</title><body><h1>Host page</h1><iframe id="frame" src="https://frame.test/inner"></iframe>',
      })
    );
    await context.route("https://frame.test/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: '<!doctype html><body><input id="inner">',
      })
    );
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());

    expect(manifest.manifest_version).toBe(3);
    expect(Object.keys(manifest.commands ?? {})).toEqual([
      "open-switcher",
      "open-switcher-back",
    ]);

    const first = await context.newPage();
    await first.goto("https://switcher.test/a");
    const second = await context.newPage();
    await second.goto("https://switcher.test/b");
    await second.bringToFront();

    // A screenshot of the active tab is stored at thumbnail width.
    await expect
      .poll(
        async () =>
          await worker.evaluate(async () => {
            const [tab] = await chrome.tabs.query({
              active: true,
              lastFocusedWindow: true,
            });
            const key = `thumb:${tab.id}`;
            const url = (await chrome.storage.session.get(key))[key];
            if (typeof url !== "string") return null;
            const bitmap = await createImageBitmap(await (await fetch(url)).blob());
            return bitmap.width;
          }),
        { timeout: 10_000 }
      )
      .toBe(240);

    // Playwright cannot press a browser-level shortcut, so fire the command.
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      chrome.commands.onCommand.dispatch("open-switcher", tab);
    });

    await expect(second.locator("#ctrl-tab-root")).toBeVisible();
    expect(
      await second.evaluate(() => {
        const host = document.getElementById("ctrl-tab-root");
        return {
          shadowRoot: host.shadowRoot,
          position: getComputedStyle(host).position,
        };
      })
    ).toEqual({ shadowRoot: null, position: "fixed" });

    // Releasing the shortcut key lands on the previous tab.
    await second.keyboard.down("Control");
    await second.keyboard.up("Control");
    await expect(second.locator("#ctrl-tab-root")).toHaveCount(0);
    await expect
      .poll(
        async () =>
          await worker.evaluate(
            async () =>
              (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]
                ?.url
          )
      )
      .toBe("https://switcher.test/a");

    // Quick tap: the key goes down and up before the switcher can open.
    // The tab must switch at once, with no switcher left on screen.
    const openSwitcher = async () =>
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
        chrome.commands.onCommand.dispatch("open-switcher", tab);
      });
    const activeUrl = async () =>
      await worker.evaluate(
        async () =>
          (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]
            ?.url
      );
    await second.bringToFront();
    // The script is loaded into a tab 400 ms after the tab becomes active.
    await expect
      .poll(async () => {
        try {
          return await worker.evaluate(async () => {
            const [tab] = await chrome.tabs.query({
              active: true,
              lastFocusedWindow: true,
            });
            return await chrome.tabs.sendMessage(tab.id, { type: "ctrl-tab:ping" });
          });
        } catch {
          return null;
        }
      })
      .toEqual({ ok: true });
    await second.locator("h1").click();
    await second.keyboard.down("Control");
    await second.keyboard.up("Control");
    await openSwitcher();
    await expect.poll(activeUrl).toBe("https://switcher.test/a");
    await expect(second.locator("#ctrl-tab-root")).toHaveCount(0);

    // Focus inside a frame: the key release must still reach the switcher.
    await second.bringToFront();
    await second.frameLocator("#frame").locator("#inner").click();
    await second.keyboard.down("Control");
    await openSwitcher();
    await expect(second.locator("#ctrl-tab-root")).toBeVisible();
    await second.keyboard.up("Control");
    await expect(second.locator("#ctrl-tab-root")).toHaveCount(0);
    await expect.poll(activeUrl).toBe("https://switcher.test/a");

    // Page zoom must not change the switcher's size on screen.
    const setZoom = async (factor) =>
      await worker.evaluate(async (zoom) => {
        const [tab] = await chrome.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
        await chrome.tabs.setZoom(tab.id, zoom);
      }, factor);
    const switcherHeightOnScreen = async (page) => {
      await page.keyboard.down("Control");
      await openSwitcher();
      await expect(page.locator("#ctrl-tab-root")).toBeVisible();
      // The shadow root is closed, so find the panel's top edge by hit testing.
      const height = await page.evaluate(() => {
        const host = document.getElementById("ctrl-tab-root");
        let top = innerHeight;
        for (let y = innerHeight - 1; y >= 0; y -= 1) {
          if (document.elementFromPoint(innerWidth / 2, y) !== host) break;
          top = y;
        }
        return Math.round((innerHeight - top) * devicePixelRatio);
      });
      await page.keyboard.press("Escape");
      await page.keyboard.up("Control");
      await expect(page.locator("#ctrl-tab-root")).toHaveCount(0);
      return height;
    };
    await first.bringToFront();
    const normalHeight = await switcherHeightOnScreen(first);
    expect(normalHeight).toBeGreaterThan(200);
    await setZoom(0.25);
    await expect.poll(async () => await first.evaluate(() => devicePixelRatio)).toBe(0.25);
    const zoomedHeight = await switcherHeightOnScreen(first);
    expect(Math.abs(zoomedHeight - normalHeight)).toBeLessThanOrEqual(2);
    await setZoom(1);

    const extensionPage = await context.newPage();
    await extensionPage.goto(
      `chrome-extension://${extensionId}/dist/fallback.html`
    );
    await expect(extensionPage).toHaveTitle("Ctrl+Q Switcher");
  } finally {
    await context.close();
    await rm(userDataDir, { recursive: true, force: true });
  }
});
