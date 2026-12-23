import { useState, useEffect, useCallback, useRef } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MapPin, CheckCircle2, AlertTriangle, XCircle, Loader2, Navigation, Camera, ImagePlus, X, Send } from "lucide-react";
import { LocationPermissionHelp } from "@/components/portal/location-permission-help";
import { LineLoginRecovery } from "@/components/portal/line-login-recovery";
import { LOGIN_TIMEOUT_MS, urlWithoutAuthParams } from "@/lib/line-auth";
import { getClockPosition, GeoFailureActions, reportGeoFailure, type GeoFailureKind } from "./portal";

interface ClockInResult {
  status: "success" | "warning" | "fail" | "error";
  clockType: "in" | "out";
  venueName: string | null;
  distance: number | null;
  time: string;
  date: string;
  shiftInfo: string | null;
  failReason: string | null;
  employeeName: string | null;
  radius: number | null;
}

const REQUEST_ID_REUSE_MS = 2 * 60 * 1000;
/** 帶授權碼回來卻沒登入時，每個分頁只自動重試一次的記號。 */
const AUTH_RETRIED_KEY = "liff_auth_retried";

const newRequestId = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

type Stage = "init" | "login" | "ready" | "locating" | "submitting" | "done" | "error";

type LoginIssue = "denied" | "failed" | "slow" | "config";

const LOGIN_ISSUES: Record<LoginIssue, { title: string; body: string }> = {
  denied: {
    title: "沒有完成 LINE 授權",
    body: "剛才沒有同意授權，要同意授權才能打卡。請按「重新授權」，在 LINE 的畫面按同意。",
  },
  failed: {
    title: "LINE 登入失敗",
    body: "沒有取得您的 LINE 身分，還不能打卡。請按「重新登入」，出現授權畫面時按同意；仍然不行就改用手機瀏覽器打開員工入口。",
  },
  slow: {
    title: "LINE 登入等太久了",
    body: "網路較慢或 LINE 沒有回應。請按「重新登入」，或改用手機瀏覽器打開員工入口。",
  },
  config: {
    title: "打卡頁設定缺漏",
    body: "系統沒有設定 LINE 登入資訊。請改用手機瀏覽器打開員工入口打卡，並通知主管。",
  },
};

