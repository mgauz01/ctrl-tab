import type { ShowResponse, SwitcherPayload } from "../shared/types.js";
import {
  OVERLAY_HIDE,
  OVERLAY_PING,
  OVERLAY_SHOW,
  OVERLAY_STEP,
} from "../shared/types.js";
import overlayCss from "./overlay.css?raw";

const ROOT_ID = "ctrl-tab-root";

/** "page" is injected over a web page; "popup" fills the fallback window. */
export type OverlayVariant = "page" | "popup";

interface OverlayView {
  host: HTMLElement;
  shadow: ShadowRoot;
  panel: HTMLElement;
  cards: HTMLElement[];
}

let view: OverlayView | null = null;
let payload: SwitcherPayload | null = null;
let selectedIndex = 0;
let sharedSheet: CSSStyleSheet | null = null;
let focusToRestore: HTMLElement | null = null;

// Shortcut-key history. This script is loaded before the switcher opens, so it
// can tell whether the key that opened the switcher is still held.
const RECENT_TAP_MS = 5000;
let openerDownAt = 0;
let openerUpAt = 0;

/** The keys a shortcut can be held with; releasing the last one commits. */
const OPENER_KEYS = new Set(["Control", "Meta", "Alt"]);

function openerHeld(e: KeyboardEvent | MouseEvent): boolean {
  return e.ctrlKey || e.metaKey || e.altKey;
}

function trackOpener(e: KeyboardEvent): void {
  if (!OPENER_KEYS.has(e.key)) return;
  if (e.type === "keydown") {
    if (!e.repeat) openerDownAt = performance.now();
  } else if (!openerHeld(e)) {
    openerUpAt = performance.now();
  }
}

function forgetOpener(): void {
  openerDownAt = 0;
  openerUpAt = 0;
}

/**
 * True when this page saw the shortcut key go down and come back up just
 * before the switcher arrived: a quick tap that finished first.
 */
function openerAlreadyReleased(): boolean {
  const released =
    openerDownAt > 0 &&
    openerUpAt > openerDownAt &&
    performance.now() - openerDownAt < RECENT_TAP_MS;
  forgetOpener();
  return released;
}

function swallow(e: Event): void {
  e.preventDefault();
  e.stopPropagation();
}

function step(delta: number): void {
  if (!payload) return;
  const n = payload.tabs.length;
  if (n === 0) return;
  selectedIndex = (((selectedIndex + delta) % n) + n) % n;
  updateSelection();
}

function commitSelected(): void {
  if (!payload) return;
  const tab = payload.tabs[selectedIndex];
  if (tab) {
    void chrome.runtime.sendMessage({
      type: "COMMIT",
      tabId: tab.id,
      windowId: payload.windowId,
    });
  }
  removeOverlay();
}

function cancel(): void {
  if (!payload) return;
  void chrome.runtime.sendMessage({
    type: "CANCEL",
    windowId: payload.windowId,
  });
  removeOverlay();
}

function removeOverlay(): void {
  if (!view) return;
  view.host.remove();
  view = null;
  payload = null;
  focusToRestore?.focus({ preventScroll: true });
  focusToRestore = null;
  document.removeEventListener("keydown", onKeyDown, true);
  document.removeEventListener("keyup", onKeyUp, true);
  document.removeEventListener("pointermove", onPointerMove, true);
  document.removeEventListener("visibilitychange", onVisibilityChange, true);
  window.removeEventListener("pagehide", cancel, true);
}

