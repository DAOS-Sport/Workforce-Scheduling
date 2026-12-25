import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { ifStillVisible, openUrlInExternalBrowser } from "@/lib/line-auth";
import { isInLine } from "@/lib/location-help";
import { CopyPortalUrlButton } from "./location-permission-help";

export const COMPANY_SYSTEMS_URL = "https://daos-central-auth.replit.app/";

/** 公司系統用 Google 登入，App 內嵌畫面不能登入，從 LINE 點要跳到手機瀏覽器。 */
export function openCompanySystems(onFailed: () => void): void {
  try {
    if (isInLine(navigator.userAgent ?? "")) {
      void openUrlInExternalBrowser(COMPANY_SYSTEMS_URL, true, onFailed, () => {
        window.location.href = `${COMPANY_SYSTEMS_URL}?openExternalBrowser=1`;
        ifStillVisible(onFailed);
      }).catch(onFailed);
      return;
    }
    // 要在點擊當下開分頁才不會被擋。帶 noopener 會分不出有沒有被擋，改成自己切斷 opener。
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.location.href = COMPANY_SYSTEMS_URL;
    } else {
      window.location.href = COMPANY_SYSTEMS_URL;
    }
  } catch {
    onFailed();
  }
}

export function CompanySystemsOpenHelp({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // 使用者可能已經往下捲，把提示帶進畫面。
  useEffect(() => ref.current?.scrollIntoView?.({ block: "center" }), []);

  return (
    <div ref={ref} className="max-w-lg mx-auto px-4 pt-4" data-testid="company-systems-open-help">
      <div className="rounded-xl border border-juns-border bg-white p-4">
        <div className="flex items-start gap-2">
          <p className="flex-1 rounded bg-orange-50 p-2 text-xs text-orange-800" role="alert">
            沒辦法直接打開公司系統，請複製網址，貼到 Chrome／Safari 開啟
          </p>
          <button
            type="button"
            className="p-1 text-slate-400"
            onClick={onClose}
            aria-label="關閉提示"
            data-testid="button-close-company-systems-help"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 break-all rounded-lg bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600 select-all">
          {COMPANY_SYSTEMS_URL}
        </p>
        <CopyPortalUrlButton url={COMPANY_SYSTEMS_URL} />
      </div>
    </div>
  );
}
