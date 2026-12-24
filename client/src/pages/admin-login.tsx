import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ShieldCheck, Loader2, Lock, Zap } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";

const IS_DEV = import.meta.env.DEV;

export const CENTRAL_LOGIN_MARK = "central-login-at";
const LOOP_WINDOW_MS = 15_000;

// 隱私模式等情況下讀寫 sessionStorage 會丟例外，記號只用來防迴圈，失敗就略過
export function clearCentralLoginMark() {
  try { sessionStorage.removeItem(CENTRAL_LOGIN_MARK); } catch {}
}

function cameBackTooSoon() {
  try { return Date.now() - Number(sessionStorage.getItem(CENTRAL_LOGIN_MARK)) < LOOP_WINDOW_MS; } catch { return false; }
}

function goToCentralLogin() {
  try { sessionStorage.setItem(CENTRAL_LOGIN_MARK, String(Date.now())); } catch {}
  // LINE 回呼頁的網址帶著一次性代碼，不能當成登入後要回去的頁面
  const returnTo = window.location.pathname === "/admin/line-callback" ? "/" : currentUrl();
  window.location.replace("/__auth/login?return_to=" + encodeURIComponent(returnTo));
}

export function GoogleLoginButton({ className = "w-full", disabled }: { className?: string; disabled?: boolean }) {
  return <Button type="button" className={className} disabled={disabled} onClick={goToCentralLogin} data-testid="button-google-login">使用 Google 登入</Button>;
}

// 目前網址，去掉只給登入頁看的參數
function currentUrl(legacy = false) {
  const { pathname, search, hash } = window.location;
  const params = new URLSearchParams(search);
  params.delete("central");
  if (legacy) params.set("legacy", "1");
  else params.delete("legacy");
  const query = params.toString();
  // 開頭多個斜線會被當成別的網站
  return pathname.replace(/^\/+/, "/") + (query ? `?${query}` : "") + hash;
}

interface AdminLoginProps {
  onLoginSuccess: () => void;
}