export default function LiffClockInPage() {
  const [stage, setStage] = useState<Stage>("init");
  const [loginIssue, setLoginIssue] = useState<LoginIssue>("failed");
  const [profile, setProfile] = useState<{ userId: string; displayName: string; pictureUrl?: string } | null>(null);
  const [result, setResult] = useState<ClockInResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [geoFailure, setGeoFailure] = useState<GeoFailureKind | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  // 防呆鎖：打卡請求進行中時擋掉重複觸發，但「不鎖死、不隱藏」按鈕本身。
  // 一定會在 finally 解除，確保成功打到卡前按鈕都還能再按。
  const inFlightRef = useRef(false);
  // 每次按下打卡一個 request id。送出後沒拿到伺服器的明確回覆（斷線、逾時、5xx）時，
  // 再按沿用同一個，伺服器若已記下就回第一次的結果、不會多記。拿到回覆就換新的；
  // 超過兩分鐘也換新的，免得很久以後的下班打卡被當成上班那次的重送。
  const requestRef = useRef<{ id: string; startedAt: number } | null>(null);

  useEffect(() => {
    initLiff();
  }, []);

  function showLoginIssue(issue: LoginIssue) {
    setLoginIssue(issue);
    setStage("login");
  }

  async function initLiff() {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("error");
    if (authError) {
      // 不自動再送授權，否則按拒絕的人會在 LINE 與打卡頁之間無限來回。
      window.history.replaceState({}, "", urlWithoutAuthParams(window.location.href));
      showLoginIssue(authError.toLowerCase() === "access_denied" ? "denied" : "failed");
      return;
    }
    const liffId = import.meta.env.VITE_LIFF_ID;
    if (!liffId) {
      showLoginIssue("config");
      return;
    }
    // 逾時只是先給說明和按鈕；身分晚一點回來仍然照常進入打卡畫面。
    const slowTimer = setTimeout(() => showLoginIssue("slow"), LOGIN_TIMEOUT_MS);
    try {
      const liffModule = await import("@line/liff");
      const liffInstance = liffModule.default;
      await liffInstance.init({ liffId });

      if (!liffInstance.isLoggedIn()) {
        // LIFF 瀏覽器裡不能自己呼叫 login()。帶 code 卻沒登入可能是授權後回到另一個瀏覽器，
        // 自動再試一次；試過還是這樣就停下來，免得繞圈。
        const returned = params.has("code");
        if (liffInstance.isInClient() || (returned && sessionStorage.getItem(AUTH_RETRIED_KEY))) {
          clearTimeout(slowTimer);
          showLoginIssue("failed");
          return;
        }
        if (returned) {
          sessionStorage.setItem(AUTH_RETRIED_KEY, "1");
          window.history.replaceState({}, "", urlWithoutAuthParams(window.location.href));
        }
        // 跳轉沒有發生時，逾時說明仍會出現。
        liffInstance.login();
        return;
      }

      const userProfile = await liffInstance.getProfile();
      clearTimeout(slowTimer);
      sessionStorage.removeItem(AUTH_RETRIED_KEY);
      // 授權碼用過就清掉，免得分頁日後重載時被當成剛授權回來而不再自動登入。
      window.history.replaceState({}, "", urlWithoutAuthParams(window.location.href));
      setProfile({
        userId: userProfile.userId,
        displayName: userProfile.displayName,
        pictureUrl: userProfile.pictureUrl,
      });
      setStage("ready");
      // 不在載入時背景請求 GPS 權限：使用者常會在還沒看懂畫面時誤按「拒絕」，
      // 一旦拒絕瀏覽器會永久記住、之後無法再跳出請求。改為只在使用者主動
      // 點「GPS 打卡」按鈕時（handleClockIn）才請求，確保權限視窗出現在明確情境下。
    } catch (err: any) {
      clearTimeout(slowTimer);
      console.error("LIFF init error:", err);
      showLoginIssue("failed");
    }
  }

  const handleClockIn = useCallback(async () => {
    if (!profile) return;
    // 防呆：請求進行中時，重複點擊一律忽略（不重送、不鎖死按鈕、不讓畫面卡住）。
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setResult(null);
    setGeoFailure(null);
    setErrorCode(null);
    setStage("locating");

    try {
      const position = await getClockPosition("liff");

      const { latitude, longitude, accuracy: acc } = position.coords;
      setAccuracy(Math.round(acc));
      setStage("submitting");

      if (!requestRef.current || Date.now() - requestRef.current.startedAt > REQUEST_ID_REUSE_MS) {
        requestRef.current = { id: newRequestId(), startedAt: Date.now() };
      }
      const resp = await fetch("/api/liff/clock-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lineUserId: profile.userId,
          latitude,
          longitude,
          accuracy: Math.round(acc),
          requestId: requestRef.current.id,
        }),
      });
      if (!(resp.status >= 500)) requestRef.current = null;

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.message || "打卡請求失敗");
      }

      const data: ClockInResult = await resp.json();
      setResult(data);
      if (data.status === "fail" && data.radius && acc > data.radius) {
        reportGeoFailure("POOR_ACCURACY", "liff");
        setGeoFailure("POOR_ACCURACY");
        setErrorMsg(`${data.failReason || "打卡失敗"}。定位精度不足，請重新取得位置或申請補打卡。`);
        setStage("error");
        return;
      }
      setStage("done");
    } catch (err: any) {
      console.error("Clock-in error:", err);
      setGeoFailure(err.geoKind ?? null);
      setErrorCode(err.code ?? null);
      if (err.code === 1) {
        setErrorMsg("位置存取權限被拒絕");
      } else if (err.code === 2) {
        setErrorMsg("無法取得您的位置，請確認 GPS 已開啟。");
      } else if (err.code === 3) {
        setErrorMsg("定位逾時，請到戶外空曠處再試一次。");
      } else {
        setErrorMsg(err.message || "打卡過程發生錯誤");
      }
      setStage("error");
    } finally {
      // 無論成功、失敗或逾時，都解除防呆鎖 → 按鈕永遠可以再按，絕不會「按一次就鎖死」。
      inFlightRef.current = false;
    }
  }, [profile]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-900 to-slate-800 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm">
        {profile && (
          <div className="text-center mb-6" data-testid="text-employee-info">
            {profile.pictureUrl && (
              <img
                src={profile.pictureUrl}
                alt=""
                className="w-16 h-16 rounded-full mx-auto mb-2 border-2 border-white/20"
              />
            )}
            <p className="text-white/80 text-sm">你好，</p>
            <p className="text-white text-lg font-semibold">{profile.displayName}</p>
          </div>
        )}

        {stage === "init" && (
          <Card className="p-8 text-center bg-slate-800/50 border-slate-700">
            <Loader2 className="h-10 w-10 animate-spin mx-auto text-blue-400 mb-4" />
            <p className="text-white/70">正在初始化...</p>
          </Card>
        )}

        {stage === "login" && (
          <Card className="p-6 text-center bg-slate-800/50 border-slate-700" data-testid="card-login-issue">
            <div className="w-16 h-16 rounded-full bg-orange-500/20 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="h-8 w-8 text-orange-400" />
            </div>
            <p className="text-white font-medium mb-2" role="alert">{LOGIN_ISSUES[loginIssue].title}</p>
            <p className="text-white/70 text-sm mb-6">{LOGIN_ISSUES[loginIssue].body}</p>
            <LineLoginRecovery restartLabel={loginIssue === "denied" ? "重新授權" : "重新登入"} />
          </Card>
        )}

        {(stage === "ready" || stage === "locating" || stage === "submitting") && (() => {
          // 防呆：上班打卡按鈕在「成功打到卡」前全程保留、永不消失也不 disabled。
          // 定位中 / 送出中只是把按鈕變成進度狀態，重複點擊由 inFlightRef 安全擋掉。
          const busy = stage === "locating" || stage === "submitting";
          return (
          <Card className="p-8 bg-slate-800/50 border-slate-700">
            <div className="text-center">
              <div className={`w-20 h-20 rounded-full bg-blue-500/20 flex items-center justify-center mx-auto mb-6 ${busy ? "animate-pulse" : ""}`}>
                {stage === "submitting"
                  ? <Loader2 className="h-10 w-10 text-blue-400 animate-spin" />
                  : <Navigation className="h-10 w-10 text-blue-400" />}
              </div>
              <p className="text-white/60 text-sm mb-6">
                {stage === "locating"
                  ? "正在定位中…請確認已開啟 GPS"
                  : stage === "submitting"
                    ? `正在送出打卡…請稍候${accuracy ? `（GPS 精度 ±${accuracy}m）` : ""}`
                    : "點擊下方按鈕，系統將自動取得您的 GPS 位置進行打卡"}
              </p>
              <Button
                size="lg"
                className="w-full h-14 text-lg font-semibold bg-blue-600 hover:bg-blue-700"
                onClick={handleClockIn}
                data-testid="button-clock-in"
              >
                {busy ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    {stage === "locating" ? "定位中…" : "打卡中…"}
                  </>
                ) : (
                  <>
                    <Navigation className="mr-2 h-5 w-5" />
                    GPS 打卡
                  </>
                )}
              </Button>
              {busy && (
                <p className="text-white/40 text-xs mt-3">打卡成功前按鈕都會保留，請稍候…</p>
              )}
            </div>
          </Card>
          );
        })()}

        {stage === "done" && result && (
          <ResultCard
            result={result}
            accuracy={accuracy}
            lineUserId={profile?.userId}
            displayName={profile?.displayName}
            onRetry={() => { setResult(null); setStage("ready"); }}
          />
        )}

        {stage === "error" && errorCode === 1 ? (
          <Card className="bg-slate-800/50 border-slate-700 overflow-hidden" data-testid="card-permission-guide">
            <div className="bg-orange-500/20 border-b border-orange-500/30 p-5 text-center">
              <div className="w-16 h-16 rounded-full bg-orange-500/20 flex items-center justify-center mx-auto mb-3">
                <MapPin className="h-8 w-8 text-orange-400" />
              </div>
              <p className="text-orange-300 font-bold text-base">需要開啟位置權限</p>
              <p className="text-orange-200/70 text-xs mt-1">請依下方步驟開啟後再打卡</p>
            </div>

            <div className="p-5 space-y-4">
              {geoFailure ? <GeoFailureActions kind={geoFailure} lineUserId={profile?.userId} onRetry={handleClockIn} retryTestId="button-retry" /> : <LocationPermissionHelp />}

              <p className="text-center text-white/30 text-[11px]">
                開啟後若還是有問題，請聯絡主管
              </p>

              {!geoFailure && <Button
                variant="outline"
                className="w-full border-slate-600 text-white hover:bg-slate-700"
                onClick={() => { setErrorMsg(""); setErrorCode(null); setStage("ready"); }}
                data-testid="button-retry"
              >
                我已開啟，重試打卡
              </Button>}
            </div>
          </Card>
        ) : stage === "error" ? (
          <Card className="p-8 text-center bg-slate-800/50 border-slate-700">
            <div className="w-20 h-20 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-4">
              <XCircle className="h-10 w-10 text-red-400" />
            </div>
            <p className="text-white font-medium mb-2">發生錯誤</p>
            <p className="text-white/60 text-sm whitespace-pre-line mb-6">{errorMsg}</p>
            {geoFailure ? <GeoFailureActions kind={geoFailure} lineUserId={profile?.userId} onRetry={handleClockIn} retryTestId="button-retry" /> : <Button
              variant="outline"
              className="w-full border-slate-600 text-white hover:bg-slate-700"
              onClick={() => { setErrorMsg(""); setErrorCode(null); setStage("ready"); }}
              data-testid="button-retry"
            >
              重試
            </Button>}
          </Card>
        ) : null}

        {stage === "error" && profile && (() => {
          const twNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
          const pad = (n: number) => String(n).padStart(2, "0");
          return (
            <PhotoProofSection
              result={{
                status: "fail",
                clockType: "in",
                venueName: null,
                distance: null,
                time: `${pad(twNow.getHours())}:${pad(twNow.getMinutes())}`,
                date: `${twNow.getFullYear()}-${pad(twNow.getMonth() + 1)}-${pad(twNow.getDate())}`,
                shiftInfo: null,
                failReason: errorMsg,
                employeeName: profile.displayName,
                radius: null,
              }}
              lineUserId={profile.userId}
              displayName={profile.displayName}
              subtitle={
                errorCode === 1
                  ? "位置權限被拒，無法 GPS 打卡，請拍攝現場照片送交主管確認"
                  : "定位發生問題，請拍攝現場照片說明狀況，送交主管確認"
              }
            />
          );
        })()}

        <p className="text-center text-white/30 text-xs mt-6">
          駿斯運動 GPS 打卡系統
        </p>
      </div>
    </div>
  );
}

