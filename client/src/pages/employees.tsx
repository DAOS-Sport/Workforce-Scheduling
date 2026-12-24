import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RegionTabs } from "@/components/region-tabs";
import { useRegion } from "@/lib/region-context";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Search, UserPlus, Phone, Mail, Edit2, RefreshCw, Trash2, ShieldCheck, StarOff, Star } from "lucide-react";
import type { Employee } from "@shared/schema";

const ROLE_LABELS: Record<string, string> = {
  "救生": "救生員",
  "守望": "守望員",
  "櫃台": "行政櫃台",
  "教練": "教練",
  "機電": "機電人員",
  "清潔": "清潔人員",
  "行政專員": "行政專員",
  "資訊工程師": "資訊工程師",
  "主管職": "主管職",
  "在校實習": "在校實習",
  "無職": "無職",
};

const EMPLOYMENT_TYPE_LABELS: Record<string, { label: string; variant: "default" | "secondary" | "outline" }> = {
  full_time: { label: "正職", variant: "default" },
  part_time: { label: "兼職", variant: "outline" },
};

const STATUS_MAP: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  active: { label: "在職", variant: "default" },
  inactive: { label: "離職", variant: "destructive" },
  suspended: { label: "停職", variant: "secondary" },
};

export default function EmployeesPage() {
  const { activeRegion } = useRegion();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [form, setForm] = useState({
    name: "",
    employeeCode: "",
    phone: "",
    email: "",
    lineId: "",
    status: "active",
    role: "救生",
    employmentType: "full_time",
    regionId: 0,
    isException: false,
  });
  const [syncResult, setSyncResult] = useState<{ created: number; updated: number; skipped: number; deactivated: number; errors: string[]; skipReasons?: Record<string, number>; totalFetched?: number } | null>(null);

  const { data: regionsData = [] } = useQuery<{ id: number; name: string; code: string }[]>({
    queryKey: ["/api/regions"],
  });
  const regionId = regionsData.find((r) => r.code === activeRegion)?.id ?? 0;

  const { data: employees = [], isLoading } = useQuery<Employee[]>({
    queryKey: ["/api/employees", "manage", activeRegion],
  });

  const { data: notImported } = useQuery<{ checkedAt: string | null; people: { employeeCode: string; name: string; reasons: string[] }[] }>({
    queryKey: ["/api/ragic/not-imported"],
  });

  // 離職員工照樣列出（狀態欄顯示「離職」），排在在職員工後面。
  const filteredEmployees = employees
    .filter((e) =>
      e.name.includes(search) ||
      e.employeeCode.includes(search) ||
      (e.phone && e.phone.includes(search))
    )
    .sort((a, b) => Number(a.status !== "active") - Number(b.status !== "active"));

  const createEmployee = useMutation({
    mutationFn: async (data: any) => {
      const res = await apiRequest("POST", "/api/employees", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      toast({ title: "員工已新增" });
      setDialogOpen(false);
      resetForm();
    },
    onError: (err: Error) => {
      toast({ title: "新增失敗", description: err.message, variant: "destructive" });
    },
  });

  const updateEmployee = useMutation({
    mutationFn: async ({ id, ...data }: any) => {
      const res = await apiRequest("PATCH", `/api/employees/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      toast({ title: "員工已更新" });
      setDialogOpen(false);
      resetForm();
    },
    onError: (err: Error) => {
      toast({ title: "更新失敗", description: err.message, variant: "destructive" });
    },
  });

  const deleteEmployee = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/employees/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      toast({ title: "員工已刪除（改為停用，紀錄保留）" });
    },
    onError: (err: Error) => {
      toast({ title: "刪除失敗", description: err.message, variant: "destructive" });
    },
  });

  const toggleAdmin = useMutation({
    mutationFn: async ({ id, isAdmin }: { id: number; isAdmin: boolean }) => {
      const res = await apiRequest("PATCH", `/api/employees/${id}`, { isAdmin });
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      toast({ title: data.isAdmin ? "已設為管理員" : "已取消管理員" });
    },
    onError: (err: Error) => {
      toast({ title: "操作失敗", description: err.message, variant: "destructive" });
    },
  });

  const toggleException = useMutation({
    mutationFn: async ({ id, isException }: { id: number; isException: boolean }) => {
      const res = await apiRequest("PATCH", `/api/employees/${id}`, { isException });
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      toast({ title: (data as any).isException ? "已設為破例員工" : "已取消破例員工" });
    },
    onError: (err: Error) => {
      toast({ title: "操作失敗", description: err.message, variant: "destructive" });
    },
  });

  const ragicSync = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/ragic/sync-employees");
      return res.json();
    },
    onSuccess: (data: any) => {
      // 202: another sync is running; this request was recorded and is run again right after it.
      if (data.status === "busy") {
        toast({ title: "已有 Ragic 同步在執行", description: "這次要求已記下，會在它結束後自動補跑" });
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ragic/not-imported"] });
      setSyncResult(data);
      const parts = [`新增 ${data.created}`, `更新 ${data.updated}`, `略過 ${data.skipped}`];
      if (data.deactivated > 0) parts.splice(2, 0, `停用 ${data.deactivated}`);
      if (data.totalFetched) parts.unshift(`拉取 ${data.totalFetched} 筆`);
      toast({
        title: "Ragic 同步完成",
        description: parts.join("、"),
      });
    },
    onError: (err: Error) => {
      // 409: the Ragic list has no employee code at all, so it is taken as incomplete and nothing was written.
      if (err.message.startsWith("409")) {
        let reason = err.message;
        try { reason = JSON.parse(err.message.slice(5)).message ?? reason; } catch {}
        toast({ title: "Ragic 名單不完整，未寫入", description: reason, variant: "destructive" });
        return;
      }
      toast({ title: "同步失敗", description: err.message, variant: "destructive" });
    },
  });

  const resetForm = () => {
    setForm({ name: "", employeeCode: "", phone: "", email: "", lineId: "", status: "active", role: "救生", employmentType: "full_time", regionId: regionId, isException: false });
    setEditingEmployee(null);
  };

  const openCreate = () => {
    resetForm();
    setDialogOpen(true);
  };

  const openEdit = (emp: Employee) => {
    setEditingEmployee(emp);
    setForm({
      name: emp.name,
      employeeCode: emp.employeeCode,
      phone: emp.phone || "",
      email: emp.email || "",
      lineId: emp.lineId || "",
      status: emp.status,
      role: emp.role,
      employmentType: emp.employmentType || "full_time",
      regionId: emp.regionId,
      isException: !!(emp as any).isException,
    });
    setDialogOpen(true);
  };

  const handleSave = () => {
    if (!form.name || !form.employeeCode) return;
    const payload = { ...form, regionId: form.regionId || regionId };
    if (editingEmployee) {
      updateEmployee.mutate({ id: editingEmployee.id, ...payload });
    } else {
      createEmployee.mutate(payload);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-auto">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-5 border-b border-border/50">
        <div>
          <h1 className="text-xl font-bold tracking-tight" data-testid="text-employees-title">員工管理</h1>
          <p className="text-sm text-muted-foreground mt-0.5">管理員工資料與在職狀態</p>
        </div>
        <RegionTabs />
      </div>

      <div className="p-4 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜尋姓名、編號、電話..."
                className="pl-8"
                data-testid="input-search-employee"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => ragicSync.mutate(undefined)}
              disabled={ragicSync.isPending}
              data-testid="button-ragic-sync"
            >
              <RefreshCw className={`h-4 w-4 mr-1.5 ${ragicSync.isPending ? "animate-spin" : ""}`} />
              {ragicSync.isPending ? "同步中..." : "Ragic 同步"}
            </Button>
            <Button onClick={openCreate} data-testid="button-add-employee">
              <UserPlus className="h-4 w-4 mr-1.5" />
              新增員工
            </Button>
          </div>
        </div>

        {syncResult && (syncResult.errors.length > 0 || (syncResult.skipReasons && Object.keys(syncResult.skipReasons).length > 0)) && (
          <Card className="p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/20 space-y-3">
            {syncResult.skipReasons && Object.keys(syncResult.skipReasons).length > 0 && (
              <div>
                <p className="text-sm font-medium text-amber-800 dark:text-amber-200 mb-1.5">
                  略過原因統計（共 {syncResult.skipped} 筆）
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(syncResult.skipReasons).map(([reason, count]) => (
                    <span key={reason} className="text-xs bg-amber-200/60 dark:bg-amber-800/40 text-amber-800 dark:text-amber-200 px-2 py-0.5 rounded-full">
                      {reason}：{count} 筆
                    </span>
                  ))}
                </div>
              </div>
            )}
            {syncResult.errors.length > 0 && (
              <div>
                <p className="text-sm font-medium text-amber-800 dark:text-amber-200 mb-1">警告訊息 ({syncResult.errors.length} 筆)</p>
                <ul className="text-xs text-amber-700 dark:text-amber-300 space-y-1 max-h-32 overflow-auto">
                  {syncResult.errors.map((err, i) => (
                    <li key={i}>• {err}</li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        )}

        {notImported?.checkedAt && notImported.people.length > 0 && (
          <Card className="p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/20" data-testid="card-not-imported">
            <details>
              <summary className="cursor-pointer text-sm font-medium text-amber-800 dark:text-amber-200">
                Ragic 有資料、但還不能打卡（{notImported.people.length} 人）
              </summary>
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                人資在 Ragic 改好後按「Ragic 同步」就會更新。上次檢查：{new Date(notImported.checkedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}
              </p>
              <ul className="mt-2 max-h-64 space-y-1.5 overflow-auto text-sm text-amber-900 dark:text-amber-100">
                {notImported.people.map((p, i) => (
                  <li key={i}>
                    <span className="font-medium">{p.name || "（沒填姓名）"}</span>（{p.employeeCode || "沒填員工編號"}）：{p.reasons.join("；")}
                  </li>
                ))}
              </ul>
            </details>
          </Card>
        )}

        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>姓名</TableHead>
                <TableHead>員工編號</TableHead>
                <TableHead>電話</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>聘雇</TableHead>
                <TableHead>職務</TableHead>
                <TableHead>狀態</TableHead>
                <TableHead className="w-[60px]">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 8 }).map((_, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-5 w-20" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : filteredEmployees.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    {search ? "找不到符合的員工" : "尚無員工資料"}
                  </TableCell>
                </TableRow>
              ) : (
                filteredEmployees.map((emp) => {
                  const statusInfo = STATUS_MAP[emp.status] || STATUS_MAP.active;
                  const empTypeInfo = EMPLOYMENT_TYPE_LABELS[emp.employmentType] || EMPLOYMENT_TYPE_LABELS.full_time;
                  return (
                    <TableRow key={emp.id} data-testid={`row-employee-${emp.id}`}>
                      <TableCell className="font-medium">{emp.name}</TableCell>
                      <TableCell className="text-muted-foreground font-mono text-xs">
                        {emp.employeeCode}
                      </TableCell>
                      <TableCell>
                        {emp.phone ? (
                          <a href={`tel:${emp.phone}`} className="flex items-center gap-1 text-sm text-primary hover:underline">
                            <Phone className="h-3 w-3" />
                            {emp.phone}
                          </a>
                        ) : (
                          <span className="text-muted-foreground text-sm">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {emp.email ? (
                          <a href={`mailto:${emp.email}`} className="flex items-center gap-1 text-sm text-primary hover:underline">
                            <Mail className="h-3 w-3" />
                            {emp.email}
                          </a>
                        ) : (
                          <span className="text-muted-foreground text-sm">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={empTypeInfo.variant}>{empTypeInfo.label}</Badge>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm">{ROLE_LABELS[emp.role] || emp.role}</span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className={(emp as any).isException ? "text-amber-500 hover:text-amber-600 hover:bg-amber-500/10" : "text-muted-foreground hover:text-foreground"}
                            onClick={() => toggleException.mutate({ id: emp.id, isException: !(emp as any).isException })}
                            title={(emp as any).isException ? "取消破例（恢復需有班次才看夥伴）" : "設為破例員工（無班次也能看今日夥伴）"}
                            data-testid={`button-toggle-exception-${emp.id}`}
                          >
                            {(emp as any).isException ? <Star className="h-3.5 w-3.5" /> : <StarOff className="h-3.5 w-3.5" />}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className={emp.isAdmin ? "text-blue-500 hover:text-blue-600 hover:bg-blue-500/10" : "text-muted-foreground hover:text-foreground"}
                            onClick={() => toggleAdmin.mutate({ id: emp.id, isAdmin: !emp.isAdmin })}
                            title={emp.isAdmin ? "取消管理員" : "設為管理員"}
                            data-testid={`button-toggle-admin-${emp.id}`}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => openEdit(emp)}
                            data-testid={`button-edit-employee-${emp.id}`}
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="text-red-500 hover:text-red-600 hover:bg-red-500/10"
                            onClick={() => {
                              if (confirm(`確定要刪除員工「${emp.name}」嗎？員工會被停用（顯示為離職），班表與打卡紀錄會保留。`)) {
                                deleteEmployee.mutate(emp.id);
                              }
                            }}
                            data-testid={`button-delete-employee-${emp.id}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingEmployee ? "編輯員工" : "新增員工"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>姓名 *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="員工姓名"
                  data-testid="input-employee-name"
                />
              </div>
              <div className="space-y-2">
                <Label>員工編號 *</Label>
                <Input
                  value={form.employeeCode}
                  onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                  placeholder="PT001"
                  data-testid="input-employee-code"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>電話</Label>
                <Input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="0912345678"
                  data-testid="input-employee-phone"
                />
              </div>
              <div className="space-y-2">
                <Label>Email</Label>
                <Input
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="email@example.com"
                  data-testid="input-employee-email"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>LINE ID</Label>
              <Input
                value={form.lineId}
                onChange={(e) => setForm({ ...form, lineId: e.target.value })}
                placeholder="LINE 用戶 ID（用於員工入口登入）"
                data-testid="input-employee-line-id"
              />
            </div>
            <div className="space-y-2">
              <Label>所屬區域</Label>
              <Select value={String(form.regionId || regionId)} onValueChange={(v) => setForm({ ...form, regionId: Number(v) })}>
                <SelectTrigger data-testid="select-employee-region">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {regionsData.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>聘雇類別</Label>
                <Select value={form.employmentType} onValueChange={(v) => setForm({ ...form, employmentType: v })}>
                  <SelectTrigger data-testid="select-employee-employment-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="full_time">正職</SelectItem>
                    <SelectItem value="part_time">兼職</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>職務</Label>
                <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                  <SelectTrigger data-testid="select-employee-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="救生">救生員</SelectItem>
                    <SelectItem value="守望">守望員</SelectItem>
                    <SelectItem value="櫃台">行政櫃台</SelectItem>
                    <SelectItem value="教練">教練</SelectItem>
                    <SelectItem value="機電">機電人員</SelectItem>
                    <SelectItem value="清潔">清潔人員</SelectItem>
                    <SelectItem value="行政專員">行政專員</SelectItem>
                    <SelectItem value="資訊工程師">資訊工程師</SelectItem>
                    <SelectItem value="主管職">主管職</SelectItem>
                    <SelectItem value="在校實習">在校實習</SelectItem>
                    <SelectItem value="無職">無職</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <input
              type="checkbox"
              id="isException"
              checked={form.isException}
              onChange={(e) => setForm({ ...form, isException: e.target.checked })}
              className="w-4 h-4 accent-amber-500"
              data-testid="checkbox-employee-exception"
            />
            <Label htmlFor="isException" className="text-sm cursor-pointer">
              破例員工（無排班也能查看今日工作夥伴）
            </Label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} data-testid="button-cancel-employee">
              取消
            </Button>
            <Button
              onClick={handleSave}
              disabled={!form.name || !form.employeeCode || createEmployee.isPending || updateEmployee.isPending}
              data-testid="button-save-employee"
            >
              {createEmployee.isPending || updateEmployee.isPending ? "儲存中..." : "儲存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