export default function AdminLoginPage({ onLoginSuccess }: AdminLoginProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [options, setOptions] = useState<{ sharedPasswordEnabled: boolean; lineEnabled: boolean; centralLogin?: boolean; legacyLogin?: boolean }>();
  const [central, setCentral] = useState<"checking" | "redirecting" | "stuck" | "off">("checking");

  const [failure] = useState(() => new URLSearchParams(window.location.search).get("central"));

  useEffect(() => {
    let active = true;
    // 用過就拿掉，否則重新整理或之後登出會再看到舊訊息
    if (failure) window.history.replaceState({}, "", currentUrl());
    const params = new URLSearchParams(window.location.search);
    const isLineCallback = window.location.pathname === "/admin/line-callback";
    fetch("/api/admin/login-options", { credentials: "include" }).then(async (res) => {
      if (!res.ok) throw new Error("無法讀取登入設定");
      const data = await res.json();
      if (!active) return;
      setOptions(data);
      // 只有伺服器說舊登入可用時，LINE 回呼頁和 legacy=1 才停在舊表單
      const legacyPage = data.legacyLogin === true && (isLineCallback || params.get("legacy") === "1");
      if (data.legacyLogin === true && isLineCallback) finishLineLogin();
      if (legacyPage || data.centralLogin !== true) setCentral("off");
      else if (failure === "down" || failure === "denied" || cameBackTooSoon()) setCentral("stuck");
      else { setCentral("redirecting"); goToCentralLogin(); }
    }).catch((err) => { if (active) { setError(err.message); setCentral("off"); } });
    function finishLineLogin() {
      if (params.has("error")) setError("LINE 登入已取消，請重新登入");
      else if (params.get("code") && params.get("state")) {
        setProcessing(true);
        apiRequest("POST", "/api/admin/line-callback", { code: params.get("code"), state: params.get("state") })
          .then(() => { window.history.replaceState({}, "", "/"); onLoginSuccess(); })
          .catch((err) => { if (active) setError(err.message || "LINE 登入失敗"); })
          .finally(() => { if (active) setProcessing(false); });
      }
    }
    return () => { active = false; };
  }, []);

  function finishLogin() {
    if (new URLSearchParams(window.location.search).has("legacy")) window.history.replaceState({}, "", currentUrl());
    onLoginSuccess();
  }

  async function handleLineLogin() {
    setProcessing(true);
    setError("");
    try {
      const res = await apiRequest("GET", "/api/admin/line-login");
      const { url } = await res.json();
      window.location.assign(url);
    } catch (err: any) { setError(err.message || "LINE 登入失敗"); setProcessing(false); }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim()) {
      setError("請輸入密碼");
      return;
    }
    setProcessing(true);
    setError("");
    try {
      const res = await apiRequest("POST", "/api/admin/login", { password });
      const data = await res.json();
      if (data.id !== undefined) {
        finishLogin();
      }
    } catch (err: any) {
      setError(err.message || "登入失敗");
    } finally {
      setProcessing(false);
    }
  }

  async function handleDevLogin() {
    setProcessing(true);
    setError("");
    try {
      const res = await apiRequest("POST", "/api/admin/dev-login", {});
      const data = await res.json();
      if (data.id !== undefined) {
        finishLogin();
      }
    } catch (err: any) {
      setError(err.message || "快速登入失敗");
    } finally {
      setProcessing(false);
    }
  }

  if (central === "checking" || central === "redirecting") {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-muted-foreground">
        <div className="flex items-center gap-2">
          <Loader2 className="h-8 w-8 animate-spin" />
          {central === "redirecting" && <p>正在前往員工登入…</p>}
        </div>
        {central === "redirecting" && <GoogleLoginButton className="w-full max-w-xs" />}
      </div>
    );
  }

  if (central === "stuck") {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <Card className="w-full max-w-sm p-8 text-center space-y-4">
          <p role="alert" className="font-semibold">{failure === "denied" ? "此帳號沒有排班後台權限" : failure === "down" ? "登入中心暫時無法連線" : "登入沒有完成"}</p>
          {failure === "denied"
            ? <form method="post" action="/__auth/logout"><Button type="submit" className="w-full">換 Google 帳號登入</Button></form>
            : <GoogleLoginButton />}
          {options?.legacyLogin && <Button asChild variant="outline" className="w-full"><a href={currentUrl(true)}>使用舊登入</a></Button>}
        </Card>
      </div>
    );
  }

  // 讀不到狀態時當作舊登入不可用
  const legacy = options?.legacyLogin === true;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6" data-testid="admin-login-page">
      <Card className="w-full max-w-sm p-8">
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center mx-auto mb-4 shadow-lg shadow-blue-500/25">
            <ShieldCheck className="h-8 w-8 text-white" />
          </div>
          <h1 className="text-xl font-bold text-foreground mb-1" data-testid="text-admin-login-title">三蘆智慧管理</h1>
          <p className="text-sm text-muted-foreground">管理後台登入</p>
        </div>

        {error && (
          <div className="mb-6 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800" data-testid="text-admin-login-error">
            <p className="text-sm text-red-600 dark:text-red-400 text-center">{error}</p>
          </div>
        )}

        {(options?.centralLogin === true || !legacy) && <GoogleLoginButton className="w-full h-12 mb-4" disabled={processing} />}
        {options && !legacy && !options.centralLogin && <p className="text-sm text-center text-muted-foreground">登入服務尚未設定</p>}
        {legacy && <Button type="button" variant="outline" className="w-full h-12 mb-4" onClick={handleLineLogin} disabled={processing || !options?.lineEnabled} data-testid="button-admin-line-login">個人 LINE 登入</Button>}
        {legacy && options?.sharedPasswordEnabled && <form onSubmit={handleLogin} className="space-y-4">
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              type="password"
              placeholder="請輸入管理密碼"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pl-10 h-12"
              autoFocus
              data-testid="input-admin-password"
            />
          </div>
          <Button
            type="submit"
            className="w-full h-12 text-base font-semibold"
            disabled={processing}
            data-testid="button-admin-login"
          >
            {processing ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                驗證中...
              </>
            ) : (
              "登入"
            )}
          </Button>
        </form>}
        {legacy && !options?.sharedPasswordEnabled && <p className="text-sm text-muted-foreground">共用密碼登入已停用，請使用個人 LINE 登入。</p>}

        {IS_DEV && legacy && options?.sharedPasswordEnabled && (
          <div className="mt-4 pt-4 border-t border-border/50">
            <Button
              type="button"
              variant="outline"
              className="w-full h-10 text-sm gap-2 text-amber-600 border-amber-300 hover:bg-amber-50 dark:text-amber-400 dark:border-amber-700 dark:hover:bg-amber-950/30"
              onClick={handleDevLogin}
              disabled={processing}
              data-testid="button-dev-login"
            >
              <Zap className="h-4 w-4" />
              開發環境快速登入
            </Button>
            <p className="text-[11px] text-center text-muted-foreground mt-2">僅限沙盒環境使用，正式站不可用</p>
          </div>
        )}

        <p className="mt-4 text-xs text-center text-muted-foreground">
          僅限管理員登入
        </p>
      </Card>
    </div>
  );
}