// ── Photo proof section (shown on any fail / error so admin can review) ──────

type ProofStage = "idle" | "submitting" | "submitted" | "error";

function PhotoProofSection({
  result,
  lineUserId,
  displayName,
  subtitle,
}: {
  result: ClockInResult;
  lineUserId?: string;
  displayName?: string;
  subtitle?: string;
}) {
  const [photos, setPhotos] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [proofStage, setProofStage] = useState<ProofStage>("idle");
  const [proofError, setProofError] = useState("");
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const addPhoto = (file: File) => {
    if (photos.length >= 3) return;
    const url = URL.createObjectURL(file);
    setPhotos((prev) => [...prev, file]);
    setPreviews((prev) => [...prev, url]);
  };

  const removePhoto = (idx: number) => {
    URL.revokeObjectURL(previews[idx]);
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
    setPreviews((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    if (photos.length === 0) {
      setProofError("請先拍攝或選擇至少一張照片");
      return;
    }
    setProofStage("submitting");
    setProofError("");

    try {
      const formData = new FormData();
      const payload = {
        context: subtitle ?? "拍照證明 — GPS 超出打卡範圍",
        employee: {
          name: displayName || result.employeeName || "未知",
          lineUserId: lineUserId || "",
        },
        clockResult: {
          status: result.status,
          clockType: result.clockType,
          time: result.time,
          date: result.date,
          venueName: result.venueName,
          distance: result.distance,
          failReason: result.failReason,
        },
        userNote: note.trim() || "員工提交拍照證明",
      };
      formData.append("data", JSON.stringify(payload));
      photos.forEach((p) => formData.append("images", p));

      const resp = await fetch("/api/anomaly-report", { method: "POST", body: formData });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.message || "送出失敗");
      }
      setProofStage("submitted");
    } catch (err: any) {
      setProofError(err.message || "送出失敗，請稍後再試");
      setProofStage("error");
    }
  };

  if (proofStage === "submitted") {
    return (
      <div className="mt-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 p-5 text-center">
        <CheckCircle2 className="h-10 w-10 text-emerald-400 mx-auto mb-2" />
        <p className="text-emerald-300 font-semibold text-sm">拍照證明已送出</p>
        <p className="text-emerald-200/60 text-xs mt-1">
          主管收到後將確認您的出勤狀況，如需補卡請聯繫主管
        </p>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 overflow-hidden" data-testid="section-photo-proof">
      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-amber-500/20">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-amber-500/20 flex items-center justify-center shrink-0">
            <Camera className="h-4 w-4 text-amber-400" />
          </div>
          <div>
            <p className="text-amber-300 font-semibold text-sm leading-tight">請拍照證明您目前在場館內執勤</p>
            <p className="text-amber-200/60 text-[11px] mt-0.5">{subtitle ?? "GPS 定位超出範圍，請拍攝現場照片送交主管確認"}</p>
          </div>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {/* Photo grid */}
        <div className="grid grid-cols-3 gap-2">
          {previews.map((src, idx) => (
            <div key={idx} className="relative aspect-square rounded-xl overflow-hidden bg-slate-700" data-testid={`photo-preview-${idx}`}>
              <img src={src} alt="" className="w-full h-full object-cover" />
              <button
                onClick={() => removePhoto(idx)}
                className="absolute top-1 right-1 w-5 h-5 bg-black/60 rounded-full flex items-center justify-center"
                data-testid={`button-remove-photo-${idx}`}
              >
                <X className="h-3 w-3 text-white" />
              </button>
            </div>
          ))}

          {photos.length < 3 && (
            <button
              onClick={() => cameraInputRef.current?.click()}
              className="aspect-square rounded-xl border-2 border-dashed border-amber-500/40 flex flex-col items-center justify-center gap-1 bg-amber-500/5 hover:bg-amber-500/10 transition-colors"
              data-testid="button-take-photo"
            >
              <Camera className="h-6 w-6 text-amber-400/70" />
              <span className="text-[10px] text-amber-400/70 font-medium">拍照</span>
            </button>
          )}
        </div>

        {/* Camera input (hidden) — capture from camera */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) addPhoto(file);
            e.target.value = "";
          }}
          data-testid="input-camera-capture"
        />

        {/* Gallery input (hidden) — pick from library */}
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            files.slice(0, 3 - photos.length).forEach(addPhoto);
            e.target.value = "";
          }}
          data-testid="input-gallery-select"
        />

        {/* Alternate: pick from gallery */}
        {photos.length < 3 && (
          <button
            onClick={() => galleryInputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-xl border border-amber-500/25 text-amber-400/70 text-xs hover:bg-amber-500/10 transition-colors"
            data-testid="button-select-gallery"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            從相簿選取（最多 {3 - photos.length} 張）
          </button>
        )}

        {/* Note */}
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="補充說明（選填）：例如「我在三民場館救生員崗位」…"
          className="w-full bg-slate-800/60 border border-slate-600/50 rounded-xl text-white/80 text-xs placeholder:text-white/30 p-3 resize-none focus:outline-none focus:ring-1 focus:ring-amber-500/50"
          rows={2}
          data-testid="textarea-photo-note"
        />

        {proofError && (
          <p className="text-red-400 text-xs text-center" data-testid="text-proof-error">{proofError}</p>
        )}

        {/* Submit */}
        <button
          onClick={handleSubmit}
          disabled={proofStage === "submitting" || photos.length === 0}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl font-semibold text-sm bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-black transition-colors"
          data-testid="button-submit-photo-proof"
        >
          {proofStage === "submitting" ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              送出中...
            </>
          ) : (
            <>
              <Send className="h-4 w-4" />
              送出拍照證明
            </>
          )}
        </button>

        <p className="text-center text-white/25 text-[10px]">
          照片將送交主管確認，不影響 GPS 打卡紀錄
        </p>
      </div>
    </div>
  );
}

