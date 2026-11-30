export interface SwitcherTab {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
  thumbDataUrl?: string;
}

export interface SwitcherPayload {
  tabs: SwitcherTab[];
  selectedIndex: number;
  windowId: number;
  /**
   * Factor that cancels the tab's page zoom, so the switcher is the same size
   * on every page. Absent means 1.
   */
  scale?: number;
}

export type BackgroundMessage =
  | { type: "COMMIT"; tabId: number; windowId: number }
  | { type: "CANCEL"; windowId: number }
  | { type: "RESIZE_POPUP"; windowId: number; height: number };

export const OVERLAY_SHOW = "ctrl-tab:show" as const;
export const OVERLAY_HIDE = "ctrl-tab:hide" as const;
export const OVERLAY_STEP = "ctrl-tab:step" as const;
export const OVERLAY_PING = "ctrl-tab:ping" as const;

/** The page's answer to OVERLAY_SHOW. */
export interface ShowResponse {
  ok: true;
  /** The shortcut key was already released: switch now, show nothing. */
  released?: boolean;
}
