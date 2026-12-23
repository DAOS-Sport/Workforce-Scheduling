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