function onKeyDown(e: KeyboardEvent): void {
  if (!payload) return;
  switch (e.key) {
    case "Escape":
      swallow(e);
      cancel();
      return;
    case "Tab":
      swallow(e);
      step(e.shiftKey ? -1 : 1);
      return;
    case "ArrowRight":
    case "ArrowDown":
      swallow(e);
      step(1);
      return;
    case "ArrowLeft":
    case "ArrowUp":
      swallow(e);
      step(-1);
      return;
    case "Enter":
      swallow(e);
      commitSelected();
      return;
  }
  // Swallow the opener chord so the page never reacts to it. Actual
  // stepping is driven by the background command re-firing (OVERLAY_STEP),
  // which is reliable even when the page would otherwise eat the keypress.
  if ((e.code === "KeyQ" || e.key === "q" || e.key === "Q") && openerHeld(e)) {
    swallow(e);
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (!payload) return;
  if (OPENER_KEYS.has(e.key) && !openerHeld(e)) {
    swallow(e);
    commitSelected();
  }
}

// The key-up can happen before this script is listening (a quick tap, or a
// slow first injection). The next pointer movement shows that no shortcut key
// is held any more, so finish the switch then instead of staying open.
function onPointerMove(e: MouseEvent): void {
  if (!payload || openerHeld(e)) return;
  commitSelected();
}

function onVisibilityChange(): void {
  if (document.hidden) cancel();
}

function select(index: number): void {
  selectedIndex = index;
  updateSelection();
}

function updateSelection(): void {
  if (!view) return;
  view.cards.forEach((card, i) => {
    const selected = i === selectedIndex;
    card.classList.toggle("is-selected", selected);
    card.setAttribute("aria-selected", selected ? "true" : "false");
    if (selected) card.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
}

function applyStyles(shadow: ShadowRoot): void {
  try {
    if (!sharedSheet) {
      sharedSheet = new CSSStyleSheet();
      sharedSheet.replaceSync(overlayCss);
    }
    shadow.adoptedStyleSheets = [sharedSheet];
  } catch {
    // Constructable stylesheets are unavailable: fall back to a style element.
    const style = document.createElement("style");
    style.textContent = overlayCss;
    shadow.appendChild(style);
  }
}

function renderPreview(tab: SwitcherPayload["tabs"][0]): HTMLElement {
  const preview = document.createElement("div");
  preview.className = "ctrl-tab-preview";
  if (tab.thumbDataUrl) {
    const img = document.createElement("img");
    img.src = tab.thumbDataUrl;
    img.alt = "";
    img.decoding = "async";
    preview.appendChild(img);
  } else {
    const ph = document.createElement("div");
    ph.className = "ctrl-tab-placeholder";
    if (tab.favIconUrl) {
      const fav = document.createElement("img");
      fav.src = tab.favIconUrl;
      fav.alt = "";
      // Do not tell the icon's server which page the switcher was opened on.
      fav.referrerPolicy = "no-referrer";
      ph.appendChild(fav);
    }
    const label = document.createElement("span");
    label.textContent = "No preview";
    ph.appendChild(label);
    preview.appendChild(ph);
  }
  return preview;
}

export function showSwitcher(
  data: SwitcherPayload,
  variant: OverlayVariant = "page"
): void {
  removeOverlay();
  payload = data;
  selectedIndex = Math.min(Math.max(data.selectedIndex, 0), data.tabs.length - 1);

  const host = document.createElement("div");
  host.id = ROOT_ID;
  host.setAttribute("role", "dialog");
  host.setAttribute("aria-modal", "true");
  host.setAttribute("aria-label", "Recent tabs");
  if (variant === "popup") host.dataset.variant = "popup";

  // Closed shadow root: the host page's scripts and styles cannot reach the
  // titles, addresses, and screenshots of the other tabs shown here.
  const shadow = host.attachShadow({ mode: "closed" });
  applyStyles(shadow);

  const panel = document.createElement("div");
  panel.className = "ctrl-tab-panel";
  if (data.scale != null && data.scale > 0 && data.scale !== 1) {
    panel.style.setProperty("--ct-zoom", String(data.scale));
  }

  const hint = document.createElement("p");
  hint.className = "ctrl-tab-hint";
  hint.id = "ctrl-tab-hint";
  hint.textContent = "Release the shortcut key to switch · click a tab · Esc to cancel";

  const strip = document.createElement("div");
  strip.className = "ctrl-tab-strip";
  strip.setAttribute("role", "listbox");
  strip.setAttribute("aria-orientation", "horizontal");
  strip.setAttribute("aria-describedby", "ctrl-tab-hint");

  const cards = data.tabs.map((tab, i) => {
    const card = document.createElement("div");
    card.className = "ctrl-tab-card";
    card.setAttribute("role", "option");
    card.tabIndex = -1;

    const title = document.createElement("p");
    title.className = "ctrl-tab-title";
    title.textContent = tab.title || tab.url || "Untitled";
    card.appendChild(title);
    card.appendChild(renderPreview(tab));

    // Hover selects only while the shortcut key is held, so a pointer that
    // rests on the strip cannot change the tab a late release lands on.
    card.addEventListener("pointerenter", (e) => {
      if (openerHeld(e)) select(i);
    });
    card.addEventListener("click", (e) => {
      e.preventDefault();
      select(i);
      commitSelected();
    });

    strip.appendChild(card);
    return card;
  });

  panel.appendChild(hint);
  panel.appendChild(strip);
  shadow.appendChild(panel);
  document.documentElement.appendChild(host);
  view = { host, shadow, panel, cards };
  updateSelection();

  // Keys typed inside a frame never reach this document. Take the focus while
  // the switcher is open so the key release arrives; give it back afterwards.
  const focused = document.activeElement;
  if (focused instanceof HTMLIFrameElement || focused instanceof HTMLFrameElement) {
    focusToRestore = focused;
    host.tabIndex = -1;
    host.focus({ preventScroll: true });
  }

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("visibilitychange", onVisibilityChange, true);
  window.addEventListener("pagehide", cancel, true);
}

document.addEventListener("keydown", trackOpener, true);
document.addEventListener("keyup", trackOpener, true);
// Focus left this document (address bar, a frame, another window): key
// events stopped arriving, so the history says nothing about the next open.
window.addEventListener("blur", forgetOpener);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === OVERLAY_PING) {
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === OVERLAY_SHOW && msg.payload) {
    const response: ShowResponse = { ok: true };
    if (!msg.popup && openerAlreadyReleased()) {
      response.released = true;
    } else {
      showSwitcher(msg.payload as SwitcherPayload);
    }
    sendResponse(response);
    return true;
  }
  if (msg?.type === OVERLAY_STEP) {
    step(typeof msg.delta === "number" ? msg.delta : 1);
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === OVERLAY_HIDE) {
    removeOverlay();
    sendResponse({ ok: true });
    return true;
  }
  return false;
});

export function measureContentHeight(): number {
  if (!view) return 0;
  return Math.ceil(view.panel.getBoundingClientRect().height);
}

/** The switcher's shadow root, which is closed to the page. For tests. */
export function overlayShadowRoot(): ShadowRoot | null {
  return view?.shadow ?? null;
}
