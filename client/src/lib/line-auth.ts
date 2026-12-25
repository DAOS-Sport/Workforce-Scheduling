import { externalPortalUrl, portalUrl } from "./location-help";
import { reloadTo } from "./reload";

/** 初始化或取得身分超過這個時間就顯示說明與補救按鈕。 */
export const LOGIN_TIMEOUT_MS = 15_000;

/** LINE 授權轉回來時帶在網址上的參數。 */
const AUTH_PARAMS = [
  "code", "state", "error", "error_description", "errorCode", "errorMessage",
  "liffClientId", "liffRedirectUri", "liffOAuth2Error",
];

export function urlWithoutAuthParams(href: string): string {
  const url = new URL(href);
  AUTH_PARAMS.forEach((name) => url.searchParams.delete(name));
  return url.pathname + url.search;
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** openWindow 可能不丟錯也沒打開：一秒後頁面還在前景就當作沒開成。 */
export function ifStillVisible(onStuck: () => void): void {
  setTimeout(() => {
    if (document.visibilityState === "visible") onStuck();
  }, 1000);
}

/** 與 SDK 的 isInClient 同一條 UA 規則，不必等 SDK 下載完。 */
export function isLiffUa(ua: string): boolean {
  return /Line\/\d+\.\d+\.\d+ LIFF/.test(ua);
}

/** liff.ready 只有 init 成功才會完成；liff.id 在 init 失敗後也有值，不能用。 */
async function ensureLiffInit(liff: typeof import("@line/liff").default): Promise<void> {
  const liffId = import.meta.env.VITE_LIFF_ID;
  if (!liffId) return;
  const ready = await withTimeout(liff.ready, 0).then(() => true, () => false);
  if (ready) return;
  // 網址還帶著授權錯誤的話，init 會再丟一次錯。hash 要留給 SDK。
  const url = new URL(window.location.href);
  if (url.searchParams.has("error") || url.searchParams.has("liffOAuth2Error")) {
    window.history.replaceState(window.history.state, "", urlWithoutAuthParams(url.href) + url.hash);
  }
  await withTimeout(liff.init({ liffId }), LOGIN_TIMEOUT_MS);
}

/**
 * 用手機的 Safari／Chrome 打開指定網址。
 * LIFF 裡 openExternalBrowser=1 無效（只會重新載入），要用 liff.openWindow；
 * 打不開時一律呼叫 onFailed 留在原頁。不在 LIFF 裡就交給 outsideLiff。
 * allowInit：init 可能直接跳到授權頁，登入失敗畫面不能用。
 */
export async function openUrlInExternalBrowser(
  url: string,
  allowInit: boolean,
  onFailed: () => void,
  outsideLiff: () => void,
): Promise<void> {
  let inClient = isLiffUa(navigator.userAgent ?? "");
  try {
    const liff = (await withTimeout(import("@line/liff"), inClient ? LOGIN_TIMEOUT_MS : 3000)).default;
    // 舊版 LINE 的 LIFF 不帶 UA 記號，要問 SDK。
    inClient = inClient || liff.isInClient();
    if (inClient) {
      // iOS 的 openWindow 不用 init；其他（含回報 web 的 iPad 桌面 UA）沒 init 打不開。
      if (allowInit && liff.getOS() !== "ios") await ensureLiffInit(liff);
      liff.openWindow({ url, external: true });
      ifStillVisible(onFailed);
      return;
    }
  } catch {
    if (inClient) {
      onFailed();
      return;
    }
  }
  outsideLiff();
}

/** 用手機瀏覽器打開員工入口。LINE 一般內建瀏覽器靠 openExternalBrowser=1。 */
export function openPortalInExternalBrowser(
  origin: string,
  allowInit: boolean,
  onFailed: () => void,
): Promise<void> {
  return openUrlInExternalBrowser(portalUrl(origin), allowInit, onFailed, () => {
    window.location.href = externalPortalUrl(origin);
  });
}

/** 從頭登入：清掉可能失效的 LIFF 登入，整頁重新載入讓 SDK 重新初始化、重新授權。 */
export async function restartLineLogin(): Promise<void> {
  try {
    const liff = (await withTimeout(import("@line/liff"), 3000)).default;
    if (liff.isLoggedIn()) liff.logout();
  } catch {
    // SDK 沒載入或還沒初始化：直接重新載入。
  }
  reloadTo(urlWithoutAuthParams(window.location.href));
}