// ── Result card ───────────────────────────────────────────────────────────────

function ResultCard({
  result,
  accuracy,
  lineUserId,
  displayName,
  onRetry,
}: {
  result: ClockInResult;
  accuracy: number | null;
  lineUserId?: string;
  displayName?: string;
  onRetry: () => void;
}) {
  const isSuccess = result.status === "success";
  const isWarning = result.status === "warning";
  const isFail = result.status === "fail" || result.status === "error";

  const bgColor = isSuccess ? "bg-green-500/20" : isWarning ? "bg-yellow-500/20" : "bg-red-500/20";
  const iconColor = isSuccess ? "text-green-400" : isWarning ? "text-yellow-400" : "text-red-400";
  const Icon = isSuccess ? CheckCircle2 : isWarning ? AlertTriangle : XCircle;

  const clockLabel = result.clockType === "in" ? "上班打卡" : "下班打卡";
  const isNotBound = isFail && (result.failReason?.includes("尚未綁定") || result.failReason?.includes("找不到員工"));
  const isDistanceFail = isFail && !isNotBound;

  const statusText = isSuccess
    ? `${clockLabel}成功！`
    : isWarning
      ? "打卡已記錄（無排班）"
      : result.failReason || "打卡失敗";

  return (
    <div>
      <Card className="p-6 bg-slate-800/50 border-slate-700" data-testid="card-clock-result">
        <div className="text-center mb-4">
          <div className={`w-16 h-16 rounded-full ${bgColor} flex items-center justify-center mx-auto mb-3`}>
            <Icon className={`h-8 w-8 ${iconColor}`} />
          </div>
          <p className={`text-lg font-semibold ${iconColor}`}>{statusText}</p>
        </div>

        {isNotBound && (
          <div className="bg-orange-500/10 border border-orange-500/30 rounded-lg p-4 mb-4" data-testid="card-not-bound-guide">
            <p className="text-orange-300 font-semibold text-sm mb-2">帳號綁定步驟：</p>
            <ol className="text-orange-200/80 text-xs leading-relaxed space-y-1.5 list-decimal list-inside">
              <li>回到 LINE 官方帳號對話</li>
              <li>傳送您的<strong>「員工編號」</strong>（純數字）</li>
              <li>系統自動完成綁定</li>
              <li>綁定成功後即可打卡</li>
            </ol>
            <p className="text-orange-400/60 text-[11px] mt-2">如不確定員工編號，請洽詢主管或 HR。</p>
          </div>
        )}

        <div className="space-y-2 text-sm">
          {result.employeeName && (
            <InfoRow label="員工" value={result.employeeName} />
          )}
          {result.venueName && (
            <InfoRow label="場館" value={result.venueName} />
          )}
          {result.distance !== null && (
            <InfoRow label="距離" value={`${result.distance}m${result.radius ? ` / 需在 ${result.radius}m 內` : ""}`} />
          )}
          <InfoRow label="時間" value={`${result.date} ${result.time}`} />
          {result.shiftInfo && (
            <InfoRow label="班別" value={result.shiftInfo} />
          )}
          {isSuccess && result.failReason && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-500/20 border border-orange-500/30">
              <AlertTriangle className="h-4 w-4 text-orange-400 shrink-0" />
              <span className="text-orange-300 font-medium text-sm" data-testid="text-late-info">{result.failReason}</span>
            </div>
          )}
          {accuracy && (
            <InfoRow label="GPS 精度" value={`±${accuracy}m`} />
          )}
        </div>

        <Button
          variant="outline"
          className="w-full mt-6 border-slate-600 text-white hover:bg-slate-700"
          onClick={onRetry}
          data-testid="button-clock-again"
        >
          再次打卡
        </Button>
      </Card>

      {isFail && (
        <PhotoProofSection
          result={result}
          lineUserId={lineUserId}
          displayName={displayName}
          subtitle={
            isDistanceFail
              ? "GPS 定位超出範圍，請拍攝現場照片送交主管確認"
              : "請拍攝現場照片說明狀況，送交主管確認"
          }
        />
      )}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between py-1.5 border-b border-slate-700/50">
      <span className="text-white/50">{label}</span>
      <span className="text-white font-medium">{value}</span>
    </div>
  );
}
