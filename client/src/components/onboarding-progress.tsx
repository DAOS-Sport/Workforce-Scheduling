/** 後台「新人流程」分頁上方的新人進度。 */
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

interface Progress {
  items: Array<{ employeeId: number; name: string; employeeCode: string; done: number; total: number; missing: string[] }>;
  noFootprintCount: number;
}

export function OnboardingProgress() {
  // 進度隨員工操作改變，每次打開分頁都重查。
  const { data, isError } = useQuery<Progress>({ queryKey: ["/api/guidelines/onboarding-progress"], staleTime: 0 });
  if (isError) return <p className="mb-4 text-sm text-muted-foreground">新人進度載入失敗</p>;
  if (!data) return <Skeleton className="mb-4 h-20 w-full" />;
  return (
    <Card className="mb-4" data-testid="card-onboarding-progress">
      <CardContent className="p-4 space-y-2">
        <h2 className="text-sm font-semibold">新人進度（{data.items.length} 人）</h2>
        {data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">目前沒有新人</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.items.map((p) => (
              <li key={p.employeeId} className="py-2 text-sm" data-testid={`row-onboarding-progress-${p.employeeId}`}>
                <div className="flex items-center justify-between gap-2">
                  <span>{p.name} <span className="text-xs text-muted-foreground">{p.employeeCode}</span></span>
                  <span className="font-mono">{p.done}／{p.total}</span>
                </div>
                {p.missing.length > 0 && <p className="text-xs text-muted-foreground">缺：{p.missing.join("、")}</p>}
              </li>
            ))}
          </ul>
        )}
        {data.noFootprintCount > 0 && (
          <p className="text-xs text-muted-foreground">另有 {data.noFootprintCount} 位在職者沒有任何班表、打卡或簽收紀錄，未列出。</p>
        )}
      </CardContent>
    </Card>
  );
}
