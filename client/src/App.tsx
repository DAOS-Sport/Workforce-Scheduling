import { useEffect, useRef, useState, type ReactNode } from "react";
import { Switch, Route, useLocation } from "wouter";
import { queryClient, REQUEST_FAILED_EVENT } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { ThemeProvider } from "@/lib/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { RegionProvider } from "@/lib/region-context";
import NotFound from "@/pages/not-found";
import DashboardPage from "@/pages/dashboard";
import SchedulePage from "@/pages/schedule";
import EmployeesPage from "@/pages/employees";
import VenuesPage from "@/pages/venues";
import AttendancePage from "@/pages/attendance";
import GuidelinesPage from "@/pages/guidelines";
import ClockRecordsPage from "@/pages/clock-records";
import AnomalyReportsPage from "@/pages/anomaly-reports";
import WeeklyAttendancePage from "@/pages/weekly-attendance";
import SalaryReportPage from "@/pages/salary-report";
import ReportsPage from "@/pages/reports";
import LeaveRequestsPage from "@/pages/leave-requests";
import { Redirect } from "wouter";
import PortalPage from "@/pages/portal";
import LiffClockInPage from "@/pages/liff-clock-in";
import AdminLoginPage, { clearCentralLoginMark, GoogleLoginButton } from "@/pages/admin-login";
import MobileHrPage from "@/pages/mobile-hr";
import GuidelineAcksPage from "@/pages/guideline-acks";
import SopPage from "@/pages/sop";
import AvailabilityPage from "@/pages/availability";
import ItMonitorPage from "@/pages/it-monitor";
import PermissionsPage from "@/pages/permissions";
import AuditPage from "@/pages/audit";
import { ADMIN_PAGES, canReadPage, canonicalAdminPath } from "@shared/admin-permissions";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

