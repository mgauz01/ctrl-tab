const THUMB_PREFIX = "thumb:";
const ORDER_KEY = "thumb:order";
const MAX_THUMBS = 10;
// ponytail: 240px / q55 is enough for strip cards; bump if previews look mushy
const THUMB_WIDTH = 240;
const THUMB_QUALITY = 55;
let orderQueue = Promise.resolve();
const tabGenerations = new Map<number, number>();

function serializeOrderUpdate(operation: () => Promise<void>): Promise<void> {
  const next = orderQueue.then(operation);
  orderQueue = next.catch(() => {
    // Keep later LRU updates running if one storage operation fails.
  });
  return next;
}

export async function captureTabThumbnail(
  windowId: number,
  expectedTabId: number
): Promise<void> {
  const generation = tabGenerations.get(expectedTabId) ?? 0;
  try {
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (active?.id !== expectedTabId) return;
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
      format: "jpeg",
      quality: THUMB_QUALITY,
    });
    const resized = await resizeDataUrl(dataUrl, THUMB_WIDTH);
    await serializeOrderUpdate(async () => {
      if ((tabGenerations.get(expectedTabId) ?? 0) !== generation) return;
      await chrome.storage.session.set({
        [`${THUMB_PREFIX}${expectedTabId}`]: resized,
      });
      await touchLruUnlocked(expectedTabId);
    });
  } catch {
    // Restricted or inactive tab — skip
  }
}

async function resizeDataUrl(dataUrl: string, width: number): Promise<string> {
  const blob = await (await fetch(dataUrl)).blob();
  // Scale while decoding, so the full-size screenshot is never held as a
  // bitmap. The height follows the width to keep the aspect ratio.
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: width,
    resizeQuality: "low",
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return dataUrl;
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const out = await canvas.convertToBlob({
    type: "image/jpeg",
    quality: THUMB_QUALITY / 100,
  });
  return blobToDataUrl(out);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  // Convert in chunks: spreading a whole image into one call can overflow the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

export async function getThumbnails(
  tabIds: number[]
): Promise<Map<number, string>> {
  if (tabIds.length === 0) return new Map();
  const keys = tabIds.map((id) => `${THUMB_PREFIX}${id}`);
  const data = await chrome.storage.session.get(keys);
  const out = new Map<number, string>();
  for (const id of tabIds) {
    const url = data[`${THUMB_PREFIX}${id}`];
    if (typeof url === "string") out.set(id, url);
  }
  return out;
}

export async function removeThumbnail(tabId: number): Promise<void> {
  tabGenerations.set(tabId, (tabGenerations.get(tabId) ?? 0) + 1);
  await serializeOrderUpdate(async () => {
    const data = await chrome.storage.session.get(ORDER_KEY);
    const order = ((data[ORDER_KEY] as number[] | undefined) ?? []).filter(
      (id) => id !== tabId
    );
    await chrome.storage.session.remove(`${THUMB_PREFIX}${tabId}`);
    await chrome.storage.session.set({ [ORDER_KEY]: order });
  });
}

async function touchLruUnlocked(tabId: number): Promise<void> {
  const data = await chrome.storage.session.get(ORDER_KEY);
  let order = ((data[ORDER_KEY] as number[] | undefined) ?? []).filter(
    (id) => id !== tabId
  );
  order.unshift(tabId);
  if (order.length > MAX_THUMBS) {
    const drop = order.slice(MAX_THUMBS);
    order = order.slice(0, MAX_THUMBS);
    await chrome.storage.session.remove(
      drop.map((id) => `${THUMB_PREFIX}${id}`)
    );
  }
  await chrome.storage.session.set({ [ORDER_KEY]: order });
}
