import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isToday, parseISO, getDay, addDays } from "date-fns";
import { zhTW } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { queryClient, apiRequest, withErrorCode } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SummerShiftCard } from "@/components/SummerShiftCard";
import {
  CalendarDays, Phone, MapPin, Clock, Users, ShieldCheck,
  ChevronLeft, ChevronRight, Calendar, List, LayoutGrid,
  Video, FileText, Image as ImageIcon, CheckCircle2, Lock, UserCheck,
  AlertTriangle, ClipboardCheck, BookOpen, Navigation, Loader2, XCircle,
  Wifi, Signal, Copy, MessageSquareWarning, Camera, X, ImagePlus, Send,
  Menu, Home, LogOut, FileEdit, Briefcase, BarChart2,
  HelpCircle, Info, ChevronDown, ChevronUp, Fingerprint, FileWarning, ExternalLink,
  type LucideIcon,
  Sun,
} from "lucide-react";
import { LEAVE_TYPES, OFF_DUTY_ROLES } from "@shared/leave";
import { LocationPermissionHelp } from "@/components/portal/location-permission-help";
import { detectPlatform, isInLine } from "@/lib/location-help";
import { LineLoginRecovery } from "@/components/portal/line-login-recovery";
import { CompanySystemsOpenHelp, openCompanySystems } from "@/components/portal/company-systems";
import { OnboardingHomeCard, OnboardingView, onboardingKey } from "@/components/portal/onboarding";
import { LOGIN_TIMEOUT_MS, isLiffUa, urlWithoutAuthParams } from "@/lib/line-auth";

interface PortalEmployee {
  id: number;
  name: string;
  employeeCode: string;
  role: string;
  lineUserId?: string;
  employmentType?: string;
  regionId?: number;
}

interface OutingRecord {
  id: number;
  outType: "out" | "return";
  destination: string | null;
  note: string | null;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  imageUrl: string | null;
  status: string;
  createdAt: string;
}

interface PortalShift {
  id: number;
  venueId: number;
  date: string;
  startTime: string;
  endTime: string;
  isDispatch: boolean;
  venue: { id: number; name: string; shortName: string } | null;
  assignedRole: string | null;
  role?: string | null;
  isLeave?: boolean;
  leaveType?: string | null;
  certificateImageUrl?: string | null;
  notes?: string | null;
  _isDispatchRecord?: boolean;
}

interface AnnouncementItem {
  id: number;
  title: string;
  content: string;
  targetRegion: string | null;
  publishedAt: string;
  expiresAt: string | null;
}


interface AttendanceSummary {
  total: number;
  late: number;
  earlyLeave: number;
  anomaly: number;
  leave: number;
  todayLatestClock: { clockType: string; clockTime: string } | null;
  todayClockIn: { clockTime: string } | null;
  todayClockOut: { clockTime: string } | null;
  records: {
    date: string;
    clockIn: string | null;
    clockOut: string | null;
    isLate: boolean | null;
    isEarlyLeave: boolean | null;
    hasAnomaly: boolean | null;
    leaveType: string | null;
    shiftInfo: string | null;
    shiftType: string | null;
    clockInAmended?: boolean;
    clockOutAmended?: boolean;
  }[];
}

interface GuidelineItem {
  id: number;
  category: string;
  title: string;
  content: string;
  contentType: string;
  videoUrl: string | null;
  imageUrl: string | null;
  imageUrls: string[] | null;
  venueName: string | null;
  acknowledged: boolean;
}

interface NearbyVenue {
  id: number;
  name: string;
  shortName: string;
  distance: number;
  radius: number;
  inRange: boolean;
}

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
  nearbyVenues: NearbyVenue[];
  userLat: number | null;
  userLng: number | null;
  recordId?: number;
  earlyArrival?: boolean;
  earlyMinutes?: number;
  lateDeparture?: boolean;
  lateMinutes?: number;
}

const ROLE_LABELS: Record<string, string> = {
  "救生": "救生",
  "守望": "守望",
  "櫃台": "櫃台",
};

const ROLE_SHORT: Record<string, string> = {
  "救生": "救", "教練": "教", "指導員": "指", "PT": "PT",
  "行政": "行", "櫃台": "櫃", "櫃檯": "櫃", "資訊班": "資",
  "守望": "望", "清潔": "潔", "管理": "管",
  "休假": "休", "特休": "特", "病假": "病", "事假": "事",
  "喪假": "喪", "公假": "公", "生理假": "生", "國定假": "國",
};

const ROLE_DISPLAY: Record<string, { label: string; taskLabel: string; color: string; bgClass: string; borderClass: string; textClass: string; badgeBg: string }> = {
  "櫃檯": { label: "櫃檯", taskLabel: "櫃台服務", color: "#3B82F6", bgClass: "bg-blue-500/10", borderClass: "border-l-blue-500", textClass: "text-blue-500", badgeBg: "bg-blue-500/15 text-blue-400" },
  "救生": { label: "救生", taskLabel: "救生執勤", color: "#10B981", bgClass: "bg-emerald-500/10", borderClass: "border-l-emerald-500", textClass: "text-emerald-500", badgeBg: "bg-emerald-500/15 text-emerald-400" },
  "守望": { label: "守望", taskLabel: "守望執勤", color: "#F59E0B", bgClass: "bg-amber-500/10", borderClass: "border-l-amber-500", textClass: "text-amber-500", badgeBg: "bg-amber-500/15 text-amber-400" },
  "清潔": { label: "清潔", taskLabel: "清潔維護", color: "#8B5CF6", bgClass: "bg-violet-500/10", borderClass: "border-l-violet-500", textClass: "text-violet-500", badgeBg: "bg-violet-500/15 text-violet-400" },
  "管理": { label: "管理", taskLabel: "管理職務", color: "#64748B", bgClass: "bg-slate-500/10", borderClass: "border-l-slate-500", textClass: "text-slate-500", badgeBg: "bg-slate-500/15 text-slate-400" },
  "教練": { label: "教練", taskLabel: "教學執勤", color: "#F97316", bgClass: "bg-orange-500/10", borderClass: "border-l-orange-500", textClass: "text-orange-500", badgeBg: "bg-orange-500/15 text-orange-400" },
  "無職": { label: "無職", taskLabel: "", color: "#94A3B8", bgClass: "bg-slate-100", borderClass: "border-l-slate-300", textClass: "text-slate-400", badgeBg: "bg-slate-100 text-slate-400" },
  "行政": { label: "行政", taskLabel: "行政作業", color: "#64748B", bgClass: "bg-slate-500/10", borderClass: "border-l-slate-500", textClass: "text-slate-500", badgeBg: "bg-slate-500/15 text-slate-400" },
  "機電": { label: "機電", taskLabel: "機電維護", color: "#78716C", bgClass: "bg-stone-500/10", borderClass: "border-l-stone-500", textClass: "text-stone-500", badgeBg: "bg-stone-500/15 text-stone-400" },
  "資訊": { label: "資訊", taskLabel: "資訊系統", color: "#6366F1", bgClass: "bg-indigo-500/10", borderClass: "border-l-indigo-500", textClass: "text-indigo-500", badgeBg: "bg-indigo-500/15 text-indigo-400" },
};

// Leave types stored on a shift row mean the person is OFF — render them with a
// distinct gray treatment and their own label, never a working-role style.
const LEAVE_DISPLAY = {
  label: "休假", taskLabel: "休假", color: "#94A3B8",
  bgClass: "bg-slate-100", borderClass: "border-l-slate-300",
  textClass: "text-slate-500", badgeBg: "bg-slate-200 text-slate-600",
};

function getRoleDisplay(role: string | null | undefined) {
  if (!role) return ROLE_DISPLAY["救生"];
  if (OFF_DUTY_ROLES.has(role)) return { ...LEAVE_DISPLAY, label: role };
  return ROLE_DISPLAY[role] || ROLE_DISPLAY["救生"];
}

/** Authoritative leave detection: trust the server flag, fall back to the leave
 *  role / 00:00–00:00 sentinel for older cached payloads. */
function isLeaveShift(s: { isLeave?: boolean; assignedRole?: string | null; startTime: string; endTime: string }): boolean {
  return s.isLeave ?? (
    OFF_DUTY_ROLES.has(s.assignedRole || "") ||
    (s.startTime.slice(0, 5) === "00:00" && s.endTime.slice(0, 5) === "00:00")
  );
}

const DAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

function Watermark({ name, code }: { name: string; code: string }) {
  const text = `${name} ${code}`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='260' height='130'><text transform='rotate(-30 130 65)' x='10' y='75' font-family='system-ui,sans-serif' font-size='13' font-weight='500' fill='rgba(128,128,128,0.08)'>${text}</text></svg>`;
  return (
    <div
      className="fixed inset-0 pointer-events-none z-50 select-none"
      aria-hidden="true"
      style={{
        backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
        backgroundRepeat: "repeat",
      }}
    />
  );
}

function AnomalyReportButton({ employee, clockResult, errorMsg, accuracy, context }: {
  employee?: PortalEmployee | null;
  clockResult?: ClockInResult | null;
  errorMsg?: string;
  accuracy?: number | null;
  context: string;
}) {
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [userNote, setUserNote] = useState("");
  const [images, setImages] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const { toast } = useToast();

  const handleAddImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const remaining = 5 - images.length;
    const newFiles = files.slice(0, remaining);
    setImages(prev => [...prev, ...newFiles]);
    const newPreviews = newFiles.map(f => URL.createObjectURL(f));
    setPreviews(prev => [...prev, ...newPreviews]);
    e.target.value = "";
  };

  const handleRemoveImage = (index: number) => {
    URL.revokeObjectURL(previews[index]);
    setImages(prev => prev.filter((_, i) => i !== index));
    setPreviews(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const formData = new FormData();
      const payload: any = { context };
      if (employee) {
        payload.employee = {
          id: employee.id,
          name: employee.name,
          employeeCode: employee.employeeCode,
          role: employee.role,
          lineUserId: employee.lineUserId || localStorage.getItem("portal_line_user_id") || undefined,
        };
      }
      if (clockResult) payload.clockResult = clockResult;
      if (errorMsg) payload.errorMsg = errorMsg;
      if (userNote.trim()) payload.userNote = userNote.trim();

      formData.append("data", JSON.stringify(payload));
      images.forEach(img => formData.append("images", img));

      const res = await fetch("/api/anomaly-report", { method: "POST", body: formData });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      setSubmitted(true);
      toast({ title: "異常報告已送出", description: "管理員將會收到通知並處理" });
    } catch (err) {
      toast({ title: withErrorCode("送出失敗", err), description: "請稍後再試或手動截圖回報", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="mt-3">
        <div className="w-full h-10 rounded-lg border border-green-300 bg-green-50 text-green-700 text-sm font-medium flex items-center justify-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          異常報告已送出
        </div>
      </div>
    );
  }

  if (!expanded) {
    return (
      <div className="mt-3">
        <button
          className="w-full h-10 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 text-sm font-medium active:scale-[0.98] transition-all flex items-center justify-center gap-2"
          onClick={() => setExpanded(true)}
          data-testid="button-anomaly-report"
        >
          <MessageSquareWarning className="h-4 w-4" />
          回報異常問題
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3 border border-red-200 rounded-xl bg-red-50/50 p-3 space-y-3" data-testid="card-anomaly-form">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-red-600 text-sm font-medium">
          <MessageSquareWarning className="h-4 w-4" />
          回報異常問題
        </div>
        <button onClick={() => setExpanded(false)} className="text-slate-400 hover:text-slate-600 p-1">
          <X className="h-4 w-4" />
        </button>
      </div>

      <textarea
        className="w-full rounded-lg border border-red-200 bg-white p-2.5 text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-300 resize-none"
        rows={3}
        placeholder="請詳細描述異常狀況，例如：打卡時 GPS 定位不準、畫面顯示錯誤、無法正常打卡等..."
        value={userNote}
        onChange={e => setUserNote(e.target.value)}
        data-testid="input-anomaly-note"
      />

      <div>
        <div className="flex items-center gap-2 mb-2">
          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white text-xs text-red-600 hover:bg-red-50 cursor-pointer active:scale-[0.98] transition-all">
            <Camera className="h-3.5 w-3.5" />
            拍照
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleAddImages} data-testid="input-anomaly-camera" />
          </label>
          <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white text-xs text-red-600 hover:bg-red-50 cursor-pointer active:scale-[0.98] transition-all">
            <ImagePlus className="h-3.5 w-3.5" />
            選擇圖片
            <input type="file" accept="image/*" multiple className="hidden" onChange={handleAddImages} data-testid="input-anomaly-images" />
          </label>
          <span className="text-[10px] text-slate-400">{images.length}/5</span>
        </div>

        {previews.length > 0 && (
          <div className="flex gap-2 flex-wrap">
            {previews.map((src, i) => (
              <div key={i} className="relative w-16 h-16 rounded-lg overflow-hidden border border-red-200">
                <img src={src} className="w-full h-full object-cover" />
                <button
                  className="absolute top-0 right-0 bg-red-500 text-white rounded-bl-lg p-0.5"
                  onClick={() => handleRemoveImage(i)}
                  data-testid={`button-remove-image-${i}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <button
        className="w-full h-10 rounded-lg bg-red-500 hover:bg-red-600 text-white text-sm font-medium active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
        onClick={handleSubmit}
        disabled={submitting}
        data-testid="button-submit-anomaly"
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            傳送中...
          </>
        ) : (
          <>
            <Send className="h-4 w-4" />
            送出異常報告
          </>
        )}
      </button>
    </div>
  );
}

function JunsHeader({
  employee, showBack, onBack, pageTitle, onMenuOpen,
}: {
  employee?: PortalEmployee;
  showBack?: boolean;
  onBack?: () => void;
  pageTitle?: string;
  onMenuOpen?: () => void;
}) {
  return (
    <div className="sticky top-0 z-40 bg-juns-navy text-white">
      <div className="px-4 py-3 flex items-center gap-3">
        {onMenuOpen ? (
          <button
            onClick={onMenuOpen}
            className="p-1.5 -ml-1 rounded-md hover:bg-white/10 active:bg-white/20 transition-colors shrink-0"
            data-testid="button-open-menu"
          >
            <Menu className="h-5 w-5" />
          </button>
        ) : showBack && onBack ? (
          <button
            onClick={onBack}
            className="p-1.5 -ml-1 rounded-md hover:bg-white/10 active:bg-white/20 transition-colors shrink-0"
            data-testid="button-back"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        ) : null}
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-semibold truncate" data-testid="text-portal-main-title">
            {pageTitle || (employee ? employee.name : "駿斯運動事業")}
          </h1>
        </div>
        {employee && (
          <div className="flex items-center gap-1 text-[11px] bg-juns-green/20 text-juns-green px-2 py-1 rounded-full shrink-0">
            <div className="w-1.5 h-1.5 rounded-full bg-juns-green animate-pulse" />
            已連線
          </div>
        )}
      </div>
    </div>
  );
}

type PortalView = "home" | "outing" | "attendance" | "schedule" | "coworkers" | "amendment" | "overtime" | "leave" | "guidelines" | "sop" | "availability" | "summer" | "summer-avail" | "onboarding";

const VIEW_TITLES: Record<PortalView, string> = {
  home: "打卡首頁",
  outing: "外出簽到",
  attendance: "本月出缺勤統計",
  schedule: "我的班表",
  coworkers: "工作夥伴",
  amendment: "補打卡申請",
  overtime: "加班申請",
  leave: "請假申請",
  guidelines: "員工守則",
  onboarding: "新人流程",
  sop: "系統使用說明",
  availability: "排班意願",
  summer: "暑假教練課表",
  "summer-avail": "暑假可排班時段填報",
};