function AdminRouter({ permissions }: { permissions: string[] }) {
  const [location] = useLocation();
  let path = location;
  try { path = canonicalAdminPath(location); } catch { /* The server rejects malformed URLs. */ }
  if (!canReadPage(permissions, path)) {
    const firstPage = ADMIN_PAGES.find((page) => canReadPage(permissions, page.path));
    if (path === "/" && firstPage) return <Redirect to={firstPage.path} />;
    return <p role="alert">您沒有此頁面的權限。</p>;
  }
  return (
    <Switch>
      <Route path="/" component={DashboardPage} />
      <Route path="/schedule" component={SchedulePage} />
      <Route path="/employees" component={EmployeesPage} />
      <Route path="/venues" component={VenuesPage} />
      <Route path="/attendance" component={AttendancePage} />
      <Route path="/guidelines" component={GuidelinesPage} />
      <Route path="/clock-records" component={ClockRecordsPage} />
      <Route path="/anomaly-reports" component={AnomalyReportsPage} />
      <Route path="/weekly-attendance" component={WeeklyAttendancePage} />
      <Route path="/salary-report" component={SalaryReportPage} />
      <Route path="/reports" component={ReportsPage} />
      <Route path="/leave-requests" component={LeaveRequestsPage} />
      <Route path="/guideline-acks" component={GuidelineAcksPage} />
      <Route path="/sop" component={SopPage} />
      <Route path="/availability" component={AvailabilityPage} />
      <Route path="/it-monitor" component={ItMonitorPage} />
      <Route path="/permissions" component={PermissionsPage} />
      <Route path="/audit" component={AuditPage} />
      <Route path="/announcements">{() => <Redirect to="/guidelines" />}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function AdminLayout({ adminName, onLogout, permissions }: { adminName: string; onLogout: () => void; permissions: string[] }) {
  const style = {
    "--sidebar-width": "15rem",
    "--sidebar-width-icon": "3.5rem",
  };

  return (
    <RegionProvider>
      <SidebarProvider style={style as React.CSSProperties}>
        <div className="flex h-screen w-full">
          <AppSidebar adminName={adminName} onLogout={onLogout} permissions={permissions} />
          <div className="flex flex-col flex-1 min-w-0">
            <header className="flex items-center justify-between gap-2 p-2 border-b">
              <SidebarTrigger data-testid="button-sidebar-toggle" />
              <ThemeToggle />
            </header>
            <main className="flex-1 overflow-hidden">
              <AdminRouter permissions={permissions} />
            </main>
          </div>
        </div>
      </SidebarProvider>
    </RegionProvider>
  );
}

type AdminMe = { id: number; name: string; permissions: string[]; authKind?: string };

// 中央登出要讓瀏覽器整頁換到中央的登出頁，fetch 做不到
function submitCentralLogout() {
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/__auth/logout";
  document.body.appendChild(form);
  form.submit();
}

async function isCentralSession() {
  try {
    const res = await fetch("/__auth/status", { credentials: "include" });
    return (await res.json()).loggedIn === true;
  } catch {
    return false;
  }
}

function GuardMessage({ title, detail, action, onAction, disabled, children }: { title: string; detail?: string; action: string; onAction: () => void; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center">
      <div role="alert" className="space-y-2">
        <h1 className="text-xl font-bold">{title}</h1>
        {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
      </div>
      <Button variant="outline" onClick={onAction} disabled={disabled}>{action}</Button>
      {children}
    </div>
  );
}

// 不直接換到登入頁，否則填到一半的表單會不見；cookie 跨分頁共用，在新分頁登入後原頁就能繼續
function SessionExpiredBar() {
  const [expired, setExpired] = useState(false);
  const needsReload = useRef(false);
  useEffect(() => {
    const check = async () => {
      const res = await fetch("/api/admin/me", { credentials: "include" }).catch(() => null);
      if (!res) return;
      setExpired(res.status === 401);
      if (res.status === 401) {
        needsReload.current = true;
      } else if (res.ok && needsReload.current) {
        // 查詢不會自己重抓，重新登入後要補抓過期期間失敗的資料
        needsReload.current = false;
        void queryClient.refetchQueries({ predicate: (query) => query.state.status === "error" });
      }
    };
    const onFocus = () => { if (needsReload.current) void check(); };
    window.addEventListener(REQUEST_FAILED_EVENT, check);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener(REQUEST_FAILED_EVENT, check);
      window.removeEventListener("focus", onFocus);
    };
  }, []);
  if (!expired) return null;
  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-[100] flex flex-wrap items-center justify-center gap-3 bg-amber-100 p-3 text-sm text-amber-950 shadow">
      <span>登入已過期。請在新分頁重新登入，再回到這一頁繼續操作。</span>
      <Button asChild size="sm"><a href="/" target="_blank" rel="noreferrer" onClick={() => setExpired(false)}>重新登入</a></Button>
    </div>
  );
}

function AdminGuard() {
  const [authKey, setAuthKey] = useState(0);
  const { data, error, isLoading, refetch } = useQuery<{ me?: AdminMe; forbidden?: string }>({
    queryKey: ["/api/admin/me", authKey],
    queryFn: async () => {
      const res = await fetch("/api/admin/me", { credentials: "include" });
      if (res.status === 401) return {};
      if (res.status === 403) {
        const body = await res.json().catch(() => null);
        return { forbidden: body?.message || "此帳號沒有後台權限" };
      }
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "無法確認登入狀態");
      return { me: await res.json() };
    },
    retry: false,
  });

  // 401 以外代表登入流程已完成，下次未登入要能再自動導向
  useEffect(() => {
    if (data?.me || data?.forbidden) clearCentralLoginMark();
  }, [data]);

  const handleLogout = async () => {
    // 這一頁載入後，身分可能已在別的分頁換過，所以兩邊都要登出
    await fetch("/api/admin/logout", { method: "POST", credentials: "include" });
    if (await isCentralSession()) return submitCentralLogout();
    queryClient.clear();
    setAuthKey((k) => k + 1);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) {
    return <GuardMessage title="暫時無法確認登入狀態" detail={error?.message} action="重試" onAction={() => void refetch()}><GoogleLoginButton className="" /></GuardMessage>;
  }

  if (data.forbidden) {
    // 這裡不能自動導去登入，同一個帳號會一直被 403 彈回來
    return <GuardMessage title="沒有此系統權限" detail={data.forbidden} action="換帳號登入" onAction={handleLogout} />;
  }

  if (!data.me?.id) {
    return <AdminLoginPage onLoginSuccess={() => { queryClient.clear(); setAuthKey((k) => k + 1); }} />;
  }

  return <>
    <SessionExpiredBar />
    <AdminLayout adminName={data.me.name} onLogout={handleLogout} permissions={data.me.permissions} />
  </>;
}

function AppRouter() {
  const [location] = useLocation();
  const isPortal = location.startsWith("/portal");
  const isLiff = location.startsWith("/liff");
  const isMobileHr = location.startsWith("/mobile-hr");

  if (isPortal) {
    return <PortalPage />;
  }

  if (isLiff) {
    return <LiffClockInPage />;
  }

  if (isMobileHr) {
    return <MobileHrPage />;
  }

  return <AdminGuard />;
}

function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <AppRouter />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
