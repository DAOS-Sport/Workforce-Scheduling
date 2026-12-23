export type Platform = "ios" | "android" | "other";

export function detectPlatform(
  ua: string,
  touchPoints: number = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints ?? 0,
): Platform {
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  // iPadOS 的 Safari 預設用桌面版 UA，只能靠多點觸控和真正的 Mac 區分。
  if (/Macintosh/i.test(ua) && touchPoints > 1) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

export function isInLine(ua: string): boolean {
  return /Line\//i.test(ua);
}

export function portalUrl(origin: string): string {
  return `${origin}/portal`;
}

/** LINE 內建瀏覽器遇到 openExternalBrowser=1 會改用手機預設瀏覽器開啟。 */
export function externalPortalUrl(origin: string): string {
  return `${origin}/portal?openExternalBrowser=1`;
}