function SideMenuDrawer({
  employee, activeView, amendmentRemaining, onNavigate, onOpenCompanySystems, onClose, onLogout,
}: {
  employee: PortalEmployee;
  activeView: PortalView;
  amendmentRemaining: number;
  onNavigate: (view: PortalView) => void;
  onOpenCompanySystems: () => void;
  onClose: () => void;
  onLogout: () => void;
}) {
  const categories: Array<{
    label: string;
    items: Array<{ view: PortalView; label: string; icon: LucideIcon; badge?: string }>;
  }> = [
    {
      label: "日常考勤",
      items: [
        { view: "home", label: "打卡首頁", icon: Home },
        { view: "outing", label: "外出簽到", icon: Navigation },
        { view: "attendance", label: "本月出缺勤統計", icon: BarChart2 },
      ],
    },
    {
      label: "排班協作",
      items: [
        { view: "schedule", label: "我的班表", icon: CalendarDays },
        { view: "summer", label: "暑假教練課表", icon: Sun },
        { view: "summer-avail", label: "暑假可排班時段填報", icon: ClipboardCheck },
        { view: "coworkers", label: "工作夥伴", icon: Users },
        { view: "availability", label: "排班意願", icon: CalendarDays },
      ],
    },
    {
      label: "表單申請",
      items: [
        { view: "amendment", label: "補打卡申請", icon: FileEdit, badge: `剩餘 ${amendmentRemaining} 次` },
        { view: "overtime", label: "加班申請", icon: Briefcase },
        { view: "leave", label: "請假申請", icon: CalendarDays },
      ],
    },
    {
      label: "系統資訊",
      items: [
        { view: "guidelines", label: "員工守則", icon: BookOpen },
        { view: "onboarding", label: "新人流程", icon: UserCheck },
        { view: "sop", label: "系統使用說明", icon: HelpCircle },
      ],
    },
  ];

  return (
    <>
      <div
        className="fixed inset-0 bg-black/40 z-40 backdrop-blur-[2px]"
        onClick={onClose}
        data-testid="overlay-side-menu"
      />
      <div
        className="fixed left-0 top-0 bottom-0 w-72 bg-white z-50 shadow-2xl flex flex-col"
        data-testid="drawer-side-menu"
        style={{ animation: "slideInLeft 0.22s ease-out" }}
      >
        <div className="bg-juns-navy px-4 py-4 flex items-center justify-between">
          <span className="text-white font-semibold text-base">系統選單</span>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-white/10 text-white transition-colors"
            data-testid="button-close-menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-juns-teal/20 flex items-center justify-center shrink-0">
              <span className="text-juns-teal font-bold text-base">{employee.name.charAt(0)}</span>
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-juns-navy text-sm truncate">{employee.name}</p>
              <p className="text-[11px] text-slate-400">{employee.employeeCode} · {ROLE_LABELS[employee.role] || employee.role}</p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          {categories.map((cat) => (
            <div key={cat.label} className="mb-1">
              <div className="px-4 pt-3 pb-1.5 border-b border-slate-100">
                <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-widest">{cat.label}</p>
              </div>
              {cat.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === item.view;
                return (
                  <button
                    key={item.view}
                    onClick={() => onNavigate(item.view)}
                    className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors ${
                      isActive
                        ? "bg-juns-teal/10 text-juns-teal border-r-2 border-juns-teal"
                        : "text-slate-600 hover:bg-slate-50"
                    }`}
                    data-testid={`menu-item-${item.view}`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-juns-teal" : "text-slate-400"}`} />
                    <span className="flex-1 text-left">{item.label}</span>
                    {item.badge && (
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                        amendmentRemaining === 0
                          ? "bg-red-100 text-red-600"
                          : "bg-juns-teal/15 text-juns-teal"
                      }`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
              {cat.label === "系統資訊" && (
                <button
                  onClick={onOpenCompanySystems}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors text-slate-600 hover:bg-slate-50"
                  data-testid="menu-item-company-systems"
                >
                  <ExternalLink className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="flex-1 text-left">公司系統</span>
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="border-t border-slate-100 px-4 py-3">
          <button
            onClick={onLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-red-500 hover:bg-red-50 rounded-lg transition-colors"
            data-testid="button-logout"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            登出系統
          </button>
        </div>
      </div>
      <style>{`
        @keyframes slideInLeft {
          from { transform: translateX(-100%); }
          to { transform: translateX(0); }
        }
      `}</style>
    </>
  );
}

/** apiRequest 的錯誤是「狀態碼: 回應內容」；只有 JSON 裡的 message 給使用者看。 */
function loginErrorReason(error: string): string {
  // 5xx 的 message 是系統內部錯誤，不給使用者看。
  if (!error.startsWith("5")) try {
    const { message } = JSON.parse(error.substring(error.indexOf("{")));
    if (typeof message === "string" && message) return message;
  } catch {}
  return "連線或系統暫時有問題，請稍後再試。";
}

function LineLoginScreen({ onLogin }: { onLogin: (emp: PortalEmployee) => void }) {
  const [checking, setChecking] = useState(false);
  const [notBoundInfo, setNotBoundInfo] = useState<{ lineUserId: string; displayName: string } | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  // LINE 登入失敗時才顯示「重新登入／改用手機瀏覽器」。
  const [showRecovery, setShowRecovery] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const authError = params.get("error");

    if (authError) {
      window.history.replaceState({}, "", "/portal");
      setShowRecovery(isInLine(navigator.userAgent ?? ""));
      setLoginError(authError.toLowerCase() === "access_denied"
        ? "剛才沒有同意授權，要同意授權才能登入打卡。請按「重新授權 LINE 登入」並按同意。"
        : "LINE 登入沒有完成，請重新授權。");
    } else if (code && !params.has("liffClientId")) {
      // 帶 liffClientId 的是 LIFF 自己的授權碼，要留給 liff.init() 交換。
      handleLineCallback(code);
    } else {
      tryLiffAutoLogin();
    }
  }, []);

  function failAutoLogin(reason: string) {
    setChecking(false);
    setShowRecovery(true);
    setLoginError(reason);
  }

  async function tryLiffAutoLogin() {
    const liffId = import.meta.env.VITE_LIFF_ID;
    if (!liffId) return;
    const inLine = isInLine(navigator.userAgent ?? "");
    // 一般瀏覽器本來就用下面的 LINE 登入按鈕，SDK 出問題不必打擾。
    const slowTimer = setTimeout(() => {
      if (inLine) failAutoLogin("LINE 自動登入等太久了，請重新登入。");
      else setChecking(false);
    }, LOGIN_TIMEOUT_MS);
    try {
      setChecking(true);
      const liffModule = await import("@line/liff");
      const liffInstance = liffModule.default;
      const fromLiffLogin = new URLSearchParams(window.location.search).has("liffClientId");
      await liffInstance.init({ liffId });
      if (!liffInstance.isInClient() && !(fromLiffLogin && liffInstance.isLoggedIn())) {
        setChecking(false);
        return;
      }
      if (!liffInstance.isLoggedIn()) {
        failAutoLogin("LINE 自動登入沒有完成，請重新登入。");
        return;
      }
      const profile = await liffInstance.getProfile();
      window.history.replaceState({}, "", urlWithoutAuthParams(window.location.href));
      setShowRecovery(false);
      setLoginError(null);
      await verifyLineId(profile.userId);
    } catch {
      if (inLine) failAutoLogin("沒有取得您的 LINE 身分，請重新登入，出現授權畫面時按同意。");
      else setChecking(false);
    } finally {
      clearTimeout(slowTimer);
    }
  }

  async function handleLineCallback(code: string) {
    setChecking(true);
    try {
      const redirectUri = `${window.location.origin}/portal/callback`;
      const res = await apiRequest("POST", "/api/portal/line-callback", { code, redirectUri });
      const data = await res.json();
      window.history.replaceState({}, "", "/portal");
      onLogin(data);
    } catch (err: any) {
      window.history.replaceState({}, "", "/portal");
      const msg = err.message || "";
      const jsonStart = msg.indexOf("{");
      if (jsonStart !== -1) {
        try {
          const errData = JSON.parse(msg.substring(jsonStart));
          if (errData.notBound || errData.message?.includes("尚未完成系統綁定") || errData.message?.includes("找不到")) {
            setNotBoundInfo({ lineUserId: errData.lineUserId || "", displayName: errData.displayName || "" });
            return;
          }
        } catch {}
      }
      if (msg.includes("尚未完成系統綁定") || msg.includes("找不到")) {
        setNotBoundInfo({ lineUserId: "", displayName: "" });
        return;
      }
      setShowRecovery(isInLine(navigator.userAgent ?? ""));
      setLoginError(`LINE 登入失敗：${loginErrorReason(msg)}`);
    } finally {
      setChecking(false);
    }
  }

  async function verifyLineId(lineId: string) {
    setChecking(true);
    try {
      const res = await apiRequest("POST", "/api/portal/verify", { lineId });
      const data = await res.json();
      onLogin(data);
    } catch (err: any) {
      if (err.message?.includes("尚未完成系統綁定") || err.message?.includes("找不到")) {
        setNotBoundInfo({ lineUserId: lineId, displayName: "" });
        return;
      }
      failAutoLogin(`驗證失敗：${loginErrorReason(err.message || "")}`);
    } finally {
      setChecking(false);
    }
  }

  function handleLineLogin() {
    const channelId = import.meta.env.VITE_LINE_CHANNEL_ID;
    if (!channelId) {
      setLoginError("LINE Login 尚未設定，請聯繫管理員。");
      return;
    }
    const redirectUri = encodeURIComponent(`${window.location.origin}/portal/callback`);
    const state = Math.random().toString(36).substring(7);
    const lineAuthUrl = `https://access.line.me/oauth2/v2.1/authorize?response_type=code&client_id=${channelId}&redirect_uri=${redirectUri}&state=${state}&scope=profile%20openid`;
    // 只有失敗後的重新授權才要求再顯示同意畫面；平常登入不多一步。
    window.location.href = loginError ? `${lineAuthUrl}&prompt=consent` : lineAuthUrl;
  }

  if (notBoundInfo) {
    return (
      <div className="min-h-screen bg-juns-surface flex flex-col">
        <JunsHeader />
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-sm">
            <div className="border border-orange-300 rounded-xl bg-white p-6 text-center shadow-flat" data-testid="not-bound-screen">
              <div className="mb-5">
                <div className="w-16 h-16 rounded-xl bg-orange-100 flex items-center justify-center mx-auto mb-4">
                  <AlertTriangle className="h-8 w-8 text-orange-500" />
                </div>
                <h1 className="text-lg font-semibold text-juns-navy mb-2">尚未綁定系統</h1>
              </div>
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-4 mb-5 text-left">
                <p className="text-sm text-orange-800 font-semibold mb-3">綁定步驟：</p>
                <ol className="text-sm text-orange-800 leading-relaxed space-y-2 list-decimal list-inside">
                  <li>回到 LINE 官方帳號對話</li>
                  <li>傳送您的<strong>「員工編號」</strong>（純數字）</li>
                  <li>系統會自動完成綁定</li>
                  <li>綁定成功後，回到此頁面重新登入</li>
                </ol>
                <p className="text-xs text-orange-600 mt-3">如不確定員工編號，請洽詢主管或 HR。</p>
              </div>
              {notBoundInfo.lineUserId && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 mb-5 text-left">
                  <p className="text-[11px] text-slate-400 mb-1">您的 LINE ID（供技術支援參考）</p>
                  <p className="text-xs text-slate-700 font-mono break-all select-all" data-testid="text-line-user-id">{notBoundInfo.lineUserId}</p>
                  {notBoundInfo.displayName && (
                    <p className="text-xs text-slate-500 mt-1">LINE 名稱：{notBoundInfo.displayName}</p>
                  )}
                </div>
              )}
              <AnomalyReportButton context="LINE 帳號未綁定系統" errorMsg={`LINE User ID: ${notBoundInfo.lineUserId || "未知"}${notBoundInfo.displayName ? `, 顯示名稱: ${notBoundInfo.displayName}` : ""}`} />

              <button
                className="w-full h-11 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-medium text-sm active:scale-[0.98] transition-all mt-2"
                onClick={() => setNotBoundInfo(null)}
                data-testid="button-back-to-login"
              >
                返回登入頁
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-juns-surface flex flex-col">
      <JunsHeader />
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="border border-juns-border rounded-xl bg-white p-6 text-center shadow-flat">
            <div className="mb-6">
              <div className="w-16 h-16 rounded-xl bg-[#06C755] flex items-center justify-center mx-auto mb-4">
                <ShieldCheck className="h-8 w-8 text-white" />
              </div>
              <h1 className="text-lg font-semibold text-juns-navy mb-1" data-testid="text-portal-title">員工入口</h1>
              <p className="text-sm text-slate-500">請使用 LINE 帳號登入</p>
            </div>

            {loginError && (
              <div className="mb-4 rounded-lg border border-orange-200 bg-orange-50 p-3 text-left">
                <p className="break-words text-sm text-orange-800" role="alert" data-testid="text-login-error">{loginError}</p>
                {showRecovery && (
                  <div className="mt-3">
                    {/* LIFF 外「重新登入」只會重新載入，下面的 LINE 登入按鈕才有用。 */}
                    <LineLoginRecovery showRestart={isLiffUa(navigator.userAgent ?? "")} />
                  </div>
                )}
              </div>
            )}

            {checking ? (
              <div className="space-y-3">
                <div className="h-11 rounded-lg bg-slate-100 animate-pulse" />
                <p className="text-sm text-slate-400">驗證中...</p>
              </div>
            ) : (
              <button
                className="w-full h-11 rounded-lg bg-[#06C755] hover:bg-[#05b04c] text-white font-medium text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                onClick={handleLineLogin}
                data-testid="button-line-login"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
                  <path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314" />
                </svg>
                {loginError ? "重新授權 LINE 登入" : "LINE 登入"}
              </button>
            )}

            <div className="mt-5 pt-4 border-t border-juns-border">
              <p className="text-[11px] text-slate-400">首次登入請確認您的 LINE 帳號已由管理員綁定</p>
              <AnomalyReportButton context="登入異常" errorMsg="無法登入系統" />
            </div>

            <DevModeLogin onLogin={onLogin} />
          </div>
        </div>
      </div>
    </div>
  );
}

function DevModeLogin({ onLogin }: { onLogin: (emp: PortalEmployee) => void }) {
  const [selectedId, setSelectedId] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const { data: employees } = useQuery<{ id: number; name: string; employeeCode: string; role: string }[]>({
    queryKey: ["/api/portal/dev-employees"],
  });

  async function handleDevLogin() {
    if (!selectedId) return;
    setLoading(true);
    try {
      const res = await apiRequest("POST", "/api/portal/dev-login", { employeeId: Number(selectedId) });
      const data = await res.json();
      onLogin(data);
    } catch (err: any) {
      toast({ title: "登入失敗", description: err.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }

  if (!employees || employees.length === 0) return null;

  return (
    <div className="mt-4 pt-4 border-t border-juns-border">
      <p className="text-[11px] text-slate-400 mb-3 flex items-center justify-center gap-1">
        <UserCheck className="h-3 w-3" />
        開發模式 - 快速預覽
      </p>
      <div className="flex gap-2">
        <Select value={selectedId} onValueChange={setSelectedId}>
          <SelectTrigger className="flex-1 h-9 text-sm border-juns-border" data-testid="select-dev-employee">
            <SelectValue placeholder="選擇員工" />
          </SelectTrigger>
          <SelectContent>
            {employees.map((emp) => (
              <SelectItem key={emp.id} value={String(emp.id)} data-testid={`option-dev-employee-${emp.id}`}>
                {emp.name}（{emp.employeeCode}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          onClick={handleDevLogin}
          disabled={!selectedId || loading}
          className="bg-juns-navy hover:bg-juns-navy/90 text-white h-9 text-sm active:scale-[0.98]"
          data-testid="button-dev-login"
        >
          進入
        </Button>
      </div>
    </div>
  );
}

function GuidelinesCheckScreen({
  employee,
  onComplete,
}: {
  employee: PortalEmployee;
  onComplete: () => void;
}) {
  const { toast } = useToast();
  const [confirmed, setConfirmed] = useState(false);
  const [loadTimeout, setLoadTimeout] = useState(false);

  const { data, isLoading, isError } = useQuery<{ items: GuidelineItem[]; allAcknowledged: boolean }>({
    queryKey: ["/api/portal/guidelines-check", employee.id],
    staleTime: 60 * 1000,
    queryFn: async () => {
      const lineId = employee.lineUserId || localStorage.getItem("portal_line_user_id") || "";
      const res = await fetch(`/api/portal/guidelines-check/${employee.id}`, {
        headers: { "x-line-user-id": lineId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json();
    },
  });

  // Auto-advance when all guidelines are already acknowledged
  useEffect(() => {
    if (data?.allAcknowledged) {
      onComplete();
    }
  }, [data?.allAcknowledged, onComplete]);

  // Fail-open: if the API errors, don't block the employee
  useEffect(() => {
    if (isError) {
      onComplete();
    }
  }, [isError, onComplete]);

  // Loading timeout: show a manual bypass button after 8 s; reset when loading clears
  useEffect(() => {
    if (!isLoading) {
      setLoadTimeout(false);
      return;
    }
    const t = setTimeout(() => setLoadTimeout(true), 8000);
    return () => clearTimeout(t);
  }, [isLoading]);

  const ackMutation = useMutation({
    mutationFn: async () => {
      if (!data) return;
      const guidelineIds = data.items.filter((i) => !i.acknowledged).map((i) => i.id);
      const lineId = employee.lineUserId || localStorage.getItem("portal_line_user_id") || "";
      const res = await fetch("/api/portal/acknowledge-all", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-line-user-id": lineId },
        body: JSON.stringify({ employeeId: employee.id, guidelineIds }),
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/guidelines-check", employee.id] });
      queryClient.invalidateQueries({ queryKey: onboardingKey(employee.id) });
      toast({ title: "已確認所有守則" });
      onComplete();
    },
    onError: (err: Error) => {
      toast({ title: "確認失敗", description: err.message, variant: "destructive" });
    },
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-juns-surface flex flex-col">
        <JunsHeader employee={employee} />
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md space-y-4">
            <div className="h-8 w-48 bg-slate-200 rounded animate-pulse" />
            <div className="h-40 w-full bg-slate-200 rounded animate-pulse" />
            <div className="h-40 w-full bg-slate-200 rounded animate-pulse" />
            {loadTimeout && (
              <button
                onClick={onComplete}
                className="w-full py-2.5 rounded-lg border border-slate-300 text-sm text-slate-500 hover:bg-slate-50 transition-colors"
                data-testid="button-skip-guidelines-timeout"
              >
                載入逾時，直接進入
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const items = data?.items || [];
  const fixedItems = items.filter((i) => i.category === "fixed");
  const monthlyItems = items.filter((i) => i.category === "monthly");
  const confidentialityItems = items.filter((i) => i.category === "confidentiality");
  const unacknowledged = items.filter((i) => !i.acknowledged);

  return (
    <div className="min-h-screen bg-juns-surface flex flex-col">
      <JunsHeader employee={employee} />
      <Watermark name={employee.name} code={employee.employeeCode} />

      <div className="bg-white border-b border-juns-border px-4 py-3">
        <h2 className="text-sm font-semibold text-juns-navy" data-testid="text-guidelines-title">守則確認</h2>
        <p className="text-[11px] text-slate-400">請詳閱以下內容後確認</p>
      </div>

      <div className="flex-1 p-4 pb-32 space-y-4 max-w-lg mx-auto w-full">
        {fixedItems.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5 px-1">
              <FileText className="h-3.5 w-3.5" /> 場館守則
            </h3>
            {fixedItems.map((item) => (
              <GuidelineItemCard key={item.id} item={item} employeeId={employee.id} />
            ))}
          </div>
        )}

        {monthlyItems.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5 px-1">
              <CalendarDays className="h-3.5 w-3.5" /> 本月公告
            </h3>
            {monthlyItems.map((item) => (
              <GuidelineItemCard key={item.id} item={item} employeeId={employee.id} />
            ))}
          </div>
        )}

        {confidentialityItems.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5 px-1">
              <Lock className="h-3.5 w-3.5" /> 保密同意書
            </h3>
            {confidentialityItems.map((item) => (
              <GuidelineItemCard key={item.id} item={item} employeeId={employee.id} />
            ))}
          </div>
        )}

        {items.length === 0 && (
          <div className="border border-juns-border rounded-xl bg-white p-8 text-center">
            <CheckCircle2 className="h-10 w-10 mx-auto mb-2 text-juns-green" />
            <p className="text-sm text-slate-500">目前沒有需要確認的守則</p>
          </div>
        )}
      </div>

      {unacknowledged.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-juns-border p-4">
          <div className="max-w-lg mx-auto space-y-3">
            <label className="flex items-start gap-2 cursor-pointer" data-testid="label-confirm-checkbox">
              <Checkbox
                checked={confirmed}
                onCheckedChange={(v) => setConfirmed(v === true)}
                className="mt-0.5"
                data-testid="checkbox-confirm-guidelines"
              />
              <span className="text-xs leading-relaxed text-slate-600">
                我已詳閱以上所有守則與公告，了解並承諾遵守保密義務及各項工作規範。
              </span>
            </label>
            <button
              className="w-full h-11 rounded-lg bg-juns-green hover:bg-juns-green/90 text-white font-medium text-sm disabled:opacity-50 active:scale-[0.98] transition-all"
              disabled={!confirmed || ackMutation.isPending}
              onClick={() => ackMutation.mutate()}
              data-testid="button-confirm-guidelines"
            >
              {ackMutation.isPending ? "確認中..." : `確認已閱讀 (${unacknowledged.length} 項)`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function GuidelineItemCard({ item, employeeId, onImagesLoaded, onImagesError, onVideoOpened }: {
  item: GuidelineItem;
  employeeId?: number;
  /** 以下三個只有新人流程頁會傳，用來判斷看完了沒。 */
  onImagesLoaded?: () => void;
  onImagesError?: () => void;
  onVideoOpened?: () => void;
}) {
  const [lightbox, setLightbox] = useState<{ urls: string[]; idx: number } | null>(null);
  const [scale, setScale] = useState(1);
  const swipeStartX = useRef<number | null>(null);
  const pinchDist = useRef<number | null>(null);
  const pinchScale = useRef<number>(1);

  // Reset zoom when switching images
  useEffect(() => { setScale(1); }, [lightbox?.idx]);

  // Keyboard navigation + scroll lock
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightbox(null);
      if (e.key === "ArrowRight") setLightbox(prev => prev && prev.idx < prev.urls.length - 1 ? { ...prev, idx: prev.idx + 1 } : prev);
      if (e.key === "ArrowLeft") setLightbox(prev => prev && prev.idx > 0 ? { ...prev, idx: prev.idx - 1 } : prev);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [!!lightbox]);

  const { data: fullItem, isLoading: imagesLoading, isError: imagesFailed } = useQuery<GuidelineItem>({
    queryKey: ["/api/portal/guidelines", item.id, employeeId],
    queryFn: async () => {
      const lineId = (typeof window !== "undefined" ? localStorage.getItem("portal_line_user_id") : null) || "";
      const url = `/api/portal/guidelines/${item.id}?employeeId=${employeeId}`;
      const res = await fetch(url, {
        headers: { "x-line-user-id": lineId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    enabled: item.contentType === "image" && !!employeeId,
  });

  const loadedImages = useRef(new Set<string>());
  const markImageLoaded = (url: string, all: string[]) => {
    loadedImages.current.add(url);
    if (all.every((u) => loadedImages.current.has(u))) onImagesLoaded?.();
  };
  // 明細查不到，或查到了但沒有任何圖片：沒有 <img> 可回報，在這裡回報。
  useEffect(() => {
    if (item.contentType !== "image") return;
    if (fullItem) {
      if (!fullItem.imageUrls?.length && !fullItem.imageUrl) onImagesLoaded?.();
    } else if (imagesFailed) onImagesError?.();
  }, [item.contentType, fullItem, imagesFailed]);

  const getPinchDist = (e: React.TouchEvent) => {
    if (e.touches.length < 2) return null;
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      swipeStartX.current = e.touches[0].clientX;
      pinchDist.current = null;
    } else if (e.touches.length === 2) {
      swipeStartX.current = null;
      pinchDist.current = getPinchDist(e);
      pinchScale.current = scale;
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchDist.current !== null) {
      const dist = getPinchDist(e);
      if (dist !== null) {
        const newScale = Math.min(4, Math.max(1, pinchScale.current * (dist / pinchDist.current)));
        setScale(newScale);
      }
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartX.current !== null && e.changedTouches.length > 0 && scale <= 1.05) {
      const delta = e.changedTouches[0].clientX - swipeStartX.current;
      if (Math.abs(delta) > 60) {
        if (delta < 0) {
          setLightbox(prev => prev && prev.idx < prev.urls.length - 1 ? { ...prev, idx: prev.idx + 1 } : prev);
        } else {
          setLightbox(prev => prev && prev.idx > 0 ? { ...prev, idx: prev.idx - 1 } : prev);
        }
        setScale(1);
      }
    }
    swipeStartX.current = null;
    pinchDist.current = null;
  };

  return (
    <>
      <div className="border border-juns-border rounded-xl bg-white p-3" data-testid={`card-portal-guideline-${item.id}`}>
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span className="text-sm font-medium text-juns-navy">{item.title}</span>
              {item.venueName && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-juns-border">
                  <MapPin className="h-2.5 w-2.5 inline mr-0.5" />
                  {item.venueName}
                </span>
              )}
              {item.contentType === "video" && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-juns-border">
                  <Video className="h-2.5 w-2.5 inline mr-0.5" />
                  影片
                </span>
              )}
              {item.contentType === "image" && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-juns-border">
                  <ImageIcon className="h-2.5 w-2.5 inline mr-0.5" />
                  圖片
                </span>
              )}
              {item.acknowledged && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-juns-green/10 text-juns-green">
                  <CheckCircle2 className="h-2.5 w-2.5 inline mr-0.5" />
                  已確認
                </span>
              )}
            </div>
            {item.content && (
              <p className="text-xs text-slate-500 whitespace-pre-wrap">{item.content}</p>
            )}
            {item.contentType === "video" && item.videoUrl && (
              <a
                href={item.videoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-juns-teal underline mt-1 inline-block"
                onClick={onVideoOpened}
                data-testid={`link-video-${item.id}`}
              >
                觀看影片
              </a>
            )}
            {item.contentType === "image" && (() => {
              if (imagesLoading) {
                return (
                  <div className="mt-2 space-y-2" data-testid={`skeleton-guideline-images-${item.id}`}>
                    <Skeleton className="w-full h-48 rounded-lg" />
                  </div>
                );
              }
              const source = fullItem || item;
              const urls = (source.imageUrls && source.imageUrls.length > 0)
                ? source.imageUrls
                : source.imageUrl ? [source.imageUrl] : [];
              return urls.length > 0 ? (
                <div className="mt-2 space-y-2">
                  {urls.map((url, idx) => (
                    <img
                      key={idx}
                      src={url}
                      alt={`${item.title} ${idx + 1}`}
                      className="w-full max-h-64 object-contain rounded-lg border border-juns-border cursor-zoom-in active:opacity-80"
                      onClick={() => setLightbox({ urls, idx })}
                      // 快取命中時圖片可能在掛上 onLoad 前就好了，掛載時再看一次。
                      ref={onImagesLoaded && ((img) => { if (img?.complete && img.naturalWidth > 0) markImageLoaded(url, urls); })}
                      onLoad={onImagesLoaded && (() => markImageLoaded(url, urls))}
                      onError={onImagesError}
                      data-testid={`img-portal-guideline-${item.id}-${idx}`}
                    />
                  ))}
                </div>
              ) : null;
            })()}
          </div>
        </div>
      </div>

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="放大檢視圖片"
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center"
          onClick={() => { if (scale <= 1.05) setLightbox(null); }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          data-testid="overlay-image-zoom"
        >
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setLightbox(null); }}
            aria-label="關閉"
            className="absolute top-4 right-4 h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 text-white flex items-center justify-center backdrop-blur-sm transition-colors z-10"
            data-testid="button-close-image-zoom"
          >
            <X className="h-5 w-5" />
          </button>

          {lightbox.idx > 0 && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setLightbox(prev => prev ? { ...prev, idx: prev.idx - 1 } : null); setScale(1); }}
              aria-label="上一張"
              className="absolute left-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur-sm transition-colors z-10"
              data-testid="button-lightbox-prev"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          <img
            src={lightbox.urls[lightbox.idx]}
            alt="放大檢視"
            onClick={(e) => e.stopPropagation()}
            style={{
              transform: `scale(${scale})`,
              transition: scale === 1 ? "transform 0.2s" : "none",
              maxWidth: "calc(100vw - 4rem)",
              maxHeight: "calc(100vh - 4rem)",
            }}
            className="object-contain rounded-lg shadow-2xl select-none"
            data-testid="img-zoomed"
          />

          {lightbox.idx < lightbox.urls.length - 1 && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setLightbox(prev => prev ? { ...prev, idx: prev.idx + 1 } : null); setScale(1); }}
              aria-label="下一張"
              className="absolute right-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur-sm transition-colors z-10"
              data-testid="button-lightbox-next"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}

          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 pointer-events-none">
            {lightbox.urls.length > 1 && (
              <span className="text-white/80 text-sm font-medium" data-testid="text-lightbox-index">
                {lightbox.idx + 1} / {lightbox.urls.length}
              </span>
            )}
            <span className="text-white/50 text-xs">
              {lightbox.urls.length > 1 ? "左右滑動切換・" : ""}雙指縮放・點擊空白處關閉
            </span>
          </div>
        </div>
      )}
    </>
  );
}


function LocationMap({ lat, lng }: { lat: number | null; lng: number | null }) {
  if (!lat || !lng) {
    return (
      <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-location-map">
        <div className="h-48 bg-slate-100 flex items-center justify-center">
          <div className="text-center text-slate-400">
            <MapPin className="h-8 w-8 mx-auto mb-2 opacity-50" />
            <p className="text-xs">點擊打卡後顯示地圖</p>
          </div>
        </div>
      </div>
    );
  }

  const mapSrc = `https://maps.google.com/maps?q=${lat},${lng}&z=16&output=embed`;

  return (
    <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-location-map">
      <div className="relative">
        <iframe
          src={mapSrc}
          className="w-full h-48 border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          title="目前位置"
          data-testid="iframe-google-map"
        />
        <a
          href={`https://www.google.com/maps?q=${lat},${lng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute top-2 left-2 text-[11px] px-2 py-1 rounded-md bg-white/90 border border-juns-border text-juns-teal hover:bg-white transition-colors shadow-flat"
          data-testid="link-detail-map"
        >
          顯示詳細地圖
        </a>
      </div>
    </div>
  );
}


const EARLY_ARRIVAL_REASONS = [
  "提早到，先休息等上班",
  "提早到，先吃早餐等上班",
];
const LATE_DEPARTURE_REASONS = [
  "在跟同事聊天，晚下班打卡",
  "在整理個人物品，晚下班打卡",
  "加班",
];

const CLOCK_LOCK_MS = 60 * 60 * 1000;

export function RadarClockIn({ employee, onPositionUpdate, onResult, todayLatestClock, todayClockIn, todayClockOut, hideCard }: {
  employee: PortalEmployee;
  onPositionUpdate?: (lat: number, lng: number) => void;
  onResult?: (r: ClockInResult) => void;
  todayLatestClock?: { clockType: string; clockTime: string } | null;
  todayClockIn?: { clockTime: string } | null;
  todayClockOut?: { clockTime: string } | null;
  hideCard?: boolean;
}) {
  const [stage, setStage] = useState<"idle" | "scanning" | "submitting" | "done" | "error">("idle");
  const [result, setResult] = useState<ClockInResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [geoFailure, setGeoFailure] = useState<GeoFailureKind | null>(null);
  const [attemptedClockType, setAttemptedClockType] = useState<"in" | "out">("in");
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [scanAngle, setScanAngle] = useState(0);
  const [reasonSubmitted, setReasonSubmitted] = useState(false);
  const [reasonSubmitting, setReasonSubmitting] = useState(false);
  const [lockedClock, setLockedClock] = useState<{ clockType: "in" | "out"; timeStr: string; timestamp: number } | null>(null);
  const [countdown, setCountdown] = useState(0);
  const { toast } = useToast();

  const storageKey = `last_clock_${employee.id}`;

  useEffect(() => {
    let lockInfo: { clockType: "in" | "out"; timeStr: string; timestamp: number } | null = null;
    const stored = localStorage.getItem(storageKey);
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        if (Date.now() - parsed.timestamp < CLOCK_LOCK_MS) {
          lockInfo = parsed;
        } else {
          localStorage.removeItem(storageKey);
        }
      } catch {
        localStorage.removeItem(storageKey);
      }
    }
    if (!lockInfo && todayLatestClock) {
      const ts = new Date(todayLatestClock.clockTime).getTime();
      if (Date.now() - ts < CLOCK_LOCK_MS) {
        const timeStr = new Date(todayLatestClock.clockTime).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false });
        lockInfo = { clockType: todayLatestClock.clockType as "in" | "out", timeStr, timestamp: ts };
        localStorage.setItem(storageKey, JSON.stringify(lockInfo));
      }
    }
    if (lockInfo) {
      setLockedClock(lockInfo);
      setCountdown(Math.max(1, Math.ceil((CLOCK_LOCK_MS - (Date.now() - lockInfo.timestamp)) / 60000)));
    }
  }, [employee.id, todayLatestClock, storageKey]);

  useEffect(() => {
    if (!lockedClock) return;
    const interval = setInterval(() => {
      const remaining = Math.ceil((CLOCK_LOCK_MS - (Date.now() - lockedClock.timestamp)) / 60000);
      if (remaining <= 0) {
        setLockedClock(null);
        setCountdown(0);
        localStorage.removeItem(storageKey);
      } else {
        setCountdown(remaining);
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [lockedClock, storageKey]);

  const needsReasonSelection = result && (result.earlyArrival || result.lateDeparture) && !reasonSubmitted;

  const handleReasonSelect = async (reason: string) => {
    if (!result?.recordId) return;
    setReasonSubmitting(true);
    try {
      const body = result.earlyArrival
        ? { earlyArrivalReason: reason }
        : { lateDepartureReason: reason };
      const res = await apiRequest("PATCH", `/api/portal/clock-records/${result.recordId}/reason`, body);
      const data = await res.json();
      setReasonSubmitted(true);
      if (data.overtimeRequest) {
        toast({ title: "已記錄原因，並自動產生加班申請（待主管審核）" });
      } else {
        toast({ title: "已記錄原因" });
      }
    } catch (err: any) {
      toast({ title: err.message || "記錄原因失敗", variant: "destructive" });
    } finally {
      setReasonSubmitting(false);
    }
  };

  // 不在元件掛載時背景請求定位權限：
  // 使用者常在還沒看懂畫面時誤按「拒絕」，而瀏覽器/LINE WebView 會永久記住該拒絕，
  // 之後再也不會跳出請求、打卡只會直接失敗（error code 1），且網頁端無法強制重新詢問。
  // 因此改為只在使用者主動點打卡按鈕時（handleClockIn）才請求權限，確保情境明確、降低誤按。
  useEffect(() => {
    if (stage === "scanning" || stage === "submitting") {
      const interval = setInterval(() => {
        setScanAngle((prev) => (prev + 6) % 360);
      }, 30);
      return () => clearInterval(interval);
    }
  }, [stage]);

  const handleClockIn = useCallback(async (clockType: "in" | "out" = "in") => {
    setAttemptedClockType(clockType);
    setGeoFailure(null);
    setErrorCode(null);
    setStage("scanning");
    setResult(null);
    setScanAngle(0);
    setReasonSubmitted(false);

    try {
      const position = await getClockPosition("portal");

      const { latitude, longitude, accuracy: acc } = position.coords;
      setAccuracy(Math.round(acc));
      onPositionUpdate?.(latitude, longitude);
      setStage("submitting");

      const resp = await fetch("/api/liff/clock-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: employee.id, latitude, longitude, accuracy: Math.round(acc), clockType }),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.message || "打卡請求失敗");
      }

      const data: ClockInResult = await resp.json();
      if (data.status === "fail" && data.radius && acc > data.radius) {
        reportGeoFailure("POOR_ACCURACY", "portal");
        setGeoFailure("POOR_ACCURACY");
        setErrorMsg(`${data.failReason || "打卡失敗"}。定位精度不足，請重新取得位置或申請補打卡。`);
        setStage("error");
        return;
      }
      setResult(data);
      onResult?.(data);
      setStage("done");
      if (data.status === "success" || data.status === "warning") {
        const ts = Date.now();
        const timeStr = data.time;
        const lock = { clockType, timeStr, timestamp: ts };
        localStorage.setItem(storageKey, JSON.stringify(lock));
        setLockedClock(lock);
        setCountdown(60);
      }
    } catch (err: any) {
      setGeoFailure(err.geoKind ?? null);
      setErrorCode(err.code ?? null);
      if (err.code === 1) {
        setErrorMsg("位置存取權限被拒絕");
      } else if (err.code === 2) {
        setErrorMsg("無法取得位置，請確認 GPS 已開啟");
      } else if (err.code === 3) {
        setErrorMsg("定位逾時，請到空曠處再試");
      } else {
        setErrorMsg(err.message || "打卡過程發生錯誤");
      }
      setStage("error");
    }
  }, [employee.id, storageKey]);

  const clockContent = (
    <div className={hideCard ? "" : "p-4"}>
        {stage === "idle" && (() => {
          const serverInTime = todayClockIn?.clockTime
            ? new Date(todayClockIn.clockTime).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false })
            : null;
          const serverOutTime = todayClockOut?.clockTime
            ? new Date(todayClockOut.clockTime).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false })
            : null;
          const clockInLocked = !!(todayClockIn || lockedClock?.clockType === "in");
          const clockOutLocked = !!(todayClockOut || lockedClock?.clockType === "out");
          const clockInTime = serverInTime || (lockedClock?.clockType === "in" ? lockedClock.timeStr : null);
          const clockOutTime = serverOutTime || (lockedClock?.clockType === "out" ? lockedClock.timeStr : null);
          const btnH = hideCard ? "h-20" : "h-14";
          const btnHDone = hideCard ? "h-20" : "h-14";

          return (
            <div className="grid grid-cols-2 gap-3">
              {clockInLocked ? (
                <button className={`${btnHDone} rounded-xl bg-emerald-100 border-2 border-emerald-400 text-emerald-700 font-semibold flex flex-col items-center justify-center gap-0.5 hover:bg-emerald-200 active:scale-[0.98] transition-all`} onClick={() => handleClockIn("in")} data-testid="button-clock-in">
                  <div className="flex items-center gap-1">
                    <CheckCircle2 className="h-4 w-4" />
                    <span className={hideCard ? "text-base" : "text-sm"}>上班已打卡</span>
                  </div>
                  {clockInTime && <span className={`font-bold ${hideCard ? "text-lg" : "text-xs"}`}>{clockInTime}</span>}
                </button>
              ) : (
                <button
                  className={`${btnH} rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all`}
                  onClick={() => handleClockIn("in")}
                  data-testid="button-clock-in"
                >
                  <span className={hideCard ? "text-lg" : "text-base"}>↑ 上班</span>
                </button>
              )}
              {clockOutLocked ? (
                <button className={`${btnHDone} rounded-xl bg-blue-100 border-2 border-blue-400 text-blue-700 font-semibold flex flex-col items-center justify-center gap-0.5 hover:bg-blue-200 active:scale-[0.98] transition-all`} onClick={() => handleClockIn("out")} data-testid="button-clock-out">
                  <div className="flex items-center gap-1">
                    <CheckCircle2 className="h-4 w-4" />
                    <span className={hideCard ? "text-base" : "text-sm"}>下班已打卡</span>
                  </div>
                  {clockOutTime && <span className={`font-bold ${hideCard ? "text-lg" : "text-xs"}`}>{clockOutTime}</span>}
                </button>
              ) : (
                <button
                  className={`${btnH} rounded-xl bg-blue-500 hover:bg-blue-600 text-white font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all`}
                  onClick={() => handleClockIn("out")}
                  data-testid="button-clock-out"
                >
                  <span className={hideCard ? "text-lg" : "text-base"}>↓ 下班</span>
                </button>
              )}
            </div>
          );
        })()}

        {(stage === "scanning" || stage === "submitting") && (
          <div className="text-center">
            <div className="relative w-40 h-40 mx-auto mb-4">
              <div className="absolute inset-0 rounded-full border-2 border-juns-teal/30" />
              <div className="absolute inset-4 rounded-full border border-juns-teal/20" />
              <div className="absolute inset-8 rounded-full border border-juns-teal/10" />
              <div
                className="absolute inset-0 rounded-full"
                style={{
                  background: `conic-gradient(from ${scanAngle}deg, transparent 0deg, rgba(27, 177, 165, 0.25) 30deg, transparent 60deg)`,
                }}
              />
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-3 h-3 rounded-full bg-juns-teal animate-pulse shadow-glow" />
              </div>
              <div className="absolute -inset-2 rounded-full border border-juns-teal/10 animate-ping" style={{ animationDuration: "2s" }} />
            </div>
            <p className="text-sm text-slate-500">
              {stage === "scanning" ? "正在掃描附近場館..." : "處理打卡中..."}
            </p>
          </div>
        )}

        {stage === "done" && result && (
          <div>
            <div className={`flex items-center gap-2 p-3 rounded-lg mb-3 ${
              result.status === "success" ? "bg-juns-green/10" :
              result.status === "warning" ? "bg-amber-500/10" :
              "bg-red-500/10"
            }`}>
              {result.status === "success" ? (
                <CheckCircle2 className="h-5 w-5 text-juns-green shrink-0" />
              ) : result.status === "warning" ? (
                <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" />
              ) : (
                <XCircle className="h-5 w-5 text-red-500 shrink-0" />
              )}
              <span className={`font-medium text-sm ${
                result.status === "success" ? "text-juns-green" :
                result.status === "warning" ? "text-amber-600" :
                "text-red-500"
              }`}>
                {result.status === "success"
                  ? (result.clockType === "in" ? "上班打卡成功" : "下班打卡成功")
                  : result.status === "warning"
                    ? "已記錄（無排班）"
                    : result.failReason || "打卡失敗"
                }
              </span>
            </div>

            <div className="space-y-1.5 text-xs text-slate-500 mb-3">
              {result.venueName && (
                <div className="flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-juns-teal shrink-0" />
                  <span>場館：<span className="font-medium text-juns-navy">{result.venueName}</span></span>
                </div>
              )}
              {result.distance !== null && (
                <div className="flex items-center gap-1.5">
                  <Navigation className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span>距離：{result.distance}m{result.radius ? ` / 需在 ${result.radius}m 內` : ""}</span>
                </div>
              )}
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <span>時間：{result.time}</span>
              </div>
              {result.shiftInfo && (
                <div className="flex items-center gap-1.5">
                  <CalendarDays className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span>班別：{result.shiftInfo}</span>
                </div>
              )}
              {accuracy !== null && (
                <div className="flex items-center gap-1.5">
                  <Wifi className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span>GPS 精度：±{accuracy}m</span>
                </div>
              )}
            </div>

            {result.userLat !== null && result.userLng !== null && (
              <div className="mb-3 p-2.5 rounded-lg bg-slate-50 border border-dashed border-slate-200">
                <div className="text-[10px] font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">Debug 定位資訊</div>
                <div className="space-y-1 text-[11px] font-mono text-slate-500">
                  <div>User: {result.userLat.toFixed(6)}, {result.userLng.toFixed(6)}</div>
                  {result.nearbyVenues?.[0] && (
                    <div>Target ({result.nearbyVenues[0].shortName}): <a href={`https://www.google.com/maps?q=${result.userLat},${result.userLng}`} target="_blank" rel="noopener noreferrer" className="text-juns-teal underline">查看地圖</a></div>
                  )}
                  {result.distance !== null && <div>Raw Distance: {result.distance}m</div>}
                </div>
              </div>
            )}

            {result.nearbyVenues && result.nearbyVenues.length > 0 && (
              <div className="border border-juns-border rounded-lg overflow-hidden mb-3">
                <div className="px-3 py-1.5 bg-slate-50 border-b border-juns-border">
                  <span className="text-[11px] font-medium text-slate-500">附近場館</span>
                </div>
                <div className="divide-y divide-juns-border">
                  {result.nearbyVenues.map((v) => (
                    <div key={v.id} className="px-3 py-2 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full shrink-0 ${v.inRange ? "bg-juns-green" : "bg-slate-300"}`} />
                        <span className="text-xs text-juns-navy">{v.shortName}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-mono ${v.inRange ? "text-juns-green" : "text-slate-400"}`}>
                          {v.distance}m
                        </span>
                        {v.inRange && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-juns-green/10 text-juns-green">
                            範圍內
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {needsReasonSelection && (
              <div className={`p-3 rounded-lg mb-3 border ${result.earlyArrival ? "bg-blue-50 border-blue-200" : "bg-orange-50 border-orange-200"}`} data-testid="card-reason-selection">
                <p className={`text-sm font-medium mb-3 ${result.earlyArrival ? "text-blue-700" : "text-orange-700"}`}>
                  {result.earlyArrival
                    ? `您提早 ${result.earlyMinutes} 分鐘到，請選擇原因：`
                    : `您晚於班表時間 ${result.lateMinutes} 分鐘下班，請選擇原因：`
                  }
                </p>
                <div className="space-y-2">
                  {(result.earlyArrival ? EARLY_ARRIVAL_REASONS : LATE_DEPARTURE_REASONS).map((r, i) => (
                    <button
                      key={i}
                      disabled={reasonSubmitting}
                      onClick={() => handleReasonSelect(r)}
                      className={`w-full py-2.5 px-3 rounded-lg text-sm font-medium text-left transition-colors disabled:opacity-50 ${
                        result.earlyArrival
                          ? "bg-blue-100 hover:bg-blue-200 text-blue-800 border border-blue-300"
                          : "bg-orange-100 hover:bg-orange-200 text-orange-800 border border-orange-300"
                      }`}
                      data-testid={`button-reason-${i}`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {reasonSubmitted && (
              <div className="p-3 rounded-lg mb-3 bg-green-50 border border-green-200" data-testid="card-reason-confirmed">
                <p className="text-sm text-green-700 font-medium">
                  {result.earlyArrival ? "已記錄，請於班表時間開始後正式上班" : "原因已記錄"}
                </p>
              </div>
            )}

            <AnomalyReportButton employee={employee} clockResult={result} accuracy={accuracy} context="打卡異常" />

            {!needsReasonSelection && (
              <button
                className="w-full h-10 rounded-lg border border-juns-border bg-white text-sm text-slate-600 hover:bg-slate-50 active:scale-[0.98] transition-all mt-2"
                onClick={() => { setStage("idle"); setResult(null); setReasonSubmitted(false); }}
                data-testid="button-clock-again"
              >
                返回打卡畫面
              </button>
            )}
          </div>
        )}

        {stage === "error" && (
          <div>
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 mb-3">
              <XCircle className="h-5 w-5 text-red-500 shrink-0" />
              <span className="font-medium text-sm text-red-500">{errorMsg}</span>
            </div>
            {geoFailure && <GeoFailureActions kind={geoFailure} employee={employee} clockType={attemptedClockType} onRetry={() => handleClockIn(attemptedClockType)} />}
            {!geoFailure && errorCode === 1 && <LocationPermissionHelp />}
            <AnomalyReportButton employee={employee} errorMsg={errorMsg} accuracy={accuracy} context="打卡錯誤" />
            {!geoFailure && <button
              className="w-full h-10 rounded-lg border border-juns-border bg-white text-sm text-slate-600 hover:bg-slate-50 active:scale-[0.98] transition-all mt-2"
              onClick={() => { setStage("idle"); setErrorMsg(""); setErrorCode(null); }}
              data-testid="button-retry-clock"
            >
              重試
            </button>}
          </div>
        )}
      </div>
  );

  if (hideCard) return clockContent;
  return (
    <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-gps-clock-in">
      <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
        <Signal className="h-4 w-4 text-juns-teal" />
        <span className="text-sm font-semibold text-juns-navy">GPS 定位打卡</span>
      </div>
      {clockContent}
    </div>
  );
}

interface ClockAmendmentRecord {
  id: number;
  employeeId: number;
  clockType: string;
  requestedTime: string;
  reason: string;
  isSystemIssue: boolean;
  evidenceImageUrl: string | null;
  status: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

interface EligibleDate {
  date: string;
  missingClockType: "in" | "out";
  shiftStartTime: string;
  shiftEndTime: string;
  venueName: string;
  shiftId: number;
  isDispatch?: boolean;
  anomalyType?: "missing" | "late" | "early" | "warning" | "early_arrival" | "late_departure";
  originalClockRecordId?: number | null;
  originalClockTime?: string | null;
  anomalyMinutes?: number | null;
  hasExistingAmendment: boolean;
  amendmentStatus: string | null;
  isResolved?: boolean;
}

const AMENDMENT_REASONS = ["漏打卡", "系統異常", "入職開通中", "其他"] as const;
type AmendmentReason = typeof AMENDMENT_REASONS[number];

function ClockAmendmentSection({ employee, initial }: { employee: PortalEmployee; initial?: { at: Date; clockType?: "in" | "out"; kind: GeoFailureKind } }) {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
  const thisYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [yr, mo] = thisYearMonth.split("-").map(Number);
  const firstDayOfMonth = new Date(yr, mo - 1, 1);
  const daysInMonth = new Date(yr, mo, 0).getDate();
  const startDow = firstDayOfMonth.getDay();

  const initialTaipei = initial ? new Date(initial.at.toLocaleString("en-US", { timeZone: "Asia/Taipei" })) : null;
  const [selectedDate, setSelectedDate] = useState<string | null>(() => initialTaipei ? format(initialTaipei, "yyyy-MM-dd") : null);
  const [clockType, setClockType] = useState<"in" | "out" | null>(initial ? initial.clockType ?? null : "in");
  const [requestedTime, setRequestedTime] = useState(() => initialTaipei ? format(initialTaipei, "HH:mm") : "09:00");
  const [reason, setReason] = useState<AmendmentReason>(initial ? "其他" : "漏打卡");
  const [notes, setNotes] = useState(initial ? `定位失敗：${initial.kind}` : "");
  const [submitted, setSubmitted] = useState(false);
  const [evidencePreview, setEvidencePreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();


  const { data: eligibleDates = [], isLoading: eligibleLoading } = useQuery<EligibleDate[]>({
    queryKey: ["/api/portal/amendment-eligible-dates", employee.id, thisYearMonth],
    queryFn: () => fetch(`/api/portal/amendment-eligible-dates?employeeId=${employee.id}&yearMonth=${thisYearMonth}`, { credentials: "include" }).then(r => r.json()),
    staleTime: 60 * 1000,
  });

  const { data: amendments = [], refetch: refetchAmendments } = useQuery<ClockAmendmentRecord[]>({
    queryKey: ["/api/portal/clock-amendments", employee.id],
  });

  const eligibleMap = new Map<string, EligibleDate[]>();
  for (const e of eligibleDates) {
    if (!eligibleMap.has(e.date)) eligibleMap.set(e.date, []);
    eligibleMap.get(e.date)!.push(e);
  }

  const monthlyUsed = amendments.filter(a => {
    const created = a.createdAt ? new Date(a.createdAt) : null;
    if (!created) return false;
    const ym = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}`;
    return ym === thisYearMonth && a.status !== "rejected" && !a.isSystemIssue;
  }).length;
  const monthlyRemaining = Math.max(0, 3 - monthlyUsed);
  const isSystemIssue = reason === "系統異常";

  const defaultTimeFor = (e: EligibleDate): string => {
    if (e.originalClockTime) {
      const tw = new Date(new Date(e.originalClockTime).toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
      return `${String(tw.getHours()).padStart(2, "0")}:${String(tw.getMinutes()).padStart(2, "0")}`;
    }
    return e.missingClockType === "in" ? e.shiftStartTime.substring(0, 5) : e.shiftEndTime.substring(0, 5);
  };

  const handleDateClick = (dateStr: string) => {
    const entries = eligibleMap.get(dateStr) || [];
    const clickable = entries.filter(e => e.amendmentStatus !== "approved" && e.amendmentStatus !== "pending");
    if (!clickable.length) return;
    const e = clickable.find(ent => ent.missingClockType === "in") || clickable[0];
    setSelectedDate(dateStr);
    setClockType(e.missingClockType);
    setRequestedTime(defaultTimeFor(e));
  };

  const handleClockTypeChange = (type: "in" | "out") => {
    setClockType(type);
    if (initial) return;
    if (selectedDate) {
      const e = (eligibleMap.get(selectedDate) || []).find(ent => ent.missingClockType === type);
      if (e) setRequestedTime(defaultTimeFor(e));
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        try {
          const MAX = 1024;
          let { width, height } = img;
          if (width > MAX || height > MAX) {
            if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
            else { width = Math.round(width * MAX / height); height = MAX; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("canvas context unavailable");
          ctx.drawImage(img, 0, 0, width, height);
          setEvidencePreview(canvas.toDataURL("image/jpeg", 0.7));
        } catch {
          toast({ title: "圖片處理失敗，請重新選擇", variant: "destructive" });
        }
      };
      img.onerror = () => toast({ title: "圖片讀取失敗，請重新選擇", variant: "destructive" });
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (!selectedDate) {
      toast({ title: "請選擇補打卡日期", variant: "destructive" });
      return;
    }
    if (!clockType) {
      toast({ title: "請選擇上班或下班", variant: "destructive" });
      return;
    }
    if (!evidencePreview) {
      toast({ title: "請上傳與主管的同意對話截圖", variant: "destructive" });
      return;
    }
    const selectedEntry = (eligibleMap.get(selectedDate) || []).find(e => e.missingClockType === clockType);
    if (selectedEntry?.amendmentStatus === "pending" || selectedEntry?.amendmentStatus === "approved") {
      toast({ title: "該日期同類型已有申請，無法重複送出", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      const fullTime = `${selectedDate}T${requestedTime}:00+08:00`;
      const fullReason = notes.trim() ? `${reason}：${notes.trim()}` : reason;
      await apiRequest("POST", "/api/portal/clock-amendment", {
        employeeId: employee.id,
        clockType,
        requestedTime: fullTime,
        reason: fullReason,
        isSystemIssue,
        evidenceImageUrl: evidencePreview,
        shiftId: selectedEntry?.isDispatch ? null : (selectedEntry?.shiftId ?? null),
        originalClockRecordId: selectedEntry?.originalClockRecordId ?? null,
      });
      toast({ title: "已送出，待主管審核" });
      setSubmitted(true);
      setSelectedDate(null);
      setReason("漏打卡");
      setNotes("");
      setEvidencePreview(null);
      refetchAmendments();
      queryClient.invalidateQueries({ queryKey: ["/api/portal/amendment-eligible-dates", employee.id, thisYearMonth] });
    } catch (err: any) {
      toast({ title: err.message || "送出失敗", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel = (s: string) => s === "pending" ? "待審核" : s === "approved" ? "已批准" : s === "rejected" ? "已駁回" : s;
  const statusColor = (s: string) => s === "pending" ? "bg-orange-500/10 text-orange-600 border-orange-500/20" : s === "approved" ? "bg-green-500/10 text-green-600 border-green-500/20" : "bg-red-500/10 text-red-600 border-red-500/20";

  const getDayCellStyle = (dateStr: string) => {
    const entries = eligibleMap.get(dateStr) || [];
    const isSelected = selectedDate === dateStr;
    if (!entries.length) return { cls: "text-slate-300 cursor-default", label: null, clickable: false };
    const allResolved = entries.every(e => e.isResolved || e.amendmentStatus === "approved");
    if (allResolved) return {
      cls: `bg-green-100 text-green-700 cursor-default${isSelected ? " ring-2 ring-green-400" : ""}`,
      label: "已補正", clickable: false,
    };
    const actionable = entries.filter(e => !e.isResolved && e.amendmentStatus !== "approved" && e.amendmentStatus !== "pending");
    if (actionable.length === 0) return {
      cls: `bg-slate-100 text-slate-400 cursor-default opacity-70${isSelected ? " ring-2 ring-offset-1 ring-slate-300" : ""}`,
      label: "待審核", clickable: false,
    };
    const hasMissing = actionable.some(e => e.anomalyType === "missing" || !e.anomalyType);
    const hasTimeAnom = actionable.some(e => e.anomalyType && e.anomalyType !== "missing");
    let cls: string;
    if (hasMissing && !hasTimeAnom) {
      cls = "bg-amber-100 text-amber-700 border border-amber-300 cursor-pointer hover:bg-amber-200";
    } else if (hasTimeAnom && !hasMissing) {
      cls = "bg-orange-100 text-orange-700 border border-orange-300 cursor-pointer hover:bg-orange-200";
    } else {
      cls = "bg-rose-100 text-rose-700 border border-rose-300 cursor-pointer hover:bg-rose-200";
    }
    if (isSelected) cls += " ring-2 ring-offset-1 ring-juns-teal";
    const labelMap: Record<string, string> = {
      missing: "缺卡", late: "遲", early: "早退",
      warning: "警", early_arrival: "提早", late_departure: "晚走",
    };
    const labels = Array.from(new Set(actionable.map(e => labelMap[e.anomalyType || "missing"] || "異常")));
    const label = labels.length === 1 ? labels[0] : labels.slice(0, 2).join("/");
    return { cls, label, clickable: true };
  };

  return (
    <div className="space-y-4" data-testid="section-clock-amendment">
      {submitted && <p role="status" className="text-sm text-juns-teal">已送出，待主管審核</p>}
      {/* Rules notice */}
      <div className="border border-amber-200 rounded-xl bg-amber-50 p-4">
        <p className="text-xs font-semibold text-amber-700 mb-2.5">補打卡申請規範</p>
        <ul className="space-y-1.5 text-xs text-amber-700">
          <li className="flex items-start gap-1.5">
            <span className="shrink-0 font-bold text-amber-500 mt-0.5">①</span>
            <span>每月上限 <strong>3 次</strong>（本月剩餘 <strong className={monthlyRemaining === 0 ? "text-red-600" : ""}>{monthlyRemaining}</strong> 次）</span>
          </li>
          <li className="flex items-start gap-1.5">
            <span className="shrink-0 font-bold text-amber-500 mt-0.5">②</span>
            <span>必須附上與主管的<strong>同意對話截圖</strong>，否則無法送出</span>
          </li>
          <li className="flex items-start gap-1.5">
            <span className="shrink-0 font-bold text-amber-500 mt-0.5">③</span>
            <span>選「系統異常」者<strong>不列入次數額度</strong>，仍須主管確認截圖</span>
          </li>
        </ul>
      </div>

      {/* Calendar */}
      <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="calendar-amendment">
        <div className="px-4 py-3 border-b border-juns-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-juns-teal" />
            <span className="text-sm font-semibold text-juns-navy">
              {now.getFullYear()} 年 {now.getMonth() + 1} 月 — 選擇補卡日
            </span>
          </div>
          {eligibleLoading && <Loader2 className="h-4 w-4 text-slate-400 animate-spin" />}
        </div>
        <div className="p-3">
          <div className="grid grid-cols-7 mb-1.5">
            {["日","一","二","三","四","五","六"].map(d => (
              <div key={d} className="text-center text-[11px] font-medium text-slate-400 py-1">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {Array.from({ length: startDow }).map((_, i) => (
              <div key={`pad-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const dayNum = i + 1;
              const dateStr = `${thisYearMonth}-${String(dayNum).padStart(2, "0")}`;
              const { cls, label, clickable } = getDayCellStyle(dateStr);
              return (
                <button
                  key={dateStr}
                  onClick={() => clickable && handleDateClick(dateStr)}
                  disabled={!clickable}
                  className={`rounded-lg p-1 flex flex-col items-center min-h-[3rem] transition-all disabled:cursor-default ${cls}`}
                  data-testid={`cell-day-${dayNum}`}
                >
                  <span className="text-[13px] font-semibold leading-tight">{dayNum}</span>
                  {label && <span className="text-[9px] leading-tight mt-0.5">{label}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="px-3 pb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-100 border border-amber-300 inline-block" />缺上班打卡</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-100 border border-blue-300 inline-block" />缺下班打卡</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-100 inline-block" />已處理</span>
        </div>
        {eligibleDates.length === 0 && !eligibleLoading && (
          <div className="px-4 pb-4 text-center text-xs text-slate-400">本月無缺打卡異常記錄</div>
        )}
      </div>

      {/* Form — shown after date selection */}
      {selectedDate && (
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-amendment-form">
          <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
            <FileEdit className="h-4 w-4 text-juns-teal" />
            <span className="text-sm font-semibold text-juns-navy">
              {selectedDate.replace(/^\d{4}-(\d{2})-(\d{2})$/, "$1/$2")} 補打卡申請
            </span>
          </div>
          <div className="p-4 space-y-4">
            {monthlyRemaining === 0 && !isSystemIssue && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-100">
                <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                <p className="text-xs text-red-600">本月額度已用完。如為系統問題，請在下方原因選「系統異常」後送出（不佔額度）。</p>
              </div>
            )}

            {/* Clock type toggle — show only options that are missing */}
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">補卡類型</p>
              {!clockType && <p className="text-xs text-red-500 mb-1.5">請選擇上班或下班</p>}
              <div className="flex gap-2">
                {(initial ? (["in", "out"] as const).map(type => (eligibleMap.get(selectedDate) || []).find(e => e.missingClockType === type) ?? { missingClockType: type, amendmentStatus: null, isResolved: false } as EligibleDate) : (eligibleMap.get(selectedDate) || []))
                  .filter(e => !e.isResolved && e.amendmentStatus !== "approved")
                  .map(e => {
                    const isPending = e.amendmentStatus === "pending";
                    const labelMap: Record<string, string> = {
                      missing: "缺卡", late: "遲到", early: "早退",
                      warning: "無排班", early_arrival: "提早到", late_departure: "晚下班",
                    };
                    const tag = labelMap[e.anomalyType || "missing"] || "";
                    return (
                      <button
                        key={e.missingClockType}
                        onClick={() => !isPending && handleClockTypeChange(e.missingClockType)}
                        disabled={isPending}
                        className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${
                          isPending
                            ? "bg-slate-100 text-slate-400 cursor-not-allowed opacity-60"
                            : clockType === e.missingClockType
                              ? "bg-juns-teal text-white"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                        data-testid={`button-amendment-type-${e.missingClockType}`}
                      >
                        {e.missingClockType === "in" ? "上班" : "下班"} · {tag}
                        {e.isDispatch && <span className="ml-1 text-[10px]">[派遣]</span>}
                        {isPending && <span className="ml-1 text-[10px]">（待審核）</span>}
                      </button>
                    );
                  })}
              </div>
            </div>

            {/* Original clock context if amending an existing record */}
            {(() => {
              const sel = (eligibleMap.get(selectedDate) || []).find(e => e.missingClockType === clockType);
              if (sel?.originalClockTime) {
                const tw = new Date(new Date(sel.originalClockTime).toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
                const orig = `${String(tw.getHours()).padStart(2, "0")}:${String(tw.getMinutes()).padStart(2, "0")}`;
                return (
                  <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600">
                    目前打卡時間：<span className="font-semibold tabular-nums">{orig}</span>
                    <span className="mx-1.5 text-slate-400">→</span>
                    將修正為：<span className="font-semibold tabular-nums text-juns-teal">{requestedTime}</span>
                  </div>
                );
              }
              return null;
            })()}

            {/* Time */}
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">補卡時間（可調整）</p>
              <input
                type="time"
                value={requestedTime}
                onChange={(e) => setRequestedTime(e.target.value)}
                className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-base font-medium bg-white"
                data-testid="input-amendment-time"
              />
            </div>

            {/* Reason dropdown */}
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">補卡原因</p>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as AmendmentReason)}
                className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-medium bg-white"
                data-testid="select-amendment-reason"
              >
                {AMENDMENT_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
              {isSystemIssue && (
                <p className="text-[11px] text-blue-600 mt-1">✓ 系統異常不列入每月 3 次額度</p>
              )}
            </div>

            {/* Notes */}
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">備註說明<span className="text-slate-400">（選填）</span></p>
              <textarea
                placeholder="可補充說明詳情..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white resize-none"
                data-testid="input-amendment-notes"
              />
            </div>

            {/* Screenshot required */}
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1.5">
                主管同意截圖 <span className="text-red-500 font-semibold">*必填</span>
              </p>
              {!evidencePreview ? (
                <label className="flex items-center justify-center gap-2 border-2 border-dashed border-slate-200 rounded-xl py-4 cursor-pointer hover:border-juns-teal hover:bg-slate-50 transition-colors" data-testid="label-upload-evidence">
                  <Camera className="h-5 w-5 text-slate-400" />
                  <span className="text-sm text-slate-500">點此上傳截圖</span>
                  <input type="file" accept="image/*" className="hidden" onChange={handleImageChange} data-testid="input-amendment-evidence" />
                </label>
              ) : (
                <div className="relative inline-block">
                  <img src={evidencePreview} className="h-28 w-auto rounded-lg border border-slate-200 object-cover" alt="截圖預覽" />
                  <button className="absolute -top-1.5 -right-1.5 bg-red-500 text-white rounded-full p-0.5" onClick={() => setEvidencePreview(null)} data-testid="button-remove-evidence">
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
              {!evidencePreview && (
                <p className="text-[11px] text-red-500 mt-1">請上傳與主管的同意對話截圖，否則無法送出</p>
              )}
            </div>

            <button
              onClick={handleSubmit}
              disabled={submitting || !clockType || !evidencePreview || (monthlyRemaining === 0 && !isSystemIssue)}
              className="w-full py-3 bg-juns-navy text-white rounded-xl text-sm font-semibold disabled:opacity-50 hover:bg-juns-navy/90 active:scale-[0.99] transition-all"
              data-testid="button-submit-amendment"
            >
              {submitting ? "送出中..." : "送出補打卡申請"}
            </button>
            <button
              className="w-full py-2 border border-slate-200 rounded-xl text-sm text-slate-500 hover:bg-slate-50 transition-colors"
              onClick={() => setSelectedDate(null)}
              data-testid="button-cancel-amendment"
            >
              取消選擇
            </button>
          </div>
        </div>
      )}

      {/* Records list */}
      {amendments.length > 0 && (
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-juns-border">
            <span className="text-sm font-semibold text-juns-navy">申請記錄</span>
          </div>
          <div className="divide-y divide-juns-border">
            {amendments.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(a => (
              <div key={a.id} className="px-4 py-3 flex items-start gap-3" data-testid={`row-amendment-${a.id}`}>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <Badge className={statusColor(a.status)} data-testid={`badge-status-${a.id}`}>{statusLabel(a.status)}</Badge>
                    <Badge variant="outline" className="text-xs">{a.clockType === "in" ? "上班" : "下班"}</Badge>
                    {a.isSystemIssue && <Badge variant="outline" className="text-xs text-blue-600 border-blue-300">系統異常</Badge>}
                  </div>
                  <p className="text-sm text-juns-navy">
                    {new Date(a.requestedTime).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">{a.reason}</p>
                  {a.reviewedByName && a.reviewedAt && (
                    <p className="text-xs text-slate-400 mt-0.5">
                      審核：{a.reviewedByName} | {new Date(a.reviewedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </p>
                  )}
                  {a.reviewNote && <p className="text-xs text-slate-400 mt-0.5">備註：{a.reviewNote}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}


interface OvertimeRequestRecord {
  id: number;
  employeeId: number;
  date: string;
  startTime: string;
  endTime: string;
  reason: string;
  evidenceImageUrl: string | null;
  status: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

const newOvertimeRequestId = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function OvertimeRequestSection({ employee }: { employee: PortalEmployee }) {
  const [expanded, setExpanded] = useState(false);
  // 送出後沒拿到結果（斷線、逾時）再按一次時沿用同一個 id，伺服器已收過就回第一次那張，不會多一張加班單。
  // 表單內容一改就換新的 id；成功送出後也換新的。
  const requestRef = useRef<{ id: string; content: string } | null>(null);
  const [date, setDate] = useState(() => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [startTime, setStartTime] = useState("18:00");
  const [endTime, setEndTime] = useState("19:00");
  const [reason, setReason] = useState("");
  const [evidencePreview, setEvidencePreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  const { data: requests = [], refetch } = useQuery<OvertimeRequestRecord[]>({
    queryKey: ["/api/portal/overtime-requests", employee.id],
    enabled: expanded,
  });

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        try {
          const MAX = 1024;
          let { width, height } = img;
          if (width > MAX || height > MAX) {
            if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
            else { width = Math.round(width * MAX / height); height = MAX; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("canvas context unavailable");
          ctx.drawImage(img, 0, 0, width, height);
          setEvidencePreview(canvas.toDataURL("image/jpeg", 0.7));
        } catch {
          toast({ title: "圖片處理失敗，請重新選擇", variant: "destructive" });
        }
      };
      img.onerror = () => toast({ title: "圖片讀取失敗，請重新選擇", variant: "destructive" });
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (!reason.trim()) {
      toast({ title: "請輸入加班原因", variant: "destructive" });
      return;
    }
    if (startTime >= endTime) {
      toast({ title: "結束時間必須晚於開始時間", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      const form = {
        employeeId: employee.id,
        date,
        startTime,
        endTime,
        reason: reason.trim(),
        evidenceImageUrl: evidencePreview || null,
      };
      const content = JSON.stringify(form);
      if (requestRef.current?.content !== content) requestRef.current = { id: newOvertimeRequestId(), content };
      await apiRequest("POST", "/api/portal/overtime-request", { ...form, requestId: requestRef.current.id });
      requestRef.current = null;
      toast({ title: "加班申請已送出" });
      setReason("");
      setEvidencePreview(null);
      refetch();
    } catch (err: any) {
      toast({ title: err.message || "送出失敗", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel = (s: string) => {
    if (s === "pending") return "待審核";
    if (s === "approved") return "已批准";
    if (s === "rejected") return "已駁回";
    return s;
  };

  const statusColor = (s: string) => {
    if (s === "pending") return "bg-orange-500/10 text-orange-600 border-orange-500/20";
    if (s === "approved") return "bg-green-500/10 text-green-600 border-green-500/20";
    if (s === "rejected") return "bg-red-500/10 text-red-600 border-red-500/20";
    return "";
  };

  return (
    <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-overtime-request">
      <button
        className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-slate-50 transition-colors"
        onClick={() => setExpanded(!expanded)}
        data-testid="button-toggle-overtime"
      >
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-amber-500" />
          <span className="text-sm font-semibold text-juns-navy">加班申請</span>
        </div>
        <ChevronRight className={`h-4 w-4 text-slate-400 transition-transform ${expanded ? "rotate-90" : ""}`} />
      </button>
      {expanded && (
        <div className="border-t border-juns-border p-4 space-y-4">
          <div className="space-y-3">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-base font-medium bg-white"
              data-testid="input-overtime-date"
            />
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="text-xs text-slate-500 mb-1 block">開始時間</label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-base font-medium bg-white"
                  data-testid="input-overtime-start"
                />
              </div>
              <div className="flex-1">
                <label className="text-xs text-slate-500 mb-1 block">結束時間</label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-base font-medium bg-white"
                  data-testid="input-overtime-end"
                />
              </div>
            </div>
            <textarea
              placeholder="請輸入加班原因"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white resize-none"
              rows={2}
              data-testid="input-overtime-reason"
            />
            <div>
              <p className="text-xs text-slate-500 mb-1.5">附上與主管的同意對話截圖（選填）</p>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600 hover:bg-slate-100 cursor-pointer active:scale-[0.98] transition-all">
                <Camera className="h-3.5 w-3.5" />
                上傳截圖
                <input type="file" accept="image/*" className="hidden" onChange={handleImageChange} data-testid="input-overtime-evidence" />
              </label>
              {evidencePreview && (
                <div className="mt-2 relative inline-block">
                  <img src={evidencePreview} className="h-20 w-auto rounded-lg border border-slate-200 object-cover" alt="截圖預覽" />
                  <button
                    className="absolute -top-1.5 -right-1.5 bg-red-500 text-white rounded-full p-0.5"
                    onClick={() => setEvidencePreview(null)}
                    data-testid="button-remove-overtime-evidence"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="w-full py-2.5 bg-amber-500 text-white rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-amber-600 transition-colors"
              data-testid="button-submit-overtime"
            >
              {submitting ? "送出中..." : "送出加班申請"}
            </button>
          </div>

          {requests.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-500">申請記錄</p>
              {requests.map((r) => (
                <div key={r.id} className="flex items-start gap-3 p-3 rounded-lg bg-slate-50" data-testid={`row-overtime-${r.id}`}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <Badge className={statusColor(r.status)} data-testid={`badge-overtime-status-${r.id}`}>
                        {statusLabel(r.status)}
                      </Badge>
                    </div>
                    <p className="text-sm text-juns-navy">
                      {r.date} {r.startTime}~{r.endTime}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{r.reason}</p>
                    {r.reviewedByName && r.reviewedAt && (
                      <p className="text-xs text-slate-400 mt-0.5">
                        審核主管：{r.reviewedByName} | {new Date(r.reviewedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      </p>
                    )}
                    {r.reviewNote && (
                      <p className="text-xs text-slate-400 mt-0.5">審核備註：{r.reviewNote}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const CERTIFICATE_REQUIRED = ["病假", "生理假"];

const STATUS_LABEL: Record<string, string> = {
  pending: "審核中",
  approved: "已核准",
  rejected: "已拒絕",
};
const STATUS_COLOR: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
};

interface LeaveRequestRecord {
  id: number;
  employeeId: number;
  leaveType: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  hours: number | null;
  reason: string | null;
  certificateImageUrl: string | null;
  status: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

interface LeaveSummary {
  year: number;
  totalHours: number;
  usedHours: number;
  pendingHours: number;
  remainingHours: number;
}

const ANNUAL_LEAVE_SET = new Set(["特休", "特別休假"]);

function LeaveRequestSection({ employee }: { employee: PortalEmployee }) {
  const [expanded, setExpanded] = useState(false);
  const todayStr = (() => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const [leaveType, setLeaveType] = useState<string>("特休");
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [reason, setReason] = useState("");
  const [certPreview, setCertPreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  const isAnnualLeave = ANNUAL_LEAVE_SET.has(leaveType);
  const isSingleDay = startDate === endDate;

  const { data: leaveSummary } = useQuery<LeaveSummary>({
    queryKey: ["/api/portal/leave-summary", employee.id],
    queryFn: async () => {
      const res = await fetch(`/api/portal/leave-summary/${employee.id}`);
      if (!res.ok) throw new Error("載入失敗");
      return res.json();
    },
    enabled: isAnnualLeave,
  });

  const { data: requests = [], refetch } = useQuery<LeaveRequestRecord[]>({
    queryKey: ["/api/portal/leave-requests", employee.id],
    queryFn: async () => {
      const res = await fetch(`/api/portal/leave-requests/${employee.id}`);
      if (!res.ok) throw new Error("載入失敗");
      return res.json();
    },
  });

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        try {
          const MAX = 1024;
          let { width, height } = img;
          if (width > MAX || height > MAX) {
            if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
            else { width = Math.round(width * MAX / height); height = MAX; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("canvas context unavailable");
          ctx.drawImage(img, 0, 0, width, height);
          setCertPreview(canvas.toDataURL("image/jpeg", 0.7));
        } catch {
          toast({ title: "圖片處理失敗，請重新選擇", variant: "destructive" });
        }
      };
      img.onerror = () => toast({ title: "圖片讀取失敗，請重新選擇", variant: "destructive" });
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (startDate > endDate) {
      toast({ title: "結束日期必須在開始日期之後", variant: "destructive" });
      return;
    }
    if (CERTIFICATE_REQUIRED.includes(leaveType) && !certPreview) {
      toast({ title: `${leaveType}請附上證明文件照片`, variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest("POST", "/api/portal/leave-request", {
        employeeId: employee.id,
        leaveType,
        startDate,
        endDate,
        startTime: (isAnnualLeave && isSingleDay && startTime) ? startTime : null,
        endTime: (isAnnualLeave && isSingleDay && endTime) ? endTime : null,
        reason: reason.trim() || null,
        certificateImageUrl: certPreview || null,
      });
      toast({ title: "請假申請已送出" });
      setReason("");
      setCertPreview(null);
      setLeaveType("特休");
      setStartDate(todayStr);
      setEndDate(todayStr);
      setStartTime("");
      setEndTime("");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["/api/portal/leave-summary", employee.id] });
    } catch (err: any) {
      toast({ title: err.message || "送出失敗", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const needsCert = CERTIFICATE_REQUIRED.includes(leaveType);

  return (
    <div className="space-y-4">
      {/* Annual leave balance card */}
      {isAnnualLeave && leaveSummary && (
        <div className="border border-teal-200 rounded-xl bg-teal-50 px-4 py-3 space-y-2" data-testid="card-leave-balance">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-teal-600" />
            <span className="text-sm font-semibold text-teal-800">{leaveSummary.year} 年特休餘額</span>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <div>
              <p className="text-[10px] text-slate-500">核發</p>
              <p className="text-sm font-bold text-juns-navy" data-testid="text-total-hours">{leaveSummary.totalHours}h</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500">已用</p>
              <p className="text-sm font-bold text-red-600" data-testid="text-used-hours">{leaveSummary.usedHours}h</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500">待審</p>
              <p className="text-sm font-bold text-amber-600" data-testid="text-pending-hours">{leaveSummary.pendingHours}h</p>
            </div>
            <div>
              <p className="text-[10px] text-slate-500">剩餘</p>
              <p className={`text-sm font-bold ${leaveSummary.remainingHours <= 8 ? "text-red-600" : "text-teal-700"}`} data-testid="text-remaining-hours">
                {leaveSummary.remainingHours}h
              </p>
            </div>
          </div>
          {leaveSummary.remainingHours <= 0 && (
            <p className="text-xs text-red-600 flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" />
              特休餘額已用完，無法再申請特休
            </p>
          )}
        </div>
      )}

      {/* Submit form */}
      <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
        <button
          className="w-full px-4 py-3 flex items-center justify-between"
          onClick={() => setExpanded((v) => !v)}
          data-testid="button-toggle-leave-form"
        >
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-juns-teal" />
            <span className="text-sm font-semibold text-juns-navy">新增請假申請</span>
          </div>
          <ChevronRight className={`h-4 w-4 text-slate-400 transition-transform ${expanded ? "rotate-90" : ""}`} />
        </button>

        {expanded && (
          <div className="px-4 pb-4 border-t border-juns-border space-y-3 pt-3">
            {/* Leave type */}
            <div>
              <label className="text-xs text-slate-500 mb-1 block">假別</label>
              <Select value={leaveType} onValueChange={setLeaveType}>
                <SelectTrigger className="h-9 text-sm" data-testid="select-leave-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEAVE_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{t}{CERTIFICATE_REQUIRED.includes(t) ? " *需附證明" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Dates */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-slate-500 mb-1 block">開始日期</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 border border-slate-200 rounded-md px-2 text-sm text-juns-navy"
                  data-testid="input-leave-start"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500 mb-1 block">結束日期</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 border border-slate-200 rounded-md px-2 text-sm text-juns-navy"
                  data-testid="input-leave-end"
                />
              </div>
            </div>

            {/* Time inputs (special: 特休 single-day only) */}
            {isAnnualLeave && isSingleDay && (
              <div>
                <label className="text-xs text-slate-500 mb-1 block">時段（選填，留空代表全天 8 小時）</label>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-400 mb-0.5 block">開始時間</label>
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full h-9 border border-slate-200 rounded-md px-2 text-sm text-juns-navy"
                      data-testid="input-leave-start-time"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 mb-0.5 block">結束時間</label>
                    <input
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="w-full h-9 border border-slate-200 rounded-md px-2 text-sm text-juns-navy"
                      data-testid="input-leave-end-time"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Reason */}
            <div>
              <label className="text-xs text-slate-500 mb-1 block">原因（選填）</label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="請輸入請假原因..."
                rows={2}
                className="w-full border border-slate-200 rounded-md px-3 py-2 text-sm text-juns-navy resize-none"
                data-testid="textarea-leave-reason"
              />
            </div>

            {/* Certificate photo */}
            <div>
              <label className="text-xs text-slate-500 mb-1 block">
                證明文件{needsCert ? <span className="text-red-500 ml-1">*必填</span> : "（選填）"}
              </label>
              {certPreview ? (
                <div className="relative inline-block">
                  <img src={certPreview} alt="證明文件" className="h-24 w-auto rounded-lg border" />
                  <button
                    onClick={() => setCertPreview(null)}
                    className="absolute -top-1.5 -right-1.5 bg-white rounded-full shadow p-0.5"
                    data-testid="button-remove-cert"
                  >
                    <X className="h-3.5 w-3.5 text-slate-500" />
                  </button>
                </div>
              ) : (
                <label className="flex items-center gap-2 px-3 py-2 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 w-fit" data-testid="label-upload-cert">
                  <Camera className="h-4 w-4 text-slate-400" />
                  <span className="text-sm text-slate-500">上傳照片</span>
                  <input type="file" accept="image/*" onChange={handleImageChange} className="hidden" />
                </label>
              )}
            </div>

            <Button
              className="w-full"
              onClick={handleSubmit}
              disabled={submitting}
              data-testid="button-submit-leave"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
              送出申請
            </Button>
          </div>
        )}
      </div>

      {/* History */}
      <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
          <FileText className="h-4 w-4 text-juns-teal" />
          <span className="text-sm font-semibold text-juns-navy">請假紀錄</span>
        </div>
        {requests.length === 0 ? (
          <p className="text-sm text-center text-slate-400 py-4">尚無請假紀錄</p>
        ) : (
          <div className="divide-y divide-juns-border">
            {requests.map((r) => (
              <div key={r.id} className="px-4 py-3 space-y-1" data-testid={`card-leave-${r.id}`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-medium text-juns-navy">{r.leaveType}</span>
                    {r.hours != null && (
                      <span className="text-[11px] text-slate-400 bg-slate-100 rounded px-1.5 py-0.5">{r.hours}h</span>
                    )}
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLOR[r.status] || "bg-slate-100 text-slate-600"}`}>
                    {STATUS_LABEL[r.status] || r.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  {r.startDate} ～ {r.endDate}
                  {r.startTime && r.endTime && ` ${r.startTime.slice(0, 5)}～${r.endTime.slice(0, 5)}`}
                </p>
                {r.reason && <p className="text-xs text-slate-400">{r.reason}</p>}
                {r.reviewNote && (
                  <p className="text-xs text-slate-500 bg-slate-50 rounded px-2 py-1">審核備註：{r.reviewNote}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function HomeView({
  employee, attendance, attendanceLoading, todayShifts, userPos, clockInResult, setClockInResult, setUserPos, lineUserId, onOpenOnboarding,
}: {
  employee: PortalEmployee;
  attendance: AttendanceSummary | undefined;
  attendanceLoading: boolean;
  todayShifts: PortalShift[];
  userPos: { lat: number; lng: number } | null;
  clockInResult: ClockInResult | null;
  setClockInResult: (r: ClockInResult | null) => void;
  setUserPos: (pos: { lat: number; lng: number }) => void;
  lineUserId: string;
  onOpenOnboarding: () => void;
}) {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const dateStr = format(time, "yyyy年M月d日（EEE）", { locale: zhTW });
  const timeHM = time.toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false });
  const timeSS = time.toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", second: "2-digit", hour12: false }).slice(-2);

  const todayVenueShortName = todayShifts[0]?.venue?.shortName;
  const todayShiftDisplay = todayShifts.length > 0
    ? `${todayShifts[0].startTime.slice(0, 5)} ~ ${todayShifts[0].endTime.slice(0, 5)}`
    : null;

  const todayClockIn = attendance?.todayClockIn;
  const todayClockOut = attendance?.todayClockOut;
  const todayClockInStr = todayClockIn?.clockTime
    ? new Date(todayClockIn.clockTime).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false })
    : null;
  const todayClockOutStr = todayClockOut?.clockTime
    ? new Date(todayClockOut.clockTime).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false })
    : null;

  return (
    <div className="max-w-lg mx-auto">
      <div className="flex justify-center pt-5 pb-2">
        <div className="flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white border border-juns-border shadow-sm" data-testid="pill-venue-location">
          <MapPin className="h-3.5 w-3.5 text-juns-teal" />
          <span className="text-sm text-juns-navy font-medium">{todayVenueShortName || "尚未定位"}</span>
        </div>
      </div>

      <div className="text-center py-4 px-4">
        <p className="text-sm text-slate-400 mb-1" data-testid="text-today-date">{dateStr}</p>
        <div className="flex items-baseline justify-center gap-1">
          <span className="text-6xl font-bold text-juns-navy font-mono tracking-tight" data-testid="text-live-clock">{timeHM}</span>
          <span className="text-2xl font-bold text-slate-300 font-mono tracking-tight">{timeSS}</span>
        </div>
        <div className="mt-2 flex items-center justify-center gap-1.5">
          {todayShiftDisplay ? (
            <>
              <div className="w-1.5 h-1.5 rounded-full bg-juns-teal animate-pulse" />
              <span className="text-sm text-slate-500" data-testid="text-today-shift">今日班次 {todayShiftDisplay}</span>
            </>
          ) : (
            <span className="text-sm text-slate-400">今日無排班</span>
          )}
        </div>
      </div>

      <div className="px-4 mb-3">
        <LocationMap lat={userPos?.lat ?? null} lng={userPos?.lng ?? null} />
      </div>

      <div className="px-4 mb-4">
        <RadarClockIn
          employee={employee}
          hideCard
          onPositionUpdate={(lat, lng) => setUserPos({ lat, lng })}
          onResult={(result) => {
            setClockInResult(result);
            queryClient.invalidateQueries({ queryKey: onboardingKey(employee.id) });
            if (result.status === "success" || result.status === "warning") {
              queryClient.invalidateQueries({ queryKey: ["/api/portal/my-attendance", employee.id] });
              queryClient.invalidateQueries({ queryKey: ["/api/portal/upcoming-coworkers", employee.id] });
            }
          }}
          todayLatestClock={attendance?.todayLatestClock}
          todayClockIn={todayClockIn}
          todayClockOut={todayClockOut}
        />
      </div>

      <OnboardingHomeCard employeeId={employee.id} lineUserId={lineUserId} onOpen={onOpenOnboarding} />

      <div className="px-4 pb-4">
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-today-attendance">
          <div className="px-4 py-2.5 border-b border-juns-border flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-juns-teal" />
            <span className="text-sm font-semibold text-juns-navy">今日出勤狀況</span>
          </div>
          <div className="grid grid-cols-2 divide-x divide-juns-border">
            <div className="px-4 py-3 text-center">
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <div className="w-2 h-2 rounded-full bg-emerald-500" />
                <span className="text-xs text-slate-400">上班打卡</span>
              </div>
              {attendanceLoading ? (
                <div className="h-5 bg-slate-100 rounded animate-pulse mx-auto w-16" />
              ) : todayClockInStr ? (
                <span className="text-base font-bold font-mono text-emerald-700" data-testid="text-today-clock-in">{todayClockInStr}</span>
              ) : (
                <span className="text-sm text-slate-300 italic">未打卡</span>
              )}
            </div>
            <div className="px-4 py-3 text-center">
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <div className="w-2 h-2 rounded-full bg-blue-500" />
                <span className="text-xs text-slate-400">下班打卡</span>
              </div>
              {attendanceLoading ? (
                <div className="h-5 bg-slate-100 rounded animate-pulse mx-auto w-16" />
              ) : todayClockOutStr ? (
                <span className="text-base font-bold font-mono text-blue-700" data-testid="text-today-clock-out">{todayClockOutStr}</span>
              ) : (
                <span className="text-sm text-slate-300 italic">未打卡</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── 外出簽到 section ──────────────────────────────────────────────────────────

type OutingMode = "idle" | "locating" | "form" | "submitting";

function OutingSection({ employee }: { employee: PortalEmployee }) {
  const [mode, setMode] = useState<OutingMode>("idle");
  const [outType, setOutType] = useState<"out" | "return">("out");
  const [destination, setDestination] = useState("");
  const [note, setNote] = useState("");
  const [gps, setGps] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const { data: records = [], refetch } = useQuery<OutingRecord[]>({
    queryKey: ["/api/portal/outing-records", employee.id],
    queryFn: async () => {
      const lineId = employee.lineUserId || localStorage.getItem("portal_line_user_id") || "";
      const res = await fetch(`/api/portal/outing-records/${employee.id}`, {
        headers: { "x-line-user-id": lineId },
        credentials: "include",
      });
      if (!res.ok) throw new Error("載入失敗");
      return res.json();
    },
  });

  const taiwanToday = (() => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();

  const todayRecords = records.filter((r) => {
    const dt = new Date(r.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    return dt === taiwanToday;
  });

  const resetForm = () => {
    setDestination("");
    setNote("");
    setGps(null);
    setPhoto(null);
    setMode("idle");
  };

  const handleStart = async (type: "out" | "return") => {
    setOutType(type);
    setMode("locating");
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
        });
      });
      setGps({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: Math.round(position.coords.accuracy),
      });
      setMode("form");
    } catch {
      toast({ title: "GPS 取得失敗，請確認已開啟位置權限", variant: "destructive" });
      setMode("idle");
    }
  };

  const handlePhotoChange = (file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        try {
          const MAX = 1024;
          let { width, height } = img;
          if (width > MAX || height > MAX) {
            if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
            else { width = Math.round(width * MAX / height); height = MAX; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, width, height);
          setPhoto(canvas.toDataURL("image/jpeg", 0.7));
        } catch {
          toast({ title: "圖片處理失敗，請重新選擇", variant: "destructive" });
        }
      };
      img.onerror = () => toast({ title: "圖片讀取失敗", variant: "destructive" });
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (outType === "out" && !destination.trim()) {
      toast({ title: "請填寫外出地點或事由", variant: "destructive" });
      return;
    }
    setMode("submitting");
    try {
      const lineId = employee.lineUserId || localStorage.getItem("portal_line_user_id") || "";
      const _outingRes = await fetch("/api/portal/outing-record", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-line-user-id": lineId },
        body: JSON.stringify({
          employeeId: employee.id,
          outType,
          destination: destination.trim() || null,
          note: note.trim() || null,
          latitude: gps!.lat,
          longitude: gps!.lng,
          accuracy: gps!.accuracy,
          imageUrl: photo,
        }),
        credentials: "include",
      });
      if (!_outingRes.ok) throw new Error(`${_outingRes.status}: ${await _outingRes.text()}`);
      toast({ title: outType === "out" ? "✅ 外出簽到完成" : "✅ 返回簽到完成" });
      resetForm();
      refetch();
    } catch (err: any) {
      toast({ title: err.message || "送出失敗，請稍後再試", variant: "destructive" });
      setMode("form");
    }
  };

  return (
    <div className="space-y-4">
      {/* ── Idle: two action buttons ─────────────────────────────────────── */}
      {mode === "idle" && (
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
            <Navigation className="h-4 w-4 text-juns-teal" />
            <span className="text-sm font-semibold text-juns-navy">外出簽到</span>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-400 mb-4 text-center">
              離開或返回場館時點擊對應按鈕，系統將自動記錄 GPS 位置
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => handleStart("out")}
                className="flex flex-col items-center gap-2.5 p-5 rounded-xl border-2 border-juns-teal/30 bg-juns-teal/5 hover:bg-juns-teal/10 active:scale-95 transition-all"
                data-testid="button-outing-out"
              >
                <div className="w-12 h-12 rounded-full bg-juns-teal/15 flex items-center justify-center">
                  <Navigation className="h-6 w-6 text-juns-teal" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-bold text-juns-navy">外出</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">離開場館時點此</p>
                </div>
              </button>

              <button
                onClick={() => handleStart("return")}
                className="flex flex-col items-center gap-2.5 p-5 rounded-xl border-2 border-slate-200 bg-slate-50 hover:bg-slate-100 active:scale-95 transition-all"
                data-testid="button-outing-return"
              >
                <div className="w-12 h-12 rounded-full bg-slate-200 flex items-center justify-center">
                  <Home className="h-6 w-6 text-slate-500" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-bold text-slate-700">返回</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">回到場館時點此</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Locating ─────────────────────────────────────────────────────── */}
      {mode === "locating" && (
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
          <div className="px-4 py-10 flex flex-col items-center gap-3 text-center">
            <div className="w-16 h-16 rounded-full bg-juns-teal/10 flex items-center justify-center animate-pulse">
              <MapPin className="h-8 w-8 text-juns-teal" />
            </div>
            <p className="text-sm font-semibold text-juns-navy">正在取得 GPS 位置...</p>
            <p className="text-xs text-slate-400">請確認已開啟位置權限</p>
          </div>
        </div>
      )}

      {/* ── Form ─────────────────────────────────────────────────────────── */}
      {(mode === "form" || mode === "submitting") && (
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-juns-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              {outType === "out"
                ? <Navigation className="h-4 w-4 text-juns-teal" />
                : <Home className="h-4 w-4 text-slate-500" />
              }
              <span className="text-sm font-semibold text-juns-navy">
                {outType === "out" ? "外出簽到" : "返回簽到"}
              </span>
            </div>
            {gps && (
              <span className="text-[10px] text-slate-400 flex items-center gap-1">
                <MapPin className="h-3 w-3" /> GPS ±{gps.accuracy}m
              </span>
            )}
          </div>

          <div className="p-4 space-y-3">
            {/* Destination — required only for "out" */}
            {outType === "out" && (
              <div>
                <label className="text-xs text-slate-500 mb-1 block">
                  外出地點／事由 <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="例如：前往三民高中取設備"
                  className="w-full h-9 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-juns-teal/30"
                  data-testid="input-outing-destination"
                />
              </div>
            )}

            {/* Note */}
            <div>
              <label className="text-xs text-slate-500 mb-1 block">備註（選填）</label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="其他補充說明..."
                rows={2}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-juns-teal/30"
                data-testid="input-outing-note"
              />
            </div>

            {/* Photo */}
            <div>
              <label className="text-xs text-slate-500 mb-1.5 block">現場照片（選填）</label>
              {photo ? (
                <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-slate-100">
                  <img src={photo} alt="" className="w-full h-full object-cover" />
                  <button
                    onClick={() => setPhoto(null)}
                    className="absolute top-2 right-2 w-7 h-7 bg-black/60 rounded-full flex items-center justify-center"
                    data-testid="button-remove-outing-photo"
                  >
                    <X className="h-4 w-4 text-white" />
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button
                    onClick={() => cameraRef.current?.click()}
                    className="flex-1 flex items-center justify-center gap-1.5 h-10 rounded-lg border border-slate-200 text-xs text-slate-500 hover:bg-slate-50 transition-colors"
                    data-testid="button-outing-camera"
                  >
                    <Camera className="h-3.5 w-3.5" /> 拍照
                  </button>
                  <button
                    onClick={() => galleryRef.current?.click()}
                    className="flex-1 flex items-center justify-center gap-1.5 h-10 rounded-lg border border-slate-200 text-xs text-slate-500 hover:bg-slate-50 transition-colors"
                    data-testid="button-outing-gallery"
                  >
                    <ImagePlus className="h-3.5 w-3.5" /> 選相片
                  </button>
                </div>
              )}
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePhotoChange(f); e.target.value = ""; }}
              />
              <input
                ref={galleryRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePhotoChange(f); e.target.value = ""; }}
              />
            </div>

            {/* Actions */}
            <div className="flex gap-2 pt-1">
              <button
                onClick={resetForm}
                disabled={mode === "submitting"}
                className="flex-1 h-10 rounded-lg border border-slate-200 text-sm text-slate-500 hover:bg-slate-50 transition-colors disabled:opacity-40"
                data-testid="button-outing-cancel"
              >
                取消
              </button>
              <button
                onClick={handleSubmit}
                disabled={mode === "submitting"}
                className="flex-1 h-10 rounded-lg bg-juns-teal text-white text-sm font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 transition-colors"
                data-testid="button-outing-submit"
              >
                {mode === "submitting" ? (
                  <><Loader2 className="h-4 w-4 animate-spin" /> 送出中...</>
                ) : (
                  <><Send className="h-4 w-4" /> 確認送出</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Today's record history ────────────────────────────────────────── */}
      <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
          <Clock className="h-4 w-4 text-juns-teal" />
          <span className="text-sm font-semibold text-juns-navy">今日外出記錄</span>
          {todayRecords.length > 0 && (
            <span className="ml-auto text-[10px] bg-juns-teal/10 text-juns-teal px-2 py-0.5 rounded-full font-medium">
              共 {todayRecords.length} 筆
            </span>
          )}
        </div>
        {todayRecords.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <Navigation className="h-8 w-8 text-slate-200 mx-auto mb-2" />
            <p className="text-xs text-slate-400">今日尚無外出簽到記錄</p>
          </div>
        ) : (
          <div className="divide-y divide-juns-border">
            {todayRecords.map((r) => {
              const time = new Date(r.createdAt).toLocaleTimeString("zh-TW", {
                timeZone: "Asia/Taipei",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              });
              return (
                <div key={r.id} className="px-4 py-3 flex items-center gap-3" data-testid={`outing-record-${r.id}`}>
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                    r.outType === "out" ? "bg-juns-teal/10" : "bg-slate-100"
                  }`}>
                    {r.outType === "out"
                      ? <Navigation className="h-4 w-4 text-juns-teal" />
                      : <Home className="h-4 w-4 text-slate-500" />
                    }
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-bold ${r.outType === "out" ? "text-juns-teal" : "text-slate-600"}`}>
                        {r.outType === "out" ? "外出" : "返回"}
                      </span>
                      <span className="text-xs text-slate-400 flex items-center gap-0.5">
                        <Clock className="h-3 w-3" />{time}
                      </span>
                    </div>
                    {r.destination && (
                      <p className="text-xs text-slate-600 truncate mt-0.5">{r.destination}</p>
                    )}
                    {r.note && (
                      <p className="text-[10px] text-slate-400 truncate">{r.note}</p>
                    )}
                  </div>
                  {r.imageUrl && (
                    <img src={r.imageUrl} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0 border border-slate-100" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function PortalMain({ employee }: { employee: PortalEmployee }) {
  const { toast } = useToast();
  const [activeView, setActiveView] = useState<PortalView>("home");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"calendar" | "list">("calendar");
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const [userPos, setUserPos] = useState<{ lat: number; lng: number } | null>(null);
  const [clockInResult, setClockInResult] = useState<ClockInResult | null>(null);
  const [certShiftId, setCertShiftId] = useState<number | null>(null);
  const [certPreviewShiftId, setCertPreviewShiftId] = useState<number | null>(null);

  // 不在 portal 載入時自動請求定位（只為地圖標點而請求權限，會讓員工一進畫面就誤按拒絕、
  // 進而被瀏覽器永久封鎖打卡）。地圖會在使用者主動打卡時透過 onPositionUpdate 更新位置。

  const monthStart = format(startOfMonth(currentMonth), "yyyy-MM-dd");
  const monthEnd = format(endOfMonth(currentMonth), "yyyy-MM-dd");

  const portalLineUserId = employee.lineUserId || (typeof window !== "undefined" ? localStorage.getItem("portal_line_user_id") : null) || "";

  const { data: myShifts = [], isLoading: shiftsLoading } = useQuery<PortalShift[]>({
    queryKey: ["/api/portal/my-shifts", employee.id, monthStart, monthEnd],
    queryFn: async () => {
      const res = await fetch(`/api/portal/my-shifts/${employee.id}/${monthStart}/${monthEnd}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });
  type UpcomingCoworkerDay = {
    date: string;
    dayLabel: string;
    relativeLabel: string;
    myShift: {
      id: number;
      venueId: number | null;
      venueName: string | null;
      role: string | null;
      startTime: string;
      endTime: string;
      isDispatch: boolean;
    } | null;
    coworkers: Array<{
      employeeId: number;
      name: string;
      phone: string | null;
      role: string;
      shiftTime: string;
      venueName: string | null;
      startTime: string;
      endTime: string;
      isDispatch: boolean;
    }>;
  };
  const { data: upcomingCoworkers = [], isLoading: coworkersLoading } = useQuery<UpcomingCoworkerDay[]>({
    queryKey: ["/api/portal/upcoming-coworkers", employee.id],
    enabled: !!employee?.id && !!portalLineUserId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/portal/upcoming-coworkers/${employee.id}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
      return res.json();
    },
  });

  const { data: attendance, isLoading: attendanceLoading } = useQuery<AttendanceSummary>({
    queryKey: ["/api/portal/my-attendance", employee.id],
    enabled: !!employee?.id && !!portalLineUserId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/portal/my-attendance/${employee.id}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  const { data: guidelinesData } = useQuery<{ items: GuidelineItem[]; allAcknowledged: boolean }>({
    queryKey: ["/api/portal/guidelines-check", employee.id],
    enabled: activeView === "guidelines" && !!employee?.id && !!portalLineUserId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/portal/guidelines-check/${employee.id}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  const { data: amendments = [] } = useQuery<ClockAmendmentRecord[]>({
    queryKey: ["/api/portal/clock-amendments", employee.id],
    staleTime: 30 * 1000,
  });

  const [expandedAnnouncementId, setExpandedAnnouncementId] = useState<number | null>(null);
  const { data: activeAnnouncements = [] } = useQuery<AnnouncementItem[]>({
    queryKey: ["/api/announcements/active"],
    staleTime: 5 * 60 * 1000,
  });

  const [availMonth, setAvailMonth] = useState(() => {
    const n = new Date();
    return format(new Date(n.getFullYear(), n.getMonth() + 1, 1), "yyyy-MM");
  });
  const [addAvailDate, setAddAvailDate] = useState<string | null>(null);
  const [addAvailStart, setAddAvailStart] = useState("08:00");
  const [addAvailEnd, setAddAvailEnd] = useState("17:00");
  const [leaveTypeSheet, setLeaveTypeSheet] = useState<string | null>(null);
  const [summerWeekNo, setSummerWeekNo] = useState<number>(1);
  const [summerViewMode, setSummerViewMode] = useState<"list" | "calendar">("list");
  const [summerAvailWeekNo, setSummerAvailWeekNo] = useState<number>(1);
  const [saVenues, setSaVenues] = useState<string[]>([]);
  const [saWeekdays, setSaWeekdays] = useState<number[]>([]);
  const [saWdSlots, setSaWdSlots] = useState<{ s: string; e: string }[]>([{ s: "07:30", e: "12:00" }]);
  const [saSatSlots, setSaSatSlots] = useState<{ s: string; e: string }[]>([]);
  const [saSunSlots, setSaSunSlots] = useState<{ s: string; e: string }[]>([]);
  const [saNotes, setSaNotes] = useState<string>("");
  const [copySourceDate, setCopySourceDate] = useState<string | null>(null);
  const [copyTargetDates, setCopyTargetDates] = useState<Set<string>>(new Set());

  interface AvailWindowEntry { openFrom: string; openUntil: string; }
  interface AvailWindow { targetYearMonth: string; windows: AvailWindowEntry[]; openFrom?: string; openUntil?: string; }
  interface PortalAvail { id: number; employeeId: number; date: string; entryType: string; startTime: string | null; endTime: string | null; note: string | null; createdAt: string | null; }

  const { data: availWindow } = useQuery<AvailWindow | null>({
    queryKey: ["/api/portal/availability-window"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const res = await fetch("/api/portal/availability-window");
      if (!res.ok) return null;
      return res.json();
    },
  });

  const { data: myAvailabilities = [], isLoading: availLoading } = useQuery<PortalAvail[]>({
    queryKey: ["/api/portal/my-availabilities", employee.id, availMonth],
    enabled: activeView === "availability" && !!employee?.id && !!portalLineUserId,
    queryFn: async () => {
      const res = await fetch(`/api/portal/my-availabilities/${employee.id}/${availMonth}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  interface RegionHours { openTime: string; closeTime: string; }
  const employeeRegionCode = (() => {
    if (!employee?.id) return null;
    const regions: Record<number, string> = { 1: "A", 2: "B", 3: "C", 4: "D" };
    return regions[employee.regionId as number] ?? null;
  })();
  const { data: regionHours } = useQuery<RegionHours | null>({
    queryKey: ["/api/portal/region-hours", employeeRegionCode],
    enabled: activeView === "availability" && !!employeeRegionCode && employee.employmentType !== "full_time",
    queryFn: async () => {
      const res = await fetch(`/api/portal/region-hours/${employeeRegionCode}`);
      if (!res.ok) return null;
      return res.json();
    },
    staleTime: 10 * 60 * 1000,
  });

  const { data: monthlyHolidays = [] } = useQuery<string[]>({
    queryKey: ["/api/portal/monthly-holidays", availMonth],
    enabled: activeView === "availability",
    queryFn: async () => {
      const res = await fetch(`/api/portal/monthly-holidays/${availMonth}`);
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 10 * 60 * 1000,
  });
  const holidaySet = useMemo(() => new Set(monthlyHolidays), [monthlyHolidays]);

  type SummerShiftItem = {
    id?: number;
    date: string;
    venueId?: number;
    venueName: string;
    startTime: string;
    endTime: string;
    role: string;
    notes: string | null;
  };

  type SummerShiftResponse = {
    employee?: {
      id: number;
      name: string;
      employeeCode?: string | null;
    };
    week?: {
      no: number;
      label: string;
      startDate: string;
      endDate: string;
    };
    shifts: SummerShiftItem[];
  };

  const {
    data: summerScheduleData,
    isLoading: summerLoading,
    error: summerError,
  } = useQuery<SummerShiftResponse>({
    queryKey: ["/api/portal/my-summer-shifts", summerWeekNo],
    enabled: activeView === "summer" && !!employee?.id && !!portalLineUserId,
    staleTime: 60 * 1000,
    queryFn: async () => {
      const res = await fetch(`/api/portal/my-summer-shifts/${summerWeekNo}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `\u8b80\u53d6\u6691\u5047\u73ed\u8868\u5931\u6557 (${res.status})`);
      }

      const json = await res.json();

      // 同時支援直接回傳 {employee, week, shifts}
      // 以及未來如果包成 {data:{employee, week, shifts}} 的格式
      return json.data || json;
    },
  });

  const summerShifts = summerScheduleData?.shifts ?? [];

  const SUMMER_AVAIL_WEEKS = [
    { no: 1, label: "第1週 07/01－07/05" }, { no: 2, label: "第2週 07/06－07/12" },
    { no: 3, label: "第3週 07/13－07/19" }, { no: 4, label: "第4週 07/20－07/26" },
    { no: 5, label: "第5週 07/27－08/02" }, { no: 6, label: "第6週 08/03－08/09" },
    { no: 7, label: "第7週 08/10－08/16" }, { no: 8, label: "第8週 08/17－08/23" },
    { no: 9, label: "第9週 08/24－08/30" },
  ];

  interface SummerAvailRecord {
    id: number; employeeId: number; weekNo: number;
    venueNames: string[]; weekdayDays: number[];
    weekdaySlots: { startTime: string; endTime: string }[];
    satSlots: { startTime: string; endTime: string }[];
    sunSlots: { startTime: string; endTime: string }[];
    notes: string | null;
  }

  const { data: summerAvailRecord, isLoading: saLoading } = useQuery<SummerAvailRecord | null>({
    queryKey: ["/api/portal/summer-availability", summerAvailWeekNo, employee?.id],
    enabled: activeView === "summer-avail" && !!portalLineUserId,
    staleTime: 0,
    queryFn: async () => {
      const res = await fetch(`/api/portal/summer-availability/${summerAvailWeekNo}`, {
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  useEffect(() => {
    if (summerAvailRecord && summerAvailRecord.weekNo === summerAvailWeekNo) {
      setSaVenues(summerAvailRecord.venueNames ?? []);
      setSaWeekdays(summerAvailRecord.weekdayDays ?? []);
      setSaWdSlots((summerAvailRecord.weekdaySlots ?? []).map((s) => ({ s: s.startTime, e: s.endTime })));
      setSaSatSlots((summerAvailRecord.satSlots ?? []).map((s) => ({ s: s.startTime, e: s.endTime })));
      setSaSunSlots((summerAvailRecord.sunSlots ?? []).map((s) => ({ s: s.startTime, e: s.endTime })));
      setSaNotes(summerAvailRecord.notes ?? "");
    } else if (summerAvailRecord === null) {
      setSaVenues([]); setSaWeekdays([]);
      setSaWdSlots([{ s: "07:30", e: "12:00" }]);
      setSaSatSlots([]); setSaSunSlots([]); setSaNotes("");
    }
  }, [summerAvailRecord, summerAvailWeekNo]);

  const saveSummerAvailMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/portal/summer-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-line-user-id": portalLineUserId },
        credentials: "include",
        body: JSON.stringify({
          weekNo: summerAvailWeekNo,
          venueNames: saVenues,
          weekdayDays: saWeekdays,
          weekdaySlots: saWdSlots.filter((s) => s.s && s.e).map((s) => ({ startTime: s.s, endTime: s.e })),
          satSlots: saSatSlots.filter((s) => s.s && s.e).map((s) => ({ startTime: s.s, endTime: s.e })),
          sunSlots: saSunSlots.filter((s) => s.s && s.e).map((s) => ({ startTime: s.s, endTime: s.e })),
          notes: saNotes.trim() || null,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/summer-availability", summerAvailWeekNo, employee?.id] });
      toast({ title: "已儲存", description: "可排班時段填報完成，管理員可查閱您的填報" });
    },
    onError: (err: any) => toast({ title: "儲存失敗", description: err.message, variant: "destructive" }),
  });

  const addAvailMutation = useMutation({
    mutationFn: async ({ date, startTime, endTime, entryType = "available", note }: { date: string; startTime?: string; endTime?: string; entryType?: string; note?: string }) => {
      const res = await fetch("/api/portal/availability", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-line-user-id": portalLineUserId },
        credentials: "include",
        body: JSON.stringify({ employeeId: employee.id, date, startTime, endTime, entryType, note }),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/my-availabilities", employee.id, availMonth] });
      setAddAvailDate(null);
      setLeaveTypeSheet(null);
    },
    onError: (err: any) => {
      let msg = "新增失敗";
      try { msg = JSON.parse(err.message)?.message || err.message || msg; } catch {}
      toast({ title: msg, variant: "destructive" });
    },
  });

  const deleteAvailMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await fetch(`/api/portal/availability/${id}`, {
        method: "DELETE",
        headers: { "x-line-user-id": portalLineUserId },
        credentials: "include",
      });
      if (!res.ok) throw new Error(await res.text());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/my-availabilities", employee.id, availMonth] });
    },
    onError: (err: any) => { toast({ title: err.message || "刪除失敗", variant: "destructive" }); },
  });

  const batchCopyMutation = useMutation({
    mutationFn: async ({ sourceDate, targets }: { sourceDate: string; targets: string[] }) => {
      const sourceSlots = (availByDate.get(sourceDate) || []);
      if (sourceSlots.length === 0) throw new Error("來源日期無資料");
      const slot = sourceSlots[0];
      const results = await Promise.allSettled(
        targets.map(async date => {
          const res = await fetch("/api/portal/availability", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-line-user-id": portalLineUserId },
            credentials: "include",
            body: JSON.stringify({ employeeId: employee.id, date, startTime: slot.startTime, endTime: slot.endTime, entryType: slot.entryType, note: slot.note }),
          });
          if (!res.ok) throw new Error(await res.text());
          return res.json();
        })
      );
      const succeeded = results.filter(r => r.status === "fulfilled").length;
      const failed = results.filter(r => r.status === "rejected").length;
      return { succeeded, failed };
    },
    onSuccess: ({ succeeded, failed }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/my-availabilities", employee.id, availMonth] });
      setCopySourceDate(null);
      setCopyTargetDates(new Set());
      toast({ title: `已複製 ${succeeded} 天${failed > 0 ? `，${failed} 天略過（已有資料）` : ""}` });
    },
    onError: (err: any) => {
      let msg = "複製失敗";
      try { msg = JSON.parse(err.message)?.message || err.message || msg; } catch {}
      toast({ title: msg, variant: "destructive" });
    },
  });

  function isAvailLocked(_createdAt: string | null): boolean {
    return false;
  }

  const availByDate = useMemo(() => {
    const map = new Map<string, PortalAvail[]>();
    myAvailabilities.forEach(a => {
      if (!map.has(a.date)) map.set(a.date, []);
      map.get(a.date)!.push(a);
    });
    return map;
  }, [myAvailabilities]);

  const availCalendarDays = useMemo(() => {
    const [y, m] = availMonth.split("-").map(Number);
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0);
    const days = eachDayOfInterval({ start, end });
    const startDow = getDay(start);
    const padding: (Date | null)[] = Array.from({ length: startDow }, () => null);
    return [...padding, ...days];
  }, [availMonth]);

  const isAvailWindowOpen = useMemo(() => {
    if (!availWindow) return false;
    if (availWindow.targetYearMonth !== availMonth) return false;
    const today = format(new Date(), "yyyy-MM-dd");
    // Backward compat: old format had flat openFrom/openUntil
    const wins: AvailWindowEntry[] = availWindow.windows ??
      (availWindow.openFrom ? [{ openFrom: availWindow.openFrom, openUntil: availWindow.openUntil! }] : []);
    return wins.some(w => w.openFrom && w.openUntil && today >= w.openFrom && today <= w.openUntil);
  }, [availWindow, availMonth]);

  const uploadCertMutation = useMutation({
    mutationFn: async ({ shiftId, imageUrl }: { shiftId: number; imageUrl: string | null }) => {
      const res = await apiRequest("PATCH", `/api/portal/shifts/${shiftId}/certificate`, {
        employeeId: employee.id,
        certificateImageUrl: imageUrl,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/portal/my-shifts", employee.id, monthStart, monthEnd] });
      setCertShiftId(null);
    },
  });

  const amendmentRemaining = useMemo(() => {
    const now = new Date();
    const thisYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const usedThisMonth = amendments.filter((a) => {
      if (a.isSystemIssue) return false;
      if (a.status === "rejected") return false;
      const created = a.createdAt ? new Date(a.createdAt) : null;
      if (!created) return false;
      const ym = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}`;
      return ym === thisYearMonth;
    }).length;
    return Math.max(0, 3 - usedThisMonth);
  }, [amendments]);

  const shiftsByDate = useMemo(() => {
    const map = new Map<string, PortalShift[]>();
    myShifts.forEach((s) => {
      const key = s.date;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    });
    return map;
  }, [myShifts]);

  const todayStr = format(new Date(), "yyyy-MM-dd");
  const todayShifts = shiftsByDate.get(todayStr) || [];

  function prevMonth() {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  }

  function nextMonth() {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  }

  const calendarDays = useMemo(() => {
    const monthS = startOfMonth(currentMonth);
    const monthE = endOfMonth(currentMonth);
    const days = eachDayOfInterval({ start: monthS, end: monthE });
    const startDow = getDay(monthS);
    const padding: (Date | null)[] = Array.from({ length: startDow }, () => null);
    return [...padding, ...days];
  }, [currentMonth]);

  function handleLogout() {
    localStorage.removeItem("portal_employee");
    localStorage.removeItem("portal_line_user_id");
    window.location.reload();
  }

  function handleNavigate(view: PortalView) {
    setActiveView(view);
    setDrawerOpen(false);
  }

  // 提示的狀態放在這層，選單關掉、切換畫面都還在。
  const [companyOpenFailed, setCompanyOpenFailed] = useState(false);

  function handleOpenCompanySystems() {
    setDrawerOpen(false);
    setCompanyOpenFailed(false);
    openCompanySystems(() => setCompanyOpenFailed(true));
  }

  const headerTitle = VIEW_TITLES[activeView];

  return (
    <div className="min-h-screen bg-juns-surface">
      <JunsHeader employee={employee} pageTitle={headerTitle} onMenuOpen={() => setDrawerOpen(true)} />
      <Watermark name={employee.name} code={employee.employeeCode} />

      {drawerOpen && (
        <SideMenuDrawer
          employee={employee}
          activeView={activeView}
          amendmentRemaining={amendmentRemaining}
          onNavigate={handleNavigate}
          onOpenCompanySystems={handleOpenCompanySystems}
          onClose={() => setDrawerOpen(false)}
          onLogout={handleLogout}
        />
      )}

      {companyOpenFailed && <CompanySystemsOpenHelp onClose={() => setCompanyOpenFailed(false)} />}

      {activeView === "home" && (
        <HomeView
          employee={employee}
          attendance={attendance}
          attendanceLoading={attendanceLoading}
          todayShifts={todayShifts}
          userPos={userPos}
          clockInResult={clockInResult}
          setClockInResult={setClockInResult}
          setUserPos={setUserPos}
          lineUserId={portalLineUserId}
          onOpenOnboarding={() => handleNavigate("onboarding")}
        />
      )}

      {activeView === "outing" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <OutingSection employee={employee} />
        </div>
      )}

      {activeView === "attendance" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-attendance-summary">
            <div className="p-4">
              {attendanceLoading ? (
                <div className="h-16 bg-slate-100 rounded-lg animate-pulse" />
              ) : !attendance || attendance.records.length === 0 ? (
                <p className="text-sm text-center text-slate-400 py-3">本月尚無出勤紀錄</p>
              ) : (
                <div>
                  <div className="grid grid-cols-4 gap-2 mb-4">
                    {[
                      { label: "出勤天數", value: attendance.total, warn: false },
                      { label: "遲到", value: attendance.late, warn: attendance.late > 0 },
                      { label: "早退", value: attendance.earlyLeave, warn: attendance.earlyLeave > 0 },
                      { label: "異常", value: attendance.anomaly, warn: attendance.anomaly > 0 },
                    ].map((item) => (
                      <div key={item.label} className="text-center p-2 rounded-lg border border-juns-border">
                        <div className={`text-lg font-bold font-mono ${item.warn ? "text-red-500" : "text-juns-navy"}`}>
                          {item.value}
                        </div>
                        <div className="text-[10px] text-slate-400">{item.label}</div>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2">
                    {attendance.records.map((r, idx) => {
                      const d = parseISO(r.date);
                      const tags: string[] = [];
                      if (r.isLate) tags.push("遲到");
                      if (r.isEarlyLeave) tags.push("早退");
                      if (r.hasAnomaly) tags.push("異常");
                      return (
                        <div key={idx} className="rounded-lg border border-juns-border overflow-hidden">
                          <div className="px-3 py-1.5 bg-slate-50 border-b border-juns-border flex items-center justify-between">
                            <span className="text-xs font-semibold text-juns-navy font-mono">
                              {format(d, "M月d日")}（{format(d, "EEE", { locale: zhTW })}）
                            </span>
                            {r.shiftInfo && (
                              <span className="text-[10px] text-slate-400">{r.shiftInfo}</span>
                            )}
                          </div>
                          <div className="divide-y divide-juns-border">
                            <div className="flex items-center gap-2.5 px-3 py-2">
                              <div className="w-2 h-2 rounded-full bg-green-500 shrink-0" />
                              <span className="text-[11px] text-slate-400 w-12">上班打卡</span>
                              {r.clockIn ? (
                                <span className="text-sm font-mono font-semibold text-green-700">{r.clockIn}</span>
                              ) : (
                                <span className="text-xs text-slate-300 italic">未打卡</span>
                              )}
                              {r.clockInAmended && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600" data-testid={`badge-amended-in-${idx}`}>補打卡通過</span>
                              )}
                              {r.isLate && (
                                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-500">遲到</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2.5 px-3 py-2">
                              <div className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                              <span className="text-[11px] text-slate-400 w-12">下班打卡</span>
                              {r.clockOut ? (
                                <span className="text-sm font-mono font-semibold text-blue-700">{r.clockOut}</span>
                              ) : (
                                <span className="text-xs text-slate-300 italic">未打卡</span>
                              )}
                              {r.clockOutAmended && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600" data-testid={`badge-amended-out-${idx}`}>補打卡通過</span>
                              )}
                              {r.isEarlyLeave && (
                                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-500">早退</span>
                              )}
                              {r.hasAnomaly && !r.isEarlyLeave && (
                                <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-500">異常</span>
                              )}
                            </div>
                            {tags.length === 0 && r.clockIn && r.clockOut && (
                              <div className="px-3 py-1 flex justify-end">
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-500/10 text-green-600">正常</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeView === "schedule" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
        {activeAnnouncements.length > 0 && (
          <div className="space-y-2 mb-3">
            {activeAnnouncements.map((ann) => (
              <div
                key={ann.id}
                className="bg-blue-50 border border-blue-100 rounded-lg p-3 cursor-pointer"
                onClick={() => setExpandedAnnouncementId(expandedAnnouncementId === ann.id ? null : ann.id)}
                data-testid={`announcement-card-${ann.id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-blue-800">{ann.title}</p>
                    {expandedAnnouncementId === ann.id && (
                      <p className="text-xs text-blue-700 mt-1 leading-relaxed whitespace-pre-wrap">{ann.content}</p>
                    )}
                  </div>
                  <span className="text-xs text-blue-400 shrink-0">
                    {format(parseISO(ann.publishedAt), "M/d")}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-juns-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-juns-teal" />
              <span className="text-sm font-semibold text-juns-navy">我的班表</span>
            </div>
            <button
              className="p-1.5 rounded-md hover:bg-slate-100 transition-colors"
              onClick={() => setViewMode(viewMode === "calendar" ? "list" : "calendar")}
              data-testid="button-toggle-view"
            >
              {viewMode === "calendar" ? <List className="h-4 w-4 text-slate-500" /> : <Calendar className="h-4 w-4 text-slate-500" />}
            </button>
          </div>

          <div className="p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <button className="p-1 rounded-md hover:bg-slate-100" onClick={prevMonth} data-testid="button-prev-month">
                <ChevronLeft className="h-4 w-4 text-slate-500" />
              </button>
              <span className="text-sm font-medium text-juns-navy font-mono" data-testid="text-current-month">
                {format(currentMonth, "yyyy年 M月", { locale: zhTW })}
              </span>
              <button className="p-1 rounded-md hover:bg-slate-100" onClick={nextMonth} data-testid="button-next-month">
                <ChevronRight className="h-4 w-4 text-slate-500" />
              </button>
            </div>

            {shiftsLoading ? (
              <div className="h-48 bg-slate-100 rounded-lg animate-pulse" />
            ) : viewMode === "calendar" ? (
              <div>
                <div className="grid grid-cols-7 gap-px mb-1">
                  {DAY_LABELS.map((d) => (
                    <div key={d} className="text-center text-[11px] font-medium text-slate-400 py-1">
                      {d}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {calendarDays.map((day, idx) => {
                    if (!day) return <div key={`pad-${idx}`} className="min-h-[64px]" />;
                    const dateStr = format(day, "yyyy-MM-dd");
                    const dayShifts = shiftsByDate.get(dateStr) || [];
                    const today = isToday(day);
                    const isSelected = selectedDateStr === dateStr;
                    const isWeekend = getDay(day) === 0 || getDay(day) === 6;
                    return (
                      <div
                        key={dateStr}
                        className={`min-h-[64px] p-0.5 rounded-md border transition-colors ${
                          today
                            ? "border-juns-teal bg-juns-teal/5"
                            : isSelected
                              ? "border-juns-teal/50 bg-sky-50"
                              : dayShifts.length > 0
                                ? "border-slate-200 bg-white cursor-pointer active:bg-slate-50"
                                : "border-slate-100"
                        }`}
                        onClick={() => {
                          if (dayShifts.length > 0) setSelectedDateStr(isSelected ? null : dateStr);
                        }}
                        data-testid={`cell-day-${dateStr}`}
                      >
                        <div className={`text-[11px] text-center font-medium mb-0.5 ${
                          today ? "font-bold text-juns-teal" :
                          isWeekend ? "text-red-400" : "text-slate-400"
                        }`}>
                          {format(day, "d")}
                        </div>
                        {dayShifts.map((s, i) => {
                          const rd = getRoleDisplay(s.assignedRole);
                          const roleAbbrev = ROLE_SHORT[s.assignedRole || ""] || "班";
                          const isLeave = isLeaveShift(s);
                          return (
                            <div key={i} className={`mb-0.5 rounded text-center py-0.5 px-0.5 ${rd.bgClass}`}>
                              <div className={`text-[10px] font-bold leading-tight ${rd.textClass}`}>{roleAbbrev}</div>
                              {!isLeave && (
                                <div className="text-[8px] text-slate-400 font-mono leading-tight">
                                  {s.startTime.slice(0, 5)}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>

                {/* 點擊日期後展開當日詳情 */}
                {selectedDateStr && (shiftsByDate.get(selectedDateStr) || []).length > 0 && (
                  <div className="mt-3 rounded-xl border border-juns-teal/20 bg-white overflow-hidden">
                    <div className="px-3 py-2 bg-juns-teal/5 border-b border-juns-teal/10 flex items-center justify-between">
                      <span className="text-sm font-semibold text-juns-navy">
                        {format(parseISO(selectedDateStr), "M月d日 (E)", { locale: zhTW })} 班次詳情
                      </span>
                      <button
                        onClick={() => setSelectedDateStr(null)}
                        className="p-1 rounded-md hover:bg-slate-100 transition-colors"
                        data-testid="button-close-day-detail"
                      >
                        <X className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    </div>
                    {(shiftsByDate.get(selectedDateStr) || []).map(s => {
                      const rd = getRoleDisplay(s.assignedRole);
                      const isLeave = isLeaveShift(s);
                      return (
                        <div key={s.id} className="px-3 py-2.5 flex items-center gap-3 border-b border-slate-50 last:border-0">
                          <div className="w-1.5 h-10 rounded-full shrink-0" style={{ backgroundColor: rd.color }} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-juns-navy">
                                {isLeave ? (s.assignedRole || "休假") : (s.venue?.shortName || "未知場館")}
                              </span>
                              {!isLeave && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${rd.badgeBg}`}>
                                  {s.assignedRole}
                                </span>
                              )}
                              {s.isDispatch && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-medium">派遣</span>
                              )}
                            </div>
                            {!isLeave && (
                              <div className="text-xs text-slate-400 font-mono mt-0.5">
                                {s.startTime.slice(0, 5)} – {s.endTime.slice(0, 5)}
                              </div>
                            )}
                            {s.notes && (
                              <div className="text-xs text-slate-500 mt-0.5 truncate">{s.notes}</div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 max-h-[400px] overflow-auto">
                {myShifts.length === 0 ? (
                  <p className="text-sm text-center text-slate-400 py-4">本月無排班</p>
                ) : (
                  myShifts
                    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
                    .map((s) => {
                      const d = parseISO(s.date);
                      const dayLabel = DAY_LABELS[getDay(d)];
                      const rd = getRoleDisplay(s.assignedRole);
                      const isLeave = isLeaveShift(s);
                      const hasCert = !!s.certificateImageUrl;
                      return (
                        <div key={s.id} className="space-y-1">
                          <div
                            className={`flex items-center gap-2.5 py-1.5 px-3 rounded-lg border border-juns-border ${
                              isToday(d) ? "border-juns-teal bg-juns-teal/5" : "bg-white"
                            }`}
                            data-testid={`shift-row-${s.id}`}
                          >
                            <div className="text-center min-w-[40px] shrink-0">
                              <div className="text-xs text-slate-500 font-mono leading-none">{format(d, "M/d")}</div>
                              <div className={`text-[11px] leading-none mt-0.5 ${dayLabel === "日" || dayLabel === "六" ? "text-red-400" : "text-slate-400"}`}>
                                ({dayLabel})
                              </div>
                            </div>
                            <div className={`w-0.5 h-6 rounded-full shrink-0`} style={{ backgroundColor: rd.color }} />
                            {isLeave ? (
                              <div className="flex-1 min-w-0 flex items-center gap-2 overflow-hidden">
                                <span className={`text-sm font-semibold shrink-0 ${rd.textClass}`}>{s.leaveType || s.assignedRole || "休假"}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-200 text-slate-600 shrink-0">休假</span>
                              </div>
                            ) : (
                              <div className="flex-1 min-w-0 flex items-center gap-1 overflow-hidden">
                                <span className="text-sm font-medium text-juns-navy shrink-0">{s.venue?.shortName || "未知"}</span>
                                <span className="text-slate-300 shrink-0">·</span>
                                <span className={`text-xs shrink-0 ${rd.textClass}`}>{rd.label}</span>
                                <span className="text-slate-300 shrink-0">·</span>
                                <span className="text-xs text-slate-400 font-mono truncate">
                                  {s.startTime.slice(0, 5)}-{s.endTime.slice(0, 5)}
                                </span>
                                {s.isDispatch && <span className="text-[10px] px-1 py-0.5 rounded bg-amber-500/10 text-amber-600 shrink-0 ml-1">派遣</span>}
                              </div>
                            )}
                            {!s._isDispatchRecord && hasCert ? (
                              <button
                                type="button"
                                className="shrink-0 h-8 w-8 rounded-md overflow-hidden border border-juns-border"
                                onClick={() => setCertPreviewShiftId(certPreviewShiftId === s.id ? null : s.id)}
                                data-testid={`button-view-cert-${s.id}`}
                                title="查看證明文件"
                              >
                                <img src={s.certificateImageUrl!} alt="證明" className="h-full w-full object-cover" />
                              </button>
                            ) : !s._isDispatchRecord ? (
                              <label
                                className="shrink-0 h-8 w-8 rounded-md border border-dashed border-slate-300 flex items-center justify-center cursor-pointer hover:bg-slate-50 transition-colors"
                                title="上傳證明文件"
                                data-testid={`label-upload-cert-${s.id}`}
                              >
                                <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  const img = new Image();
                                  const url = URL.createObjectURL(file);
                                  img.onload = () => {
                                    const MAX = 1024;
                                    const scale = Math.min(1, MAX / Math.max(img.width, img.height));
                                    const canvas = document.createElement("canvas");
                                    canvas.width = img.width * scale;
                                    canvas.height = img.height * scale;
                                    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
                                    uploadCertMutation.mutate({ shiftId: s.id, imageUrl: canvas.toDataURL("image/jpeg", 0.7) });
                                    URL.revokeObjectURL(url);
                                  };
                                  img.src = url;
                                  e.target.value = "";
                                }} />
                                <span className="text-slate-400 text-base leading-none">📎</span>
                              </label>
                            ) : null}
                          </div>
                          {certPreviewShiftId === s.id && hasCert && (
                            <div className="px-3 pb-1">
                              <div className="relative rounded-lg border border-juns-border overflow-hidden bg-slate-50">
                                <img src={s.certificateImageUrl!} alt="證明文件" className="w-full max-h-48 object-contain" />
                                <button
                                  type="button"
                                  className="absolute top-1 right-1 h-6 w-6 rounded-full bg-red-500 text-white text-xs flex items-center justify-center hover:bg-red-600 transition-colors"
                                  onClick={() => uploadCertMutation.mutate({ shiftId: s.id, imageUrl: null })}
                                  data-testid={`button-remove-cert-${s.id}`}
                                  title="移除證明文件"
                                >✕</button>
                              </div>
                            </div>
                          )}
                          {s.notes && (
                            <div className="mx-3 mb-1 pt-2 pb-2 border-t border-blue-100 flex items-start gap-1.5" data-testid={`shift-notes-${s.id}`}>
                              <span className="text-blue-400 text-xs mt-0.5">📋</span>
                              <p className="text-xs text-blue-700 leading-relaxed">{s.notes}</p>
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {activeView === "summer" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
            {/* Header */}
            <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
              <Sun className="h-4 w-4 text-juns-teal" />
              <span className="text-sm font-semibold text-juns-navy flex-1">暑假教練課表</span>
              {/* 視圖切換 */}
              <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                <button
                  onClick={() => setSummerViewMode("list")}
                  className={`p-1.5 rounded-md transition-colors ${summerViewMode === "list" ? "bg-white shadow-sm text-juns-teal" : "text-slate-400 hover:text-slate-600"}`}
                  title="條列式"
                  data-testid="btn-summer-view-list"
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => setSummerViewMode("calendar")}
                  className={`p-1.5 rounded-md transition-colors ${summerViewMode === "calendar" ? "bg-white shadow-sm text-juns-teal" : "text-slate-400 hover:text-slate-600"}`}
                  title="行事曆"
                  data-testid="btn-summer-view-calendar"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="p-4">
              {/* 週次選擇 */}
              <div className="flex items-center gap-2 mb-3">
                <label className="text-sm text-slate-500">選擇週次</label>
                <select
                  className="border border-juns-border rounded-md px-2 py-1 text-sm"
                  value={summerWeekNo}
                  onChange={(e) => setSummerWeekNo(Number(e.target.value))}
                  data-testid="select-summer-week"
                >
                  {Array.from({ length: 9 }, (_, i) => i + 1).map((w) => (
                    <option key={w} value={w}>第 {w} 週</option>
                  ))}
                </select>
                {summerScheduleData?.week?.label && (
                  <span className="text-xs text-slate-400">{summerScheduleData.week.label}</span>
                )}
              </div>

              {/* 載入中 / 錯誤 */}
              {summerLoading ? (
                <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
              ) : summerError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">
                  {(summerError as Error).message || "暑假班表讀取失敗"}
                </div>
              ) : summerViewMode === "list" ? (
                /* ── 條列式 ── */
                summerShifts.length === 0 ? (
                  <p className="text-sm text-center text-slate-400 py-3">這一週尚未排班</p>
                ) : (
                  <div className="space-y-2">
                    {summerShifts.map((s, idx) => (
                      <SummerShiftCard
                        key={s.id ?? `${s.date}-${s.startTime}-${idx}`}
                        date={s.date}
                        startTime={s.startTime}
                        endTime={s.endTime}
                        venueName={s.venueName}
                        role={s.role}
                        notes={s.notes}
                        idx={idx}
                      />
                    ))}
                  </div>
                )
              ) : (
                /* ── 行事曆式 ── */
                (() => {
                  const DAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];
                  // 從 API week 資料取得本週起始日（週一）；若無則用今天往前推算
                  const weekStart = summerScheduleData?.week?.startDate
                    ? parseISO(summerScheduleData.week.startDate)
                    : (() => {
                        const today = new Date();
                        const dow = today.getDay(); // 0=Sun
                        const diffToMon = dow === 0 ? -6 : 1 - dow;
                        return addDays(today, diffToMon);
                      })();
                  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

                  // 依日期分組
                  const byDate = new Map<string, typeof summerShifts>();
                  summerShifts.forEach((s) => {
                    const key = s.date; // "MM/DD" or "YYYY-MM-DD"
                    if (!byDate.has(key)) byDate.set(key, []);
                    byDate.get(key)!.push(s);
                  });

                  // 判斷某天是否有班（比對 "MM/DD" 格式）
                  const shiftsForDay = (d: Date) => {
                    const mmdd = format(d, "MM/dd").replace(/^0/, "").replace("/0", "/");
                    // 嘗試 MM/DD、M/D、YYYY-MM-DD 三種格式
                    const isoKey = format(d, "yyyy-MM-dd");
                    const mmddKey = format(d, "MM/dd");
                    const mdKey = `${d.getMonth() + 1}/${d.getDate()}`;
                    return byDate.get(mmddKey) ?? byDate.get(mdKey) ?? byDate.get(isoKey) ?? byDate.get(mmdd) ?? [];
                  };

                  const hasAnyShift = summerShifts.length > 0;

                  return (
                    <div>
                      {!hasAnyShift && (
                        <p className="text-sm text-center text-slate-400 py-3 mb-2">這一週尚未排班</p>
                      )}
                      {/* 7欄行事曆格線 */}
                      <div className="grid grid-cols-7 gap-px bg-slate-200 rounded-lg overflow-hidden border border-slate-200">
                        {days.map((d, i) => {
                          const shifts = shiftsForDay(d);
                          const isWeekend = i >= 5;
                          return (
                            <div
                              key={i}
                              className={`flex flex-col min-h-[80px] ${isWeekend ? "bg-slate-50" : "bg-white"}`}
                              data-testid={`cal-day-${i}`}
                            >
                              {/* 日期標頭 */}
                              <div className={`text-center py-1 border-b border-slate-100 ${isWeekend ? "bg-slate-100" : "bg-slate-50"}`}>
                                <div className={`text-[10px] font-semibold ${isWeekend ? "text-slate-400" : "text-juns-navy"}`}>
                                  {DAY_LABELS[i]}
                                </div>
                                <div className={`text-[11px] font-bold ${shifts.length > 0 ? "text-juns-teal" : isWeekend ? "text-slate-400" : "text-slate-600"}`}>
                                  {format(d, "d")}
                                </div>
                              </div>
                              {/* 班次 */}
                              <div className="flex-1 p-0.5 space-y-0.5">
                                {shifts.map((s, si) => (
                                  <div
                                    key={si}
                                    className="rounded bg-teal-50 border border-teal-200 px-0.5 py-0.5"
                                    title={`${s.startTime}-${s.endTime} ${s.venueName}${s.notes ? `\n${s.notes}` : ""}`}
                                  >
                                    <div className="text-[9px] font-bold text-teal-700 leading-tight truncate">{s.startTime}</div>
                                    <div className="text-[8px] text-teal-600 leading-tight truncate">{s.venueName.replace(/（.*?）/g, "").replace(/[（(].*?[）)]/g, "")}</div>
                                    {s.notes && <div className="w-1 h-1 rounded-full bg-amber-400 mt-0.5 ml-auto" />}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {/* 圖例 */}
                      {hasAnyShift && (
                        <div className="flex items-center gap-3 mt-2 px-1">
                          <div className="flex items-center gap-1">
                            <div className="w-3 h-3 rounded bg-teal-50 border border-teal-200" />
                            <span className="text-[10px] text-slate-500">有班</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <div className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            <span className="text-[10px] text-slate-500">有備註</span>
                          </div>
                          <span className="text-[10px] text-slate-400 ml-auto">長按可看詳情</span>
                        </div>
                      )}
                      {/* 行事曆下方仍顯示有班日的詳細資料 */}
                      {hasAnyShift && (
                        <div className="mt-3 space-y-1.5">
                          <p className="text-[11px] font-semibold text-slate-500 mb-1">本週班次詳情</p>
                          {summerShifts.map((s, idx) => (
                            <div key={idx} className="flex items-start gap-2 text-xs border border-slate-100 rounded-lg px-2.5 py-1.5 bg-slate-50">
                              <div className="text-juns-navy font-semibold w-10 shrink-0">{s.date}</div>
                              <div className="text-slate-500 w-20 shrink-0">{s.startTime}–{s.endTime}</div>
                              <div className="flex-1 truncate text-slate-600">{s.venueName}</div>
                              {s.notes && <div className="text-[10px] text-blue-600 shrink-0 max-w-[60px] truncate">{s.notes}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {activeView === "summer-avail" && (
        <div className="max-w-lg mx-auto p-4 pb-8 space-y-3">
          <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-juns-teal" />
              <span className="text-sm font-semibold text-juns-navy">暑假可排班時段填報</span>
            </div>
            <div className="p-4 space-y-4">
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1.5">填報週次</label>
                <select
                  className="w-full border border-juns-border rounded-lg px-3 py-2 text-sm bg-white"
                  value={summerAvailWeekNo}
                  onChange={(e) => setSummerAvailWeekNo(Number(e.target.value))}
                  data-testid="select-summer-avail-week"
                >
                  {SUMMER_AVAIL_WEEKS.map((w) => (
                    <option key={w.no} value={w.no}>{w.label}</option>
                  ))}
                </select>
              </div>

              {saLoading ? (
                <div className="space-y-2">
                  <div className="h-8 bg-slate-100 rounded animate-pulse" />
                  <div className="h-8 bg-slate-100 rounded animate-pulse" />
                </div>
              ) : (
                <>
                  <div>
                    <label className="text-xs font-medium text-slate-500 block mb-2">可支援館別</label>
                    <div className="flex flex-wrap gap-2">
                      {["新北高中", "三重商工", "三民高中", "全部"].map((v) => (
                        <label key={v} className="flex items-center gap-1.5 cursor-pointer" data-testid={`check-venue-${v}`}>
                          <input
                            type="checkbox"
                            className="rounded border-juns-border text-juns-teal"
                            checked={saVenues.includes(v)}
                            onChange={(e) => setSaVenues((prev) =>
                              e.target.checked ? [...prev.filter((x) => x !== "全部"), v] : prev.filter((x) => x !== v)
                            )}
                          />
                          <span className="text-sm text-slate-700">{v}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="border border-juns-border rounded-lg p-3 space-y-3">
                    <p className="text-xs font-semibold text-juns-navy">平日可排班時段</p>
                    <div>
                      <label className="text-xs text-slate-500 block mb-1.5">可排班星期</label>
                      <div className="flex gap-1.5 flex-wrap">
                        {[["一", 1], ["二", 2], ["三", 3], ["四", 4], ["五", 5]].map(([lbl, val]) => (
                          <label key={val} className="flex items-center gap-1 cursor-pointer" data-testid={`check-weekday-${val}`}>
                            <input
                              type="checkbox"
                              className="rounded border-juns-border text-juns-teal"
                              checked={saWeekdays.includes(val as number)}
                              onChange={(e) => setSaWeekdays((prev) =>
                                e.target.checked ? [...prev, val as number].sort() : prev.filter((x) => x !== val)
                              )}
                            />
                            <span className="text-sm text-slate-700">週{lbl}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2">
                      {saWdSlots.map((slot, i) => {
                        const SA_HOURS = Array.from({ length: 17 }, (_, k) => String(k + 6).padStart(2, "0"));
                        const SA_MINS = ["00", "15", "30", "45"];
                        const [sh, sm] = slot.s ? slot.s.split(":") : ["07", "30"];
                        const [eh, em] = slot.e ? slot.e.split(":") : ["12", "00"];
                        return (
                          <div key={i} className="flex items-center gap-2 flex-wrap">
                            <div className="flex items-center border border-juns-border rounded-md bg-white">
                              <select value={sh} onChange={(e) => setSaWdSlots((prev) => prev.map((s, j) => j === i ? { ...s, s: `${e.target.value}:${sm}` } : s))}
                                className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-wd-start-${i}-h`}>
                                {SA_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
                              </select>
                              <span className="text-sm text-slate-400">:</span>
                              <select value={sm} onChange={(e) => setSaWdSlots((prev) => prev.map((s, j) => j === i ? { ...s, s: `${sh}:${e.target.value}` } : s))}
                                className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-wd-start-${i}-m`}>
                                {SA_MINS.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
                              </select>
                            </div>
                            <span className="text-xs text-slate-400">至</span>
                            <div className="flex items-center border border-juns-border rounded-md bg-white">
                              <select value={eh} onChange={(e) => setSaWdSlots((prev) => prev.map((s, j) => j === i ? { ...s, e: `${e.target.value}:${em}` } : s))}
                                className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-wd-end-${i}-h`}>
                                {SA_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
                              </select>
                              <span className="text-sm text-slate-400">:</span>
                              <select value={em} onChange={(e) => setSaWdSlots((prev) => prev.map((s, j) => j === i ? { ...s, e: `${eh}:${e.target.value}` } : s))}
                                className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-wd-end-${i}-m`}>
                                {SA_MINS.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
                              </select>
                            </div>
                            {saWdSlots.length > 1 && (
                              <button onClick={() => setSaWdSlots((prev) => prev.filter((_, j) => j !== i))}
                                className="h-8 w-8 flex items-center justify-center rounded-md border border-red-200 text-red-500 hover:bg-red-50" data-testid={`button-remove-wd-${i}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <button onClick={() => setSaWdSlots((prev) => [...prev, { s: "07:30", e: "12:00" }])}
                        className="text-xs text-juns-teal hover:underline" data-testid="button-add-wd-slot">＋ 新增平日時段</button>
                    </div>
                  </div>

                  <div className="border border-juns-border rounded-lg p-3 space-y-3">
                    <p className="text-xs font-semibold text-juns-navy">假日可排班時段</p>
                    <div>
                      <label className="text-xs text-slate-500 block mb-1.5">週六</label>
                      <div className="space-y-2">
                        {saSatSlots.map((slot, i) => {
                          const SA_HOURS = Array.from({ length: 17 }, (_, k) => String(k + 6).padStart(2, "0"));
                          const SA_MINS = ["00", "15", "30", "45"];
                          const [sh, sm] = slot.s ? slot.s.split(":") : ["09", "00"];
                          const [eh, em] = slot.e ? slot.e.split(":") : ["12", "00"];
                          return (
                            <div key={i} className="flex items-center gap-2 flex-wrap">
                              <div className="flex items-center border border-juns-border rounded-md bg-white">
                                <select value={sh} onChange={(e) => setSaSatSlots((prev) => prev.map((s, j) => j === i ? { ...s, s: `${e.target.value}:${sm}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sat-start-${i}-h`}>
                                  {SA_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
                                </select>
                                <span className="text-sm text-slate-400">:</span>
                                <select value={sm} onChange={(e) => setSaSatSlots((prev) => prev.map((s, j) => j === i ? { ...s, s: `${sh}:${e.target.value}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sat-start-${i}-m`}>
                                  {SA_MINS.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
                                </select>
                              </div>
                              <span className="text-xs text-slate-400">至</span>
                              <div className="flex items-center border border-juns-border rounded-md bg-white">
                                <select value={eh} onChange={(e) => setSaSatSlots((prev) => prev.map((s, j) => j === i ? { ...s, e: `${e.target.value}:${em}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sat-end-${i}-h`}>
                                  {SA_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
                                </select>
                                <span className="text-sm text-slate-400">:</span>
                                <select value={em} onChange={(e) => setSaSatSlots((prev) => prev.map((s, j) => j === i ? { ...s, e: `${eh}:${e.target.value}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sat-end-${i}-m`}>
                                  {SA_MINS.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
                                </select>
                              </div>
                              <button onClick={() => setSaSatSlots((prev) => prev.filter((_, j) => j !== i))}
                                className="h-8 w-8 flex items-center justify-center rounded-md border border-red-200 text-red-500 hover:bg-red-50" data-testid={`button-remove-sat-${i}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                        <button onClick={() => setSaSatSlots((prev) => [...prev, { s: "09:00", e: "12:00" }])}
                          className="text-xs text-juns-teal hover:underline" data-testid="button-add-sat-slot">＋ 新增週六時段</button>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs text-slate-500 block mb-1.5">週日</label>
                      <div className="space-y-2">
                        {saSunSlots.map((slot, i) => {
                          const SA_HOURS = Array.from({ length: 17 }, (_, k) => String(k + 6).padStart(2, "0"));
                          const SA_MINS = ["00", "15", "30", "45"];
                          const [sh, sm] = slot.s ? slot.s.split(":") : ["09", "00"];
                          const [eh, em] = slot.e ? slot.e.split(":") : ["12", "00"];
                          return (
                            <div key={i} className="flex items-center gap-2 flex-wrap">
                              <div className="flex items-center border border-juns-border rounded-md bg-white">
                                <select value={sh} onChange={(e) => setSaSunSlots((prev) => prev.map((s, j) => j === i ? { ...s, s: `${e.target.value}:${sm}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sun-start-${i}-h`}>
                                  {SA_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
                                </select>
                                <span className="text-sm text-slate-400">:</span>
                                <select value={sm} onChange={(e) => setSaSunSlots((prev) => prev.map((s, j) => j === i ? { ...s, s: `${sh}:${e.target.value}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sun-start-${i}-m`}>
                                  {SA_MINS.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
                                </select>
                              </div>
                              <span className="text-xs text-slate-400">至</span>
                              <div className="flex items-center border border-juns-border rounded-md bg-white">
                                <select value={eh} onChange={(e) => setSaSunSlots((prev) => prev.map((s, j) => j === i ? { ...s, e: `${e.target.value}:${em}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sun-end-${i}-h`}>
                                  {SA_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
                                </select>
                                <span className="text-sm text-slate-400">:</span>
                                <select value={em} onChange={(e) => setSaSunSlots((prev) => prev.map((s, j) => j === i ? { ...s, e: `${eh}:${e.target.value}` } : s))}
                                  className="py-2 px-2 text-sm bg-white text-slate-800" data-testid={`input-sun-end-${i}-m`}>
                                  {SA_MINS.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
                                </select>
                              </div>
                              <button onClick={() => setSaSunSlots((prev) => prev.filter((_, j) => j !== i))}
                                className="h-8 w-8 flex items-center justify-center rounded-md border border-red-200 text-red-500 hover:bg-red-50" data-testid={`button-remove-sun-${i}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                        <button onClick={() => setSaSunSlots((prev) => [...prev, { s: "09:00", e: "12:00" }])}
                          className="text-xs text-juns-teal hover:underline" data-testid="button-add-sun-slot">＋ 新增週日時段</button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-500 block mb-1.5">備註（可教課程、限制等）</label>
                    <textarea
                      className="w-full border border-juns-border rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-juns-teal/30"
                      rows={3}
                      placeholder="例：可教游泳、幼幼班；晚上較方便..."
                      value={saNotes}
                      onChange={(e) => setSaNotes(e.target.value)}
                      data-testid="input-sa-notes"
                    />
                  </div>

                  {summerAvailRecord && (
                    <div className="flex items-center gap-1.5 text-xs text-juns-green bg-juns-green/10 rounded-lg px-3 py-2">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      已有填報記錄，送出後將覆蓋更新
                    </div>
                  )}

                  <button
                    onClick={() => saveSummerAvailMutation.mutate()}
                    disabled={saveSummerAvailMutation.isPending}
                    className="w-full h-11 rounded-xl bg-juns-teal text-white text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all disabled:opacity-50"
                    data-testid="button-save-summer-avail"
                  >
                    {saveSummerAvailMutation.isPending ? (
                      <><Loader2 className="h-4 w-4 animate-spin" />儲存中...</>
                    ) : (
                      <><Send className="h-4 w-4" />送出填報</>
                    )}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {activeView === "coworkers" && (
        <div className="max-w-lg mx-auto p-4 pb-8 space-y-3">
          <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
              <Users className="h-4 w-4 text-juns-teal" />
              <span className="text-sm font-semibold text-juns-navy">工作夥伴</span>
              <span className="text-[11px] text-slate-400 ml-auto">未來 7 天</span>
            </div>
            <div className="p-4">
              {coworkersLoading ? (
                <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
              ) : upcomingCoworkers.reduce((n, d) => n + d.coworkers.length, 0) === 0 ? (
                <p className="text-sm text-center text-slate-400 py-4">未來 7 天無同班夥伴</p>
              ) : (
                <div className="space-y-5">
                  {upcomingCoworkers.map((day) => {
                    const roleGroups = new Map<string, typeof day.coworkers>();
                    day.coworkers.forEach((cw) => {
                      const rawRole = cw.role || "其他";
                      const key = rawRole === "守望" ? "救生" : rawRole;
                      if (!roleGroups.has(key)) roleGroups.set(key, []);
                      roleGroups.get(key)!.push(cw);
                    });

                    return (
                      <div key={day.date} data-testid={`coworker-day-${day.date}`}>
                        <div className="flex items-center gap-2 mb-2 pb-2 border-b border-juns-border/60">
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-juns-teal/10 text-juns-teal font-semibold">
                            {day.relativeLabel}
                          </span>
                          <span className="text-xs text-slate-500">{day.date.slice(5)} {day.dayLabel}</span>
                          {day.myShift && (
                            <span className="text-[11px] px-2 py-0.5 rounded-md border border-juns-border text-slate-500 bg-slate-50 ml-auto">
                              <MapPin className="h-2.5 w-2.5 inline mr-0.5" />
                              {day.myShift.venueName || "未知"} · {day.myShift.startTime}-{day.myShift.endTime}
                            </span>
                          )}
                        </div>
                        {day.coworkers.length === 0 ? (
                          <p className="text-xs text-slate-400 pl-2">當日僅你一人在此場館</p>
                        ) : (
                          <div className="space-y-3">
                            {Array.from(roleGroups.entries()).map(([roleName, members]) => {
                              const rd = getRoleDisplay(roleName);
                              return (
                                <div key={roleName} className={`rounded-lg border-l-2 ${rd.borderClass} pl-3`}>
                                  <div className="flex items-center gap-1.5 mb-1.5">
                                    <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: rd.color }} />
                                    <span className={`text-[11px] font-semibold ${rd.textClass}`}>
                                      {rd.label}
                                    </span>
                                    <span className="text-[10px] text-slate-400">({members.length}人)</span>
                                  </div>
                                  <div className="space-y-1">
                                    {members.map((cw) => (
                                      <div
                                        key={`${day.date}-${cw.employeeId}`}
                                        className="flex items-center justify-between gap-2 py-1"
                                        data-testid={`coworker-row-${day.date}-${cw.employeeId}`}
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <span className="text-sm text-juns-navy truncate">{cw.name}</span>
                                          {cw.isDispatch && (
                                            <span className="text-[10px] px-1 py-0.5 rounded bg-amber-500/10 text-amber-600 shrink-0">派遣</span>
                                          )}
                                          {cw.shiftTime && (
                                            <span className="text-[10px] text-slate-400 font-mono shrink-0">{cw.shiftTime}</span>
                                          )}
                                        </div>
                                        {cw.phone && (
                                          <a href={`tel:${cw.phone}`} className="shrink-0" data-testid={`button-call-${day.date}-${cw.employeeId}`}>
                                            <div className="p-1.5 rounded-md hover:bg-juns-green/10 transition-colors">
                                              <Phone className="h-4 w-4 text-juns-green" />
                                            </div>
                                          </a>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeView === "amendment" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <ClockAmendmentSection employee={employee} />
        </div>
      )}

      {activeView === "overtime" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <OvertimeRequestSection employee={employee} />
        </div>
      )}

      {activeView === "leave" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <LeaveRequestSection employee={employee} />
        </div>
      )}

      {activeView === "sop" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
          <EmployeeSopSection />
        </div>
      )}

      {activeView === "availability" && (
        <div className="max-w-lg mx-auto p-4 pb-8 space-y-3">
          {availWindow ? (
            <div className={`rounded-xl border px-4 py-3 text-sm ${isAvailWindowOpen ? "border-green-200 bg-green-50 text-green-800" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
              {(() => {
                const wins: AvailWindowEntry[] = availWindow.windows ??
                  (availWindow.openFrom ? [{ openFrom: availWindow.openFrom, openUntil: availWindow.openUntil! }] : []);
                const validWins = wins.filter(w => w.openFrom && w.openUntil);
                return isAvailWindowOpen ? (
                  <>
                    <p className="font-semibold">目前開放填寫</p>
                    <p className="text-xs mt-0.5">填寫月份：{availWindow.targetYearMonth}</p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold">目前不開放填寫</p>
                    {validWins.map((w, i) => (
                      <p key={i} className="text-xs mt-0.5">
                        {validWins.length > 1 ? `第${i + 1}段` : "開放期間"}：{w.openFrom} ～ {w.openUntil}
                      </p>
                    ))}
                  </>
                );
              })()}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-400">
              管理員尚未設定意願填寫時間
            </div>
          )}

          <div className="border border-juns-border rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-juns-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-juns-teal" />
                <span className="text-sm font-semibold text-juns-navy">排班意願</span>
              </div>
              <div className="flex items-center gap-1">
                <button className="p-1 rounded hover:bg-slate-100" onClick={() => {
                  const [y, m] = availMonth.split("-").map(Number);
                  setAvailMonth(format(new Date(y, m - 2, 1), "yyyy-MM"));
                }} data-testid="button-avail-prev-month"><ChevronLeft className="h-4 w-4 text-slate-500" /></button>
                <span className="text-xs font-mono text-juns-navy font-medium" data-testid="text-avail-month">{availMonth}</span>
                <button className="p-1 rounded hover:bg-slate-100" onClick={() => {
                  const [y, m] = availMonth.split("-").map(Number);
                  setAvailMonth(format(new Date(y, m, 1), "yyyy-MM"));
                }} data-testid="button-avail-next-month"><ChevronRight className="h-4 w-4 text-slate-500" /></button>
              </div>
            </div>

            <div className="p-3">
              {availLoading ? (
                <div className="h-48 bg-slate-100 rounded-lg animate-pulse" />
              ) : (
                <>
                  <div className="grid grid-cols-7 gap-px mb-1">
                    {DAY_LABELS.map(d => (
                      <div key={d} className="text-center text-[11px] font-medium text-slate-400 py-1">{d}</div>
                    ))}
                  </div>

                  {employee.employmentType === "full_time" ? (() => {
                    return (
                    <>
                      <div className="mb-2 text-[11px] text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                        <div>點擊日期選擇假別（<span className="font-semibold text-orange-600">特休</span> / <span className="font-semibold text-blue-600">事假</span> / <span className="font-semibold text-slate-600">休假</span>），點擊已選日期可修改或取消</div>
                      </div>
                      <div className="grid grid-cols-7 gap-px">
                        {availCalendarDays.map((d, idx) => {
                          if (!d) return <div key={`pad-${idx}`} />;
                          const dateStr = format(d, "yyyy-MM-dd");
                          const slots = availByDate.get(dateStr) || [];
                          const offReq = slots.find(s => s.entryType === "off_request");
                          const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                          const isPast = dateStr < format(new Date(), "yyyy-MM-dd");
                          const isHoliday = holidaySet.has(dateStr);
                          const leaveColor = offReq?.note === "特休" ? "orange" : offReq?.note === "休假" ? "slate" : "blue";
                          const isSelected = leaveTypeSheet === dateStr;
                          return (
                            <div key={dateStr}
                              className={`min-h-[52px] rounded-md p-1 border transition-all ${
                                isHoliday ? "border-red-300 bg-red-50 cursor-not-allowed opacity-70" :
                                isSelected ? "border-juns-navy bg-juns-navy/10 ring-2 ring-juns-navy/30 cursor-pointer" :
                                offReq ? (
                                  leaveColor === "orange" ? "border-orange-300 bg-orange-50 cursor-pointer" :
                                  leaveColor === "slate" ? "border-slate-300 bg-slate-100 cursor-pointer" :
                                  "border-blue-300 bg-blue-50 cursor-pointer"
                                ) :
                                isWeekend ? "border-slate-200 bg-amber-50/40 cursor-pointer" :
                                "border-slate-100 bg-white hover:border-slate-300 cursor-pointer"
                              } ${isPast ? "opacity-40 pointer-events-none" : ""}`}
                              onClick={() => {
                                if (!isAvailWindowOpen || isPast || isHoliday) return;
                                setLeaveTypeSheet(prev => prev === dateStr ? null : dateStr);
                              }}
                              data-testid={`avail-day-${dateStr}`}
                            >
                              <div className={`text-[11px] font-mono ${isHoliday ? "text-red-500 font-semibold" : isWeekend ? "text-amber-600" : offReq ? (leaveColor === "orange" ? "text-orange-600 font-semibold" : leaveColor === "slate" ? "text-slate-600 font-semibold" : "text-blue-600 font-semibold") : "text-juns-navy"}`}>{d.getDate()}</div>
                              {isHoliday && <div className="rounded text-[9px] leading-tight px-0.5 py-px font-bold text-center mt-0.5 bg-red-100 text-red-600">休館</div>}
                              {offReq && !isHoliday && (
                                <div className={`rounded text-[9px] leading-tight px-0.5 py-px font-bold text-center mt-0.5 ${leaveColor === "orange" ? "bg-orange-100 text-orange-700" : leaveColor === "slate" ? "bg-slate-200 text-slate-700" : "bg-blue-100 text-blue-700"}`}>
                                  {offReq.note || "休"}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {leaveTypeSheet && isAvailWindowOpen && (() => {
                        const sheetOffReq = (availByDate.get(leaveTypeSheet) || []).find(s => s.entryType === "off_request");
                        return (
                          <div className="mt-3 border border-slate-200 rounded-xl bg-white p-4 shadow-sm space-y-3" data-testid="card-leave-type">
                            <div className="text-xs font-semibold text-slate-700">
                              {leaveTypeSheet} — {sheetOffReq ? "修改或取消假別" : "請選擇假別"}
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                              {(["特休", "事假", "休假"] as const).map(lt => {
                                const isCurrent = sheetOffReq?.note === lt;
                                return (
                                  <button key={lt}
                                    className={`h-11 rounded-xl text-sm font-semibold active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 ${
                                      lt === "特休"
                                        ? isCurrent ? "bg-orange-600 ring-2 ring-orange-400 text-white" : "bg-orange-500 hover:bg-orange-600 text-white"
                                        : lt === "事假"
                                        ? isCurrent ? "bg-blue-600 ring-2 ring-blue-400 text-white" : "bg-blue-500 hover:bg-blue-600 text-white"
                                        : isCurrent ? "bg-slate-600 ring-2 ring-slate-400 text-white" : "bg-slate-500 hover:bg-slate-600 text-white"
                                    }`}
                                    disabled={addAvailMutation.isPending || deleteAvailMutation.isPending}
                                    onClick={() => {
                                      if (isCurrent) { setLeaveTypeSheet(null); return; }
                                      // Capture now — setLeaveTypeSheet(null) below runs before the async callbacks.
                                      const targetDate = leaveTypeSheet;
                                      const originalNote = sheetOffReq?.note ?? null;
                                      // Switching type requires delete-then-add (server rejects same-day duplicates).
                                      // If the replacement add is rejected (e.g. 事假 已達年度上限), restore the
                                      // original entry so the day is never left blank.
                                      const doAdd = () => addAvailMutation.mutate(
                                        { date: targetDate, entryType: "off_request", note: lt },
                                        originalNote ? {
                                          onError: () => addAvailMutation.mutate({ date: targetDate, entryType: "off_request", note: originalNote }),
                                        } : undefined
                                      );
                                      if (sheetOffReq) {
                                        fetch(`/api/portal/availability/${sheetOffReq.id}`, {
                                          method: "DELETE",
                                          headers: { "x-line-user-id": portalLineUserId },
                                          credentials: "include",
                                        }).then(r => {
                                          if (r.ok) { doAdd(); } else { r.text().then(msg => toast({ title: msg || "刪除失敗", variant: "destructive" })); }
                                        }).catch(() => toast({ title: "刪除失敗", variant: "destructive" }));
                                      } else {
                                        doAdd();
                                      }
                                      setLeaveTypeSheet(null);
                                    }}
                                    data-testid={`button-leave-type-${lt}`}
                                  >
                                    {(addAvailMutation.isPending || deleteAvailMutation.isPending) ? <Loader2 className="h-4 w-4 animate-spin" /> : (
                                      <>
                                        <span>{lt}</span>
                                        {lt === "事假" ? <span className="text-[9px] font-normal opacity-80">每年上限14天</span> : null}
                                      </>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                            {sheetOffReq && (
                              <button
                                className="w-full h-10 rounded-xl text-sm font-semibold text-red-600 border border-red-200 bg-red-50 hover:bg-red-100 active:scale-[0.97] transition-all disabled:opacity-40"
                                disabled={deleteAvailMutation.isPending}
                                onClick={() => { deleteAvailMutation.mutate(sheetOffReq.id); setLeaveTypeSheet(null); }}
                                data-testid="button-leave-type-delete"
                              >
                                {deleteAvailMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "取消此假別"}
                              </button>
                            )}
                            <button className="w-full text-xs text-slate-400 hover:text-slate-600 transition-colors" onClick={() => setLeaveTypeSheet(null)} data-testid="button-leave-type-cancel">取消</button>
                          </div>
                        );
                      })()}

                      {!isAvailWindowOpen && (
                        <p className="text-center text-xs text-slate-400 mt-3">目前不在開放填寫期間，僅可查看已填意願</p>
                      )}
                    </>
                    );
                  })() : (
                    <>
                      <div className="mb-2 text-[11px] text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100 space-y-0.5">
                        {copySourceDate ? (
                          <div>點擊空白日期選取要複製的目標，再按「確認複製」</div>
                        ) : (
                          <>
                            <div>點擊日期選擇<span className="font-semibold text-purple-600 mx-1">可上班時段</span>，填好後可點<span className="font-semibold text-indigo-600 mx-1">複製</span>套用到其他日期</div>
                            {regionHours && (
                              <div className="text-slate-400">場館開放時間：<span className="font-semibold text-slate-600">{regionHours.openTime.slice(0,5)}–{regionHours.closeTime.slice(0,5)}</span>，請在此範圍內選擇</div>
                            )}
                          </>
                        )}
                      </div>
                      <div className="grid grid-cols-7 gap-px">
                        {availCalendarDays.map((d, idx) => {
                          if (!d) return <div key={`pad-${idx}`} />;
                          const dateStr = format(d, "yyyy-MM-dd");
                          const slots = availByDate.get(dateStr) || [];
                          const isSelected = addAvailDate === dateStr;
                          const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                          const isPast = dateStr < format(new Date(), "yyyy-MM-dd");
                          const isHoliday = holidaySet.has(dateStr);
                          const isCopySource = copySourceDate === dateStr;
                          const isCopyTarget = copyTargetDates.has(dateStr);
                          const isCopyable = copySourceDate !== null && !isPast && !isHoliday && slots.length === 0 && !isCopySource;
                          return (
                            <div key={dateStr}
                              className={`rounded-md p-1 border transition-all flex flex-col ${
                                copySourceDate ? "min-h-[64px]" : "min-h-[52px]"
                              } ${
                                isHoliday ? "border-red-300 bg-red-50 cursor-not-allowed opacity-70" :
                                isCopySource ? "border-indigo-400 bg-indigo-50 cursor-default ring-2 ring-indigo-300" :
                                isCopyTarget ? "border-teal-400 bg-teal-50 cursor-pointer" :
                                isCopyable ? "border-slate-300 bg-slate-50 hover:border-teal-400 hover:bg-teal-50/50 cursor-pointer" :
                                copySourceDate ? "border-slate-100 bg-white opacity-30 cursor-not-allowed" :
                                isSelected ? "border-purple-400 bg-purple-50 cursor-pointer" :
                                slots.length > 0 ? "border-purple-200 bg-purple-50/60 cursor-pointer" :
                                isWeekend ? "border-slate-200 bg-amber-50/40 cursor-pointer" :
                                "border-slate-100 bg-white hover:border-slate-300 cursor-pointer"
                              } ${isPast && !copySourceDate ? "opacity-50" : ""}`}
                              onClick={() => {
                                if (copySourceDate) {
                                  if (!isCopyable && !isCopyTarget) return;
                                  setCopyTargetDates(prev => {
                                    const next = new Set(prev);
                                    if (next.has(dateStr)) next.delete(dateStr); else next.add(dateStr);
                                    return next;
                                  });
                                  return;
                                }
                                if (!isAvailWindowOpen || isPast || isHoliday) return;
                                setAddAvailDate(isSelected ? null : dateStr);
                                setAddAvailStart(regionHours?.openTime?.slice(0,5) ?? "08:00");
                                setAddAvailEnd(regionHours?.closeTime?.slice(0,5) ?? "17:00");
                              }}
                              data-testid={`avail-day-${dateStr}`}
                            >
                              <div className={`text-[11px] font-mono ${isHoliday ? "text-red-500 font-semibold" : isWeekend ? "text-amber-600" : isCopySource ? "text-indigo-600 font-semibold" : "text-juns-navy"}`}>{d.getDate()}</div>
                              {isHoliday && <div className="rounded text-[9px] leading-tight px-0.5 py-px font-bold text-center bg-red-100 text-red-600">休館</div>}
                              {isCopyTarget && (
                                <div className="flex-1 flex items-center justify-center">
                                  <span className="text-lg leading-none text-teal-500">✓</span>
                                </div>
                              )}
                              {isCopyable && !isCopyTarget && (
                                <div className="flex-1 flex items-center justify-center">
                                  <span className="text-base leading-none text-slate-300">+</span>
                                </div>
                              )}
                              {!copySourceDate && slots.map(s => {
                                const slotLocked = isAvailLocked(s.createdAt);
                                const isAnytime = s.note === "都可以" && !s.startTime;
                                return (
                                <div key={s.id} className={`rounded text-[9px] leading-tight px-0.5 py-px mb-0.5 flex items-center justify-between gap-0.5 ${isAnytime ? "bg-teal-100 text-teal-700" : "bg-purple-100 text-purple-700"}`}>
                                  <span className="truncate">{isAnytime ? "都可以" : `${s.startTime ? s.startTime.slice(0, 5) : ""}–${s.endTime ? s.endTime.slice(0, 5) : ""}`}</span>
                                  {isAvailWindowOpen && (
                                    slotLocked ? (
                                      <span className="text-slate-400 shrink-0"><Lock className="h-2.5 w-2.5" /></span>
                                    ) : (
                                      <button onClick={e => { e.stopPropagation(); deleteAvailMutation.mutate(s.id); }}
                                        className="text-purple-400 hover:text-red-500 transition-colors shrink-0"
                                        data-testid={`button-delete-avail-${s.id}`}>
                                        <X className="h-2.5 w-2.5" />
                                      </button>
                                    )
                                  )}
                                </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>

                      {copySourceDate && (() => {
                        const allEmptyDates = availCalendarDays.filter(d => {
                          if (!d) return false;
                          const ds = format(d, "yyyy-MM-dd");
                          const today = format(new Date(), "yyyy-MM-dd");
                          return ds !== copySourceDate && ds >= today && !holidaySet.has(ds) && (availByDate.get(ds) || []).length === 0;
                        }).map(d => format(d!, "yyyy-MM-dd"));
                        const allSelected = allEmptyDates.length > 0 && allEmptyDates.every(ds => copyTargetDates.has(ds));
                        return (
                          <div className="mt-3 border border-indigo-200 rounded-xl bg-indigo-50/50 p-3 space-y-2" data-testid="card-copy-avail">
                            <div className="text-xs font-semibold text-indigo-700">
                              複製 {copySourceDate} 的時段 → 已選 <span className="text-base">{copyTargetDates.size}</span> 個日期
                            </div>
                            <button
                              className="w-full h-9 rounded-lg border border-indigo-200 bg-white text-indigo-600 text-sm font-medium active:scale-[0.98] transition-all"
                              onClick={() => {
                                if (allSelected) {
                                  setCopyTargetDates(new Set());
                                } else {
                                  setCopyTargetDates(new Set(allEmptyDates));
                                }
                              }}
                              data-testid="button-select-all-copy"
                            >
                              {allSelected ? "取消全選" : "全選空白日"}
                            </button>
                            <div className="flex gap-2">
                              <button
                                className="flex-1 h-11 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-semibold active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                                disabled={copyTargetDates.size === 0 || batchCopyMutation.isPending}
                                onClick={() => batchCopyMutation.mutate({ sourceDate: copySourceDate, targets: [...copyTargetDates] })}
                                data-testid="button-confirm-copy"
                              >
                                {batchCopyMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                                確認複製到 {copyTargetDates.size} 天
                              </button>
                              <button className="px-4 h-11 rounded-lg border border-indigo-200 text-indigo-600 text-sm hover:bg-indigo-100 active:scale-[0.98] transition-all"
                                onClick={() => { setCopySourceDate(null); setCopyTargetDates(new Set()); }}
                                data-testid="button-cancel-copy">取消</button>
                            </div>
                          </div>
                        );
                      })()}

                      {!copySourceDate && addAvailDate && isAvailWindowOpen && (() => {
                        const existingSlots = availByDate.get(addAvailDate) || [];
                        if (existingSlots.length > 0) {
                          const s = existingSlots[0];
                          const isAnytime = s.note === "都可以" && !s.startTime;
                          const slotLocked = isAvailLocked(s.createdAt);
                          return (
                            <div className="mt-3 border border-purple-200 rounded-xl bg-purple-50/50 p-3 space-y-2" data-testid="card-add-avail">
                              <div className="text-xs font-semibold text-purple-700">{addAvailDate} 已填時段</div>
                              <div className="rounded-lg bg-purple-100 px-3 py-2 text-sm font-semibold text-purple-800 text-center">
                                {isAnytime ? "全天都可以" : `${s.startTime?.slice(0,5)} – ${s.endTime?.slice(0,5)}`}
                              </div>
                              <button
                                className="w-full h-11 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-semibold active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-40"
                                disabled={slotLocked}
                                onClick={() => { setCopySourceDate(addAvailDate); setCopyTargetDates(new Set()); setAddAvailDate(null); }}
                                data-testid={`button-copy-avail-${addAvailDate}`}
                              >
                                <Copy className="h-4 w-4" />
                                複製此時段到其他日期
                              </button>
                              {slotLocked && <div className="text-[10px] text-center text-slate-400">填報期間已結束，無法修改</div>}
                              {!slotLocked && (
                                <button
                                  className="w-full h-9 rounded-lg border border-red-200 text-red-500 text-sm hover:bg-red-50 active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-40"
                                  disabled={deleteAvailMutation.isPending}
                                  onClick={() => { deleteAvailMutation.mutate(s.id); setAddAvailDate(null); }}
                                  data-testid={`button-delete-avail-panel-${s.id}`}
                                >
                                  <X className="h-3.5 w-3.5" />刪除此時段
                                </button>
                              )}
                              <button className="w-full text-xs text-slate-400 hover:text-slate-600 transition-colors" onClick={() => setAddAvailDate(null)}>關閉</button>
                            </div>
                          );
                        }
                        return (
                          <div className="mt-3 border border-purple-200 rounded-xl bg-purple-50/50 p-3 space-y-2" data-testid="card-add-avail">
                          <div className="text-xs font-semibold text-purple-700">{addAvailDate} 新增可上班時段</div>
                          {regionHours && (addAvailStart < regionHours.openTime.slice(0,5) || addAvailEnd > regionHours.closeTime.slice(0,5)) && (
                            <div className="text-[10px] text-amber-600 bg-amber-50 rounded-lg px-2 py-1 border border-amber-200">
                              超出場館開放時間（{regionHours.openTime.slice(0,5)}–{regionHours.closeTime.slice(0,5)}）
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <input type="time" value={addAvailStart}
                              min={regionHours?.openTime?.slice(0,5)}
                              max={regionHours?.closeTime?.slice(0,5)}
                              onChange={e => setAddAvailStart(e.target.value)}
                              className="flex-1 rounded-lg border border-purple-200 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300"
                              data-testid="input-avail-start" />
                            <span className="text-xs text-slate-400">至</span>
                            <input type="time" value={addAvailEnd}
                              min={regionHours?.openTime?.slice(0,5)}
                              max={regionHours?.closeTime?.slice(0,5)}
                              onChange={e => setAddAvailEnd(e.target.value)}
                              className="flex-1 rounded-lg border border-purple-200 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-purple-300"
                              data-testid="input-avail-end" />
                          </div>
                          <div className="flex gap-2">
                            <button
                              className="flex-1 h-9 rounded-lg bg-purple-500 hover:bg-purple-600 text-white text-sm font-medium active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                              onClick={() => addAvailMutation.mutate({ date: addAvailDate, startTime: addAvailStart, endTime: addAvailEnd })}
                              disabled={addAvailMutation.isPending || addAvailStart >= addAvailEnd}
                              data-testid="button-submit-avail"
                            >
                              {addAvailMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                              確認新增
                            </button>
                            <button className="px-3 h-9 rounded-lg border border-purple-200 text-purple-600 text-sm hover:bg-purple-100 active:scale-[0.98] transition-all"
                              onClick={() => setAddAvailDate(null)} data-testid="button-cancel-avail">取消</button>
                          </div>
                          <div className="relative flex items-center gap-2 pt-1">
                            <div className="flex-1 h-px bg-slate-200" />
                            <span className="text-[10px] text-slate-400">或</span>
                            <div className="flex-1 h-px bg-slate-200" />
                          </div>
                          <button
                            className="w-full h-9 rounded-lg bg-teal-500 hover:bg-teal-600 text-white text-sm font-medium active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                            onClick={() => addAvailMutation.mutate({ date: addAvailDate, entryType: "available", note: "都可以" })}
                            disabled={addAvailMutation.isPending}
                            data-testid="button-submit-avail-anytime"
                          >
                            {addAvailMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                            全天都可以
                          </button>
                        </div>
                      );
                      })()}

                      {!isAvailWindowOpen && (
                        <p className="text-center text-xs text-slate-400 mt-3">目前不在開放填寫期間，僅可查看已填意願</p>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {activeView === "onboarding" && (
        <OnboardingView
          employeeId={employee.id}
          lineUserId={portalLineUserId}
          onOpenCompanySystems={handleOpenCompanySystems}
          renderReading={(reading, watch) => (
            <GuidelineItemCard
              item={{ ...reading, imageUrl: null, imageUrls: null, venueName: null, acknowledged: reading.done }}
              employeeId={employee.id}
              {...watch}
            />
          )}
        />
      )}

      {activeView === "guidelines" && (
        <div className="max-w-lg mx-auto p-4 pb-8">
        <div className="border border-juns-border rounded-xl bg-white overflow-hidden" data-testid="card-guidelines-review">
          <div className="px-4 py-3 border-b border-juns-border flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-juns-teal" />
            <span className="text-sm font-semibold text-juns-navy">員工守則</span>
          </div>
          <div className="p-4 space-y-2">
            {!guidelinesData ? (
              <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
            ) : guidelinesData.items.length === 0 ? (
              <p className="text-sm text-center text-slate-400 py-3">目前沒有守則</p>
            ) : (
              guidelinesData.items.map((item) => (
                <GuidelineItemCard key={item.id} item={item} employeeId={employee?.id} />
              ))
            )}
          </div>
        </div>
        </div>
      )}
    </div>
  );
}

/* ─── 員工 SOP 說明元件 ───────────────────────────────────────── */

interface EmpSopStep {
  text: string;
  note?: string;
  warn?: string;
}

interface EmpSopSection {
  id: string;
  icon: LucideIcon;
  title: string;
  color: string;
  steps: EmpSopStep[];
}

const empSopSections: EmpSopSection[] = [
  {
    id: "binding",
    icon: Fingerprint,
    title: "第一次使用：帳號綁定",
    color: "teal",
    steps: [
      { text: "先加入公司 LINE 官方帳號好友（掃描主管提供的 QR Code）。" },
      { text: "在 LINE 聊天視窗中，直接傳送你的員工編號（例如：E001）。" },
      { text: "收到「綁定成功」訊息後，即可使用所有員工功能。", note: "員工編號可向主管或 HR 確認。" },
      { text: "之後從 LINE 選單點擊「員工入口」即可進入系統，不需要再輸入密碼。" },
    ],
  },
  {
    id: "clockin",
    icon: MapPin,
    title: "GPS 打卡上下班",
    color: "green",
    steps: [
      { text: "打開員工入口，系統自動偵測你的位置，點擊「上班打卡」或「下班打卡」。" },
      { text: "系統比對你的位置與場館距離，距離在範圍內自動打卡成功。", note: "打卡前請確認手機 GPS 已開啟，並允許 LINE 取得位置。" },
      { text: "距離過遠時會顯示警告，仍可選擇打卡但會標記為異常，請同時聯繫主管說明。" },
      { text: "打卡完成後會顯示確認畫面（場館名稱、時間、距離）請確認資訊正確。", warn: "若打卡後發現時間錯誤，請盡快提交補打卡申請。" },
    ],
  },
  {
    id: "amendment",
    icon: FileEdit,
    title: "補打卡申請",
    color: "orange",
    steps: [
      { text: "左側選單點擊「補打卡申請」，選擇需要補打的日期。" },
      { text: "填寫補打原因（必填）、選擇是上班或下班打卡。" },
      { text: "確認送出後等待主管審核，每月最多可申請 3 次。", note: "審核結果會透過 LINE 通知你。" },
      { text: "若屬於系統問題導致的漏打，不佔用補打次數，請在原因欄說明。" },
    ],
  },
  {
    id: "overtime",
    icon: Briefcase,
    title: "加班申請",
    color: "amber",
    steps: [
      { text: "下班打卡時，系統若偵測到你超過預定下班時間，會詢問是否為加班。" },
      { text: "選擇「是，我在加班」後自動建立加班申請。" },
      { text: "也可在選單「加班申請」頁面手動提交，填寫加班日期、起訖時間與原因。" },
      { text: "加班申請需由主管審核，核准後才計入薪資。", warn: "請在加班當天或隔天提交，超過 3 天可能無法補登。" },
    ],
  },
  {
    id: "leave",
    icon: CalendarDays,
    title: "請假申請",
    color: "pink",
    steps: [
      { text: "左側選單點擊「請假申請」，點擊「新增請假」。" },
      { text: "選擇假別（特休、病假、事假、婚假等）、日期、起訖時間。" },
      { text: "填寫請假原因後送出，等待主管審核。", note: "病假建議附上就診證明，主管可能於審核時索取。" },
      { text: "核准後，你的班表會自動標記該假別，無需另外通知排班組。" },
    ],
  },
  {
    id: "schedule",
    icon: CalendarDays,
    title: "查詢我的班表",
    color: "blue",
    steps: [
      { text: "左側選單點擊「我的班表」，顯示本月月曆。" },
      { text: "有排班的日期會標記顏色，點擊任一天查看當天詳細班次（場館、時間）。" },
      { text: "右上角可切換「月曆模式」和「清單模式」，清單模式顯示逐日明細。" },
      { text: "班次備注（如有）會顯示在班次下方，請注意閱讀主管留言。" },
    ],
  },
  {
    id: "coworkers",
    icon: Users,
    title: "工作夥伴",
    color: "violet",
    steps: [
      { text: "左側選單點擊「工作夥伴」，顯示未來 7 天與你同班的夥伴名單。" },
      { text: "名單依日期和角色分組顯示（救生/教練/櫃台等）。" },
      { text: "夥伴名字右側有電話圖示，點擊可直接撥打電話聯繫。", note: "電話資料由 HR 設定，若號碼有誤請通知主管更新。" },
    ],
  },
  {
    id: "outing",
    icon: Navigation,
    title: "外出簽到",
    color: "emerald",
    steps: [
      { text: "需外出至場館以外地點（如送件、出差）時，使用「外出簽到」功能。" },
      { text: "點擊左側選單「外出簽到」，填寫外出地點/事由（必填）。" },
      { text: "確認後系統記錄你的 GPS 位置與外出時間。" },
      { text: "返回後再次點擊「外出簽到」選擇「返回」完成記錄。", note: "外出記錄會由主管於後台查閱，請確實登記。" },
    ],
  },
  {
    id: "guidelines",
    icon: BookOpen,
    title: "員工守則確認",
    color: "cyan",
    steps: [
      { text: "每次登入系統時，若有未讀守則或每月說明文件，系統會自動彈出要求閱覽。" },
      { text: "請逐份閱讀完整內容（可上下滑動），點擊「確認已閱讀」完成確認。" },
      { text: "所有守則確認後才能進入主頁，確認記錄由系統保存。", note: "左側選單「員工守則」可隨時重新閱覽已確認的文件。" },
      { text: "收到「保密同意書」時，請特別留意相關條款，確認後視同簽署。", warn: "保密協議屬勞動契約的一部分，請詳細閱讀後再確認。" },
    ],
  },
  {
    id: "anomaly",
    icon: FileWarning,
    title: "打卡異常回報",
    color: "red",
    steps: [
      { text: "打卡失敗或系統出現錯誤訊息時，在打卡結果頁面可選擇「回報異常」。" },
      { text: "填寫說明、可附上截圖（最多 5 張），送出後主管會收到通知。" },
      { text: "異常回報不代表打卡成功，若需補打請同時提交補打卡申請。", warn: "連絡 LINE 官方帳號後，客服會協助你確認問題並指引後續步驟。" },
    ],
  },
];

const empColorMap: Record<string, { bg: string; border: string; iconBg: string; iconText: string; dot: string; text: string }> = {
  teal:   { bg: "bg-teal-50",   border: "border-teal-200",   iconBg: "bg-teal-100",   iconText: "text-teal-700",   dot: "bg-teal-500",   text: "text-teal-700" },
  green:  { bg: "bg-green-50",  border: "border-green-200",  iconBg: "bg-green-100",  iconText: "text-green-700",  dot: "bg-green-500",  text: "text-green-700" },
  orange: { bg: "bg-orange-50", border: "border-orange-200", iconBg: "bg-orange-100", iconText: "text-orange-700", dot: "bg-orange-500", text: "text-orange-700" },
  amber:  { bg: "bg-amber-50",  border: "border-amber-200",  iconBg: "bg-amber-100",  iconText: "text-amber-700",  dot: "bg-amber-500",  text: "text-amber-700" },
  pink:   { bg: "bg-pink-50",   border: "border-pink-200",   iconBg: "bg-pink-100",   iconText: "text-pink-700",   dot: "bg-pink-500",   text: "text-pink-700" },
  blue:   { bg: "bg-blue-50",   border: "border-blue-200",   iconBg: "bg-blue-100",   iconText: "text-blue-700",   dot: "bg-blue-500",   text: "text-blue-700" },
  violet: { bg: "bg-violet-50", border: "border-violet-200", iconBg: "bg-violet-100", iconText: "text-violet-700", dot: "bg-violet-500", text: "text-violet-700" },
  emerald:{ bg: "bg-emerald-50",border: "border-emerald-200",iconBg: "bg-emerald-100",iconText: "text-emerald-700",dot: "bg-emerald-500",text: "text-emerald-700" },
  cyan:   { bg: "bg-cyan-50",   border: "border-cyan-200",   iconBg: "bg-cyan-100",   iconText: "text-cyan-700",   dot: "bg-cyan-500",   text: "text-cyan-700" },
  red:    { bg: "bg-red-50",    border: "border-red-200",    iconBg: "bg-red-100",    iconText: "text-red-700",    dot: "bg-red-500",    text: "text-red-700" },
};

function EmployeeSopSection() {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="space-y-3" data-testid="section-employee-sop">
      {/* 頁首說明 */}
      <div className="bg-juns-navy rounded-xl p-4 flex items-start gap-3">
        <HelpCircle className="h-5 w-5 text-juns-teal shrink-0 mt-0.5" />
        <div>
          <p className="text-white font-semibold text-sm">系統使用說明</p>
          <p className="text-slate-300 text-xs mt-1 leading-relaxed">
            共 {empSopSections.length} 個功能說明，點擊任一項目展開操作步驟。
          </p>
        </div>
      </div>

      {/* 各功能說明 */}
      {empSopSections.map((sec, idx) => {
        const c = empColorMap[sec.color] ?? empColorMap.teal;
        const Icon = sec.icon;
        const isOpen = openId === sec.id;
        return (
          <div
            key={sec.id}
            className={`rounded-xl border bg-white overflow-hidden transition-all ${isOpen ? c.border : "border-juns-border"}`}
            data-testid={`card-sop-${sec.id}`}
          >
            {/* 標題列（點擊展開/收合） */}
            <button
              type="button"
              className="w-full flex items-center gap-3 px-4 py-3.5 text-left"
              onClick={() => setOpenId(isOpen ? null : sec.id)}
              data-testid={`toggle-sop-${sec.id}`}
            >
              <div className={`flex-shrink-0 flex items-center justify-center h-9 w-9 rounded-xl ${c.iconBg}`}>
                <Icon className={`h-4.5 w-4.5 ${c.iconText}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-juns-navy">{idx + 1}. {sec.title}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">{sec.steps.length} 個步驟</p>
              </div>
              {isOpen
                ? <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
                : <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />}
            </button>

            {/* 展開內容 */}
            {isOpen && (
              <div className={`border-t ${c.border} px-4 py-3 space-y-3 ${c.bg}`}>
                {sec.steps.map((step, i) => (
                  <div key={i} className="flex gap-2.5">
                    <div className={`flex-shrink-0 flex items-center justify-center h-5 w-5 rounded-full ${c.iconBg} ${c.iconText} text-[10px] font-bold mt-0.5`}>
                      {i + 1}
                    </div>
                    <div className="flex-1 space-y-1.5">
                      <p className="text-sm text-juns-navy leading-relaxed">{step.text}</p>
                      {step.note && (
                        <div className="flex items-start gap-1.5 text-xs text-slate-500 bg-white rounded-lg px-2.5 py-1.5 border border-juns-border">
                          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                          <span className="leading-relaxed">{step.note}</span>
                        </div>
                      )}
                      {step.warn && (
                        <div className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 rounded-lg px-2.5 py-1.5 border border-amber-200">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span className="leading-relaxed">{step.warn}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* 底部聯絡提示 */}
      <div className="rounded-xl border border-juns-border bg-white px-4 py-3.5 flex items-center gap-3">
        <ShieldCheck className="h-5 w-5 text-juns-teal shrink-0" />
        <p className="text-xs text-slate-500 leading-relaxed">
          使用上有任何問題，請聯繫直屬主管或透過 LINE 官方帳號回報。
        </p>
      </div>
    </div>
  );
}

function PortalPageInner() {
  const [employee, setEmployee] = useState<PortalEmployee | null>(() => {
    try {
      const saved = localStorage.getItem("portal_employee");
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [guidelinesConfirmed, setGuidelinesConfirmed] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (employee && !verifying) {
      const lineUserId = localStorage.getItem("portal_line_user_id");
      if (lineUserId) {
        setVerifying(true);
        fetch("/api/portal/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lineId: lineUserId }),
        })
          .then(async (res) => {
            if (res.ok) {
              const data = await res.json();
              setEmployee(data);
              localStorage.setItem("portal_employee", JSON.stringify(data));
            } else {
              localStorage.removeItem("portal_employee");
              localStorage.removeItem("portal_line_user_id");
              setEmployee(null);
            }
          })
          .catch(() => {})
          .finally(() => setVerifying(false));
      }
    }
  }, []);

  const handleLogin = useCallback((emp: any) => {
    if (emp.lineUserId) {
      localStorage.setItem("portal_line_user_id", emp.lineUserId);
    }
    localStorage.setItem("portal_employee", JSON.stringify(emp));
    queryClient.invalidateQueries({ queryKey: ["/api/portal/upcoming-coworkers", emp.id] });
    queryClient.invalidateQueries({ queryKey: ["/api/portal/my-attendance", emp.id] });
    queryClient.invalidateQueries({ queryKey: ["/api/portal/guidelines-check", emp.id] });
    setEmployee(emp);
  }, []);

  const handleGuidelinesComplete = useCallback(() => {
    setGuidelinesConfirmed(true);
  }, []);

  if (!employee) {
    return <LineLoginScreen onLogin={handleLogin} />;
  }

  if (!guidelinesConfirmed) {
    return (
      <GuidelinesCheckScreen
        employee={employee}
        onComplete={handleGuidelinesComplete}
      />
    );
  }

  return <PortalMain employee={employee} />;
}

export default function PortalPage() {
  return <PortalPageInner />;
}

export type GeoFailureKind = "PERMISSION_DENIED" | "POSITION_UNAVAILABLE" | "TIMEOUT" | "UNSUPPORTED" | "INSECURE_CONTEXT" | "POOR_ACCURACY" | "UNKNOWN";

export function reportGeoFailure(kind: GeoFailureKind, entry: "liff" | "portal") {
  const platform = detectPlatform(navigator.userAgent ?? "");
  try {
    void Promise.resolve(fetch("/api/anomaly-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "geolocation_failure", kind, entry,
        platform: platform === "ios" ? "iOS" : platform === "android" ? "Android" : "other",
        inLine: isInLine(navigator.userAgent ?? "") }),
    })).catch(() => {}); // 回報斷線不能阻擋員工重試或申請補卡。
  } catch { /* fetch 不可用時仍保留畫面退路。 */ }
}

/** 兩入口共用：只取得位置，不改打卡的距離或成功判斷。 */
export async function getClockPosition(entry: "liff" | "portal"): Promise<GeolocationPosition> {
  const failure = (kind: GeoFailureKind, code: number, message: string) => {
    reportGeoFailure(kind, entry);
    return Object.assign(new Error(message), { geoKind: kind, code });
  };
  if (window.isSecureContext === false) throw failure("INSECURE_CONTEXT", 0, "目前不是安全連線，請用 HTTPS 開啟打卡頁。");
  if (!navigator.geolocation) throw failure("UNSUPPORTED", 0, "此裝置或瀏覽器不支援定位功能");
  if (navigator.permissions?.query) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // LINE WebView 可能誤報 denied，仍以實際 GPS 回呼判斷能否定位。
      await Promise.race([
        navigator.permissions.query({ name: "geolocation" }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1000); }),
      ]);
    } catch {
      // 不支援該 permission name 的瀏覽器照原定位流程。
    } finally { clearTimeout(timer); }
  }
  const locate = (enableHighAccuracy: boolean, timeout: number, maximumAge: number) =>
    new Promise<GeolocationPosition>((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback();
      };
      // 部分 LINE WebView 不回呼，不能只依賴原生 timeout。
      const timer = setTimeout(() => finish(() => reject({ code: 3 })), timeout + 1000);
      try {
        navigator.geolocation.getCurrentPosition(
          pos => finish(() => resolve(pos)),
          err => finish(() => reject(err)),
          { enableHighAccuracy, timeout, maximumAge },
        );
      } catch (err) { finish(() => reject(err)); }
    }).catch((err: any) => {
      const code = Number(err?.code) || 0;
      const kind = code === 1 ? "PERMISSION_DENIED" : code === 2 ? "POSITION_UNAVAILABLE" : code === 3 ? "TIMEOUT" : "UNKNOWN";
      throw failure(kind, code, "定位發生問題，請重新取得位置或申請補打卡。");
    });
  try { return await locate(true, 10000, 0); }
  catch (err: any) {
    if (err.code !== 2 && err.code !== 3) throw err;
    return locate(false, 20000, 120000);
  }
}

export function GeoFailureActions({ kind, employee, lineUserId, clockType, onRetry, retryTestId = "button-retry-clock" }: {
  kind: GeoFailureKind;
  employee?: PortalEmployee;
  lineUserId?: string;
  clockType?: "in" | "out";
  onRetry: () => void;
  retryTestId?: string;
}) {
  const [amendment, setAmendment] = useState<{ employee: PortalEmployee; at: Date } | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  async function openAmendment() {
    const at = new Date();
    setOpening(true);
    setOpenError("");
    try {
      let target = employee;
      if (!target) {
        const res = await apiRequest("POST", "/api/portal/verify", { lineId: lineUserId });
        target = await res.json();
      }
      if (!target?.id) throw new Error("無法載入員工資料，請重新登入員工入口或聯絡主管。");
      setAmendment({ employee: target, at });
    } catch (err: any) { setOpenError(err.message || "無法開啟申請，請重試或聯絡主管。"); }
    finally { setOpening(false); }
  }
  return <div className="space-y-3">
    {(kind === "PERMISSION_DENIED" || isInLine(navigator.userAgent ?? "")) && <LocationPermissionHelp />}
    <Button variant="outline" className="w-full" onClick={onRetry} data-testid={retryTestId}>重新取得位置</Button>
    <Button variant="outline" className="w-full" disabled={opening} onClick={() => void openAmendment()}>無法定位，改送補打卡申請</Button>
    {opening && <p role="status">正在開啟補打卡申請…</p>}
    {openError && <p role="alert">{openError}</p>}
    {amendment && <ClockAmendmentSection employee={amendment.employee} initial={{ at: amendment.at, clockType, kind }} />}
  </div>;
}
