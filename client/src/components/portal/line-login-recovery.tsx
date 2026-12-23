import { useState } from "react";
import { ExternalLink, RotateCcw } from "lucide-react";
import { externalPortalUrl, portalUrl } from "@/lib/location-help";
import { ifStillVisible, restartLineLogin, withTimeout } from "@/lib/line-auth";
import { CopyPortalUrlButton } from "./location-permission-help";

/** 登入失敗時的補救：從頭登入，或改用手機瀏覽器走員工入口的網頁 LINE 登入。 */
export function LineLoginRecovery({ restartLabel = "重新登入" }: { restartLabel?: string }) {
  const [restarting, setRestarting] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const origin = window.location.origin;

  async function openPortal() {
    let inClient = false;
    try {
      const liff = (await withTimeout(import("@line/liff"), 3000)).default;
      // 絕不 init：登入失敗時 init 會直接跳到授權頁。isInClient 可在 init 前使用。
      inClient = liff.isInClient();
      if (inClient) {
        liff.openWindow({ url: portalUrl(origin), external: true });
        ifStillVisible(() => setOpenFailed(true));
        return;
      }
    } catch {
      // LIFF 裡 openExternalBrowser=1 無效，跳頁沒用，改請使用者複製網址。
      if (inClient) {
        setOpenFailed(true);
        return;
      }
    }
    window.location.href = externalPortalUrl(origin);
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#06C755] text-sm font-medium text-white transition-all active:scale-[0.98] disabled:opacity-60"
        disabled={restarting}
        onClick={() => { setRestarting(true); void restartLineLogin(); }}
        data-testid="button-restart-login"
      >
        <RotateCcw className="h-4 w-4" />
        {restartLabel}
      </button>
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-juns-border bg-white px-3 py-2 text-sm text-slate-600 transition-all active:scale-[0.98]"
        onClick={() => void openPortal()}
        data-testid="button-open-portal-browser"
      >
        <ExternalLink className="h-4 w-4 shrink-0" />
        改用手機瀏覽器打開員工入口
      </button>
      {openFailed && (
        <p className="text-xs text-orange-800" role="alert">
          這支手機沒辦法直接打開，請複製網址，貼到 Chrome／Safari 開啟
        </p>
      )}
      <p className="text-[11px] text-slate-400">按鈕沒反應時，請長按複製網址，貼到 Safari／Chrome 開啟：</p>
      <p className="break-all font-mono text-[11px] text-slate-400 select-all" data-testid="text-portal-url">
        {portalUrl(origin)}
      </p>
      {openFailed && <CopyPortalUrlButton url={portalUrl(origin)} />}
    </div>
  );
}
