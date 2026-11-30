// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SwitcherPayload } from "../../src/shared/types.js";
import { installChromeMock } from "../helpers/chrome.js";

const payload: SwitcherPayload = {
  windowId: 10,
  selectedIndex: 1,
  tabs: [
    { id: 1, title: "Current", url: "https://current.test" },
    { id: 2, title: "Recent", url: "https://recent.test" },
    { id: 3, title: "Older", url: "https://older.test" },
  ],
};

async function loadOverlay() {
  const mock = installChromeMock();
  const overlay = await import("../../src/overlay/overlay.js");
  const selectedTitle = (): string | null | undefined =>
    overlay
      .overlayShadowRoot()
      ?.querySelector(".ctrl-tab-card.is-selected .ctrl-tab-title")?.textContent;
  return { mock, overlay, selectedTitle };
}

describe("overlay UI", () => {
  beforeEach(() => {
    vi.resetModules();
    document.documentElement.innerHTML = "<head></head><body></body>";
  });

  it("renders tabs and cycles the selected card through runtime messages", async () => {
    const { mock, overlay, selectedTitle } = await loadOverlay();

    await mock.events.runtimeMessage.emit(
      { type: "ctrl-tab:show", payload },
      {},
      vi.fn()
    );
    const root = overlay.overlayShadowRoot();
    expect(root?.querySelectorAll(".ctrl-tab-card")).toHaveLength(3);
    expect(document.getElementById("ctrl-tab-root")?.getAttribute("role")).toBe(
      "dialog"
    );
    expect(root?.querySelector(".ctrl-tab-hint")?.textContent).toMatch(
      /Release the shortcut key/
    );
    expect(
      root?.querySelector(".ctrl-tab-card.is-selected")?.getAttribute("aria-selected")
    ).toBe("true");
    expect(selectedTitle()).toBe("Recent");

    await mock.events.runtimeMessage.emit(
      { type: "ctrl-tab:step", delta: 1 },
      {},
      vi.fn()
    );
    expect(selectedTitle()).toBe("Older");
  });

  it("keeps tab titles and previews out of the host page's reach", async () => {
    const { overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    const host = document.getElementById("ctrl-tab-root");
    expect(host?.shadowRoot).toBeNull();
    expect(document.querySelector(".ctrl-tab-card")).toBeNull();
    expect(document.documentElement.textContent).not.toContain("Recent");
  });

  it("commits the selected tab when Control is released", async () => {
    const { mock, overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));

    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "COMMIT",
      tabId: 2,
      windowId: 10,
    });
    expect(document.getElementById("ctrl-tab-root")).toBeNull();
  });

  it("commits when Option (Alt) is released, for Option-based shortcuts", async () => {
    const { mock, overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));

    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "COMMIT",
      tabId: 2,
      windowId: 10,
    });
  });

  it("stays open when one shortcut key is released while another is held", async () => {
    const { mock, overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    document.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Shift", ctrlKey: true })
    );
    document.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Alt", ctrlKey: true })
    );

    expect(mock.chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(document.getElementById("ctrl-tab-root")).not.toBeNull();
  });

  it("commits on the next pointer move when the key-up was missed", async () => {
    const { mock, overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    document.dispatchEvent(new MouseEvent("pointermove", { ctrlKey: true }));
    expect(mock.chrome.runtime.sendMessage).not.toHaveBeenCalled();

    document.dispatchEvent(new MouseEvent("pointermove"));
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "COMMIT",
      tabId: 2,
      windowId: 10,
    });
    expect(document.getElementById("ctrl-tab-root")).toBeNull();
  });

  it("moves with Tab and the arrow keys, wraps around, and commits on Enter", async () => {
    const { mock, overlay, selectedTitle } = await loadOverlay();
    overlay.showSwitcher(payload);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    expect(selectedTitle()).toBe("Older");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(selectedTitle()).toBe("Current");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true })
    );
    expect(selectedTitle()).toBe("Recent");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "COMMIT",
      tabId: 2,
      windowId: 10,
    });
  });

  it("commits a tab when its card is clicked", async () => {
    const { mock, overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    overlay
      .overlayShadowRoot()
      ?.querySelectorAll(".ctrl-tab-card")[2]
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "COMMIT",
      tabId: 3,
      windowId: 10,
    });
    expect(document.getElementById("ctrl-tab-root")).toBeNull();
  });

  it("cancels and removes the overlay on Escape", async () => {
    const { mock, overlay } = await loadOverlay();
    overlay.showSwitcher(payload);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(mock.chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "CANCEL",
      windowId: 10,
    });
    expect(document.getElementById("ctrl-tab-root")).toBeNull();
  });

  it("reports a finished quick tap instead of opening", async () => {
    const { mock } = await loadOverlay();
    const respond = vi.fn();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    await mock.events.runtimeMessage.emit({ type: "ctrl-tab:show", payload }, {}, respond);

    expect(respond).toHaveBeenCalledWith({ ok: true, released: true });
    expect(document.getElementById("ctrl-tab-root")).toBeNull();
  });

  it("opens when the shortcut key is still held, and uses a tap only once", async () => {
    const { mock } = await loadOverlay();
    const respond = vi.fn();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    await mock.events.runtimeMessage.emit({ type: "ctrl-tab:show", payload }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith({ ok: true });
    expect(document.getElementById("ctrl-tab-root")).not.toBeNull();

    // The release closes this switcher; it must not also cancel the next open.
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    await mock.events.runtimeMessage.emit({ type: "ctrl-tab:show", payload }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith({ ok: true });
    expect(document.getElementById("ctrl-tab-root")).not.toBeNull();
  });

  it("ignores key history from before the page lost focus", async () => {
    const { mock } = await loadOverlay();
    const respond = vi.fn();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    window.dispatchEvent(new Event("blur"));
    await mock.events.runtimeMessage.emit({ type: "ctrl-tab:show", payload }, {}, respond);

    expect(respond).toHaveBeenCalledWith({ ok: true });
    expect(document.getElementById("ctrl-tab-root")).not.toBeNull();
  });

  it("answers a ping so the background can tell the script is loaded", async () => {
    const { mock } = await loadOverlay();
    const respond = vi.fn();

    await mock.events.runtimeMessage.emit({ type: "ctrl-tab:ping" }, {}, respond);

    expect(respond).toHaveBeenCalledWith({ ok: true });
  });

  it("takes focus from a frame while open and gives it back", async () => {
    const { overlay } = await loadOverlay();
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    frame.focus();
    expect(document.activeElement).toBe(frame);

    overlay.showSwitcher(payload);
    expect(document.activeElement).toBe(document.getElementById("ctrl-tab-root"));

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.activeElement).toBe(frame);
  });

  it("applies the scale from the payload to cancel page zoom", async () => {
    const { overlay } = await loadOverlay();
    const panelZoom = (): string | undefined =>
      overlay
        .overlayShadowRoot()
        ?.querySelector<HTMLElement>(".ctrl-tab-panel")
        ?.style.getPropertyValue("--ct-zoom");

    overlay.showSwitcher({ ...payload, scale: 4 });
    expect(panelZoom()).toBe("4");

    overlay.showSwitcher(payload);
    expect(panelZoom()).toBe("");
  });
});
