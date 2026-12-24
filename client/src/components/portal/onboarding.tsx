/** 新人報到清單。只提醒，絕不擋打卡：首頁小卡在載入中或查詢失敗時什麼也不顯示。 */
import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle, ClipboardCheck, ExternalLink } from "lucide-react";
import { queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export interface OnboardingReading {
  id: number;
  category: string;
  title: string;
  content: string;
  contentType: string;
  videoUrl: string | null;
  done: boolean;
}

interface Onboarding {
  isNewcomer: boolean;
  allDone: boolean;
  steps: Array<{ key: string; label: string; done: boolean }>;
  readings: OnboardingReading[];
}

export const onboardingKey = (employeeId: number) => ["/api/portal/onboarding", employeeId];

function useOnboarding(employeeId: number, lineUserId: string) {
  return useQuery<Onboarding>({
    queryKey: onboardingKey(employeeId),
    enabled: !!lineUserId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/portal/onboarding/${employeeId}`, {
        headers: { "x-line-user-id": lineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });
}

type Who = { employeeId: number; lineUserId: string };

/** 內容卡片回報「看完了沒」用的回呼。 */
export interface ReadingWatch {
  onImagesLoaded: () => void;
  onImagesError: () => void;
  onVideoOpened: () => void;
}

type RenderReading = (reading: OnboardingReading, watch?: ReadingWatch) => ReactNode;

/** 一則流程內容；還沒確認的，看完才能按「我看完了」（只在畫面上限制）。 */
function ReadingEntry({ reading, renderReading, sending, onAck }: {
  reading: OnboardingReading;
  renderReading: RenderReading;
  sending: boolean;
  onAck: () => void;
}) {
  const [images, setImages] = useState<"loading" | "loaded" | "error">("loading");
  const [videoOpened, setVideoOpened] = useState(false);
  if (reading.done) return <div className="space-y-2">{renderReading(reading)}</div>;

  let locked: string | null = null;
  if (reading.contentType === "image" && images !== "loaded") {
    locked = images === "error" ? "圖片載入失敗，請重新開啟這頁" : "圖片載入中";
  }
  // 沒填網址的影片沒有連結可點，不擋。
  if (reading.contentType === "video" && reading.videoUrl && !videoOpened) locked = "請先點開影片";

  return (
    <div className="space-y-2">
      {renderReading(reading, {
        onImagesLoaded: () => setImages("loaded"),
        onImagesError: () => setImages("error"),
        onVideoOpened: () => setVideoOpened(true),
      })}
      <button
        type="button"
        className="w-full h-10 rounded-lg bg-juns-green hover:bg-juns-green/90 text-white text-sm font-medium disabled:opacity-50"
        disabled={sending || !!locked}
        onClick={onAck}
        data-testid={`button-onboarding-done-${reading.id}`}
      >
        我看完了
      </button>
      {locked && (
        <p className="text-xs text-center text-slate-500" data-testid={`text-onboarding-locked-${reading.id}`}>{locked}</p>
      )}
    </div>
  );
}

export function OnboardingHomeCard({ employeeId, lineUserId, onOpen }: Who & { onOpen: () => void }) {
  const { data, isError } = useOnboarding(employeeId, lineUserId);
  if (isError || !data?.isNewcomer || data.allDone) return null;
  const items = [...data.steps, ...data.readings];
  return (
    <div className="px-4 pb-4">
      <div className="border border-juns-border rounded-xl bg-white px-4 py-3 flex items-center gap-2" data-testid="card-onboarding-home">
        <ClipboardCheck className="h-4 w-4 shrink-0 text-juns-teal" />
        <span className="flex-1 text-sm font-semibold text-juns-navy">
          新人報到 已完成 {items.filter((i) => i.done).length}／{items.length}
        </span>
        <button type="button" className="text-sm font-medium text-juns-teal" onClick={onOpen} data-testid="button-open-onboarding">
          查看
        </button>
      </div>
    </div>
  );
}

export function OnboardingView({
  employeeId, lineUserId, renderReading, onOpenCompanySystems,
}: Who & {
  renderReading: RenderReading;
  onOpenCompanySystems: () => void;
}) {
  const { toast } = useToast();
  const { data, isError } = useOnboarding(employeeId, lineUserId);
  const ack = useMutation({
    mutationFn: async (guidelineId: number) => {
      const res = await fetch("/api/portal/acknowledge-all", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-line-user-id": lineUserId },
        body: JSON.stringify({ employeeId, guidelineIds: [guidelineId] }),
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}`);
    },
    // 回傳 promise：清單更新完之前按鈕保持停用，避免重複送出。
    onSuccess: () => queryClient.invalidateQueries({ queryKey: onboardingKey(employeeId) }),
    onError: () => toast({ title: "送出失敗，請再試一次", variant: "destructive" }),
  });

  return (
    <div className="max-w-lg mx-auto p-4 pb-8 space-y-4" data-testid="view-onboarding">
      {isError && !data ? (
        <p className="text-sm text-center text-slate-400 py-3">流程說明載入失敗，請稍後再試</p>
      ) : !data?.readings ? (
        <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
      ) : (
        <>
          {data.isNewcomer && (
            <ul className="border border-juns-border rounded-xl bg-white divide-y divide-juns-border" data-testid="list-onboarding-checklist">
              {[
                ...data.steps.map((s) => ({ id: `step-${s.key}`, label: s.label, done: s.done })),
                ...data.readings.map((r) => ({ id: `reading-${r.id}`, label: r.title, done: r.done })),
              ].map((item) => (
                <li key={item.id} className="flex items-center gap-2 px-4 py-2.5 text-sm text-juns-navy" data-testid={`onboarding-item-${item.id}`} data-done={item.done}>
                  {item.done
                    ? <CheckCircle2 className="h-4 w-4 shrink-0 text-juns-green" aria-label="已完成" />
                    : <Circle className="h-4 w-4 shrink-0 text-slate-300" aria-label="未完成" />}
                  {item.label}
                </li>
              ))}
            </ul>
          )}

          {data.readings.length === 0 ? (
            <p className="text-sm text-center text-slate-400 py-3">目前沒有流程說明</p>
          ) : (
            data.readings.map((r) => (
              <ReadingEntry key={r.id} reading={r} renderReading={renderReading} sending={ack.isPending} onAck={() => ack.mutate(r.id)} />
            ))
          )}
        </>
      )}

      <div className="rounded-xl border border-juns-border bg-white p-4 space-y-3">
        <p className="text-xs text-slate-600">要用後台的人，請人資在 Ragic 補上你登入用的 Google 信箱</p>
        <button
          type="button"
          className="w-full h-10 flex items-center justify-center gap-2 rounded-lg border border-juns-border text-sm font-medium text-juns-navy hover:bg-slate-50"
          onClick={onOpenCompanySystems}
          data-testid="button-onboarding-company-systems"
        >
          <ExternalLink className="h-4 w-4 text-slate-400" />
          公司系統
        </button>
      </div>
    </div>
  );
}
