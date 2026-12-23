/** 整頁重新載入到指定網址。獨立成檔，測試才能攔截。 */
export function reloadTo(url: string): void {
  window.location.replace(url);
}
