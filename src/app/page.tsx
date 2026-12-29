"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  format,
  parseISO,
  differenceInCalendarDays,
  startOfDay,
  subDays,
} from "date-fns";
import { zhCN } from "date-fns/locale";
import { supabase } from "@/lib/supabase";
import { Divider, Modal } from "animal-island-ui";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import FloatingParticles from "@/components/FloatingParticles";
import Reveal from "@/components/Reveal";
import { useCountUp } from "@/hooks/useCountUp";
import { getBabyAgeAt } from "@/lib/babyAge";
import DailyQuote from "@/components/DailyQuote";
import CelebrationOverlay from "@/components/CelebrationOverlay";
import BabyAge from "@/components/BabyAge";
import AgeBadge from "@/components/AgeBadge";
import StreakHeatmap from "@/components/StreakHeatmap";
import { SheepLoadingScreen } from "@/components/sheep-loader/SheepLoadingScreen";
import TaskMonsters from "@/components/TaskMonsters";
import ShareCard from "@/components/ShareCard";
import AnchorNav from "@/components/AnchorNav";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CalendarClock,
  Syringe,
  Stethoscope,
  Sparkles,
  Trash2,
  Search,
  X,
  Plus,
  Droplets,
  BarChart3,
  Moon,
  Utensils,
} from "lucide-react";

type GrowthEventType = "checkup" | "vaccine" | "milestone" | "custom";

interface GrowthEvent {
  id: string;
  title: string;
  date: string;
  type: GrowthEventType;
  notes: string;
  createdAt: string;
}

interface GrowthEventRow {
  id: string;
  title: string;
  event_date: string;
  type: GrowthEventType;
  notes: string | null;
  created_at: string;
}

const eventTypeMap: Record<
  GrowthEventType,
  {
    label: string;
    badgeClass: string;
    icon: typeof Stethoscope;
  }
> = {
  checkup: {
    label: "体检",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    icon: Stethoscope,
  },
  vaccine: {
    label: "疫苗",
    badgeClass: "bg-green-50 text-green-700 border-green-200",
    icon: Syringe,
  },
  milestone: {
    label: "大事件",
    badgeClass: "bg-purple-50 text-purple-700 border-purple-200",
    icon: Sparkles,
  },
  custom: {
    label: "其他",
    badgeClass: "bg-gray-50 text-gray-700 border-gray-200",
    icon: CalendarClock,
  },
};

const ANCHOR_SECTIONS = [
  { id: "next", label: "下个事件", color: "#e6a817" }, // 金黄，呼应下个事件卡片
  { id: "timeline", label: "时间线", color: "#d07044" }, // 橙，呼应时间线暖色节点
  { id: "today", label: "今日护理", color: "#6fba2c" }, // 绿，呼应今日护理卡片
  { id: "streak", label: "打卡", color: "#2f8f78" }, // 青绿，呼应打卡徽章
  { id: "share", label: "分享", color: "#4f63c6" }, // 蓝，呼应分享/统计
];

export default function Home() {
  const router = useRouter();
  const [babyName, setBabyName] = useState("宝宝");
  const [babyId, setBabyId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [events, setEvents] = useState<GrowthEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(10);
  const [logsLoading, setLogsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [todaySummary, setTodaySummary] = useState({
    feedingMl: 0,
    sleepMinutes: 0,
    diaperCount: 0,
  });
  const [babyBirthday, setBabyBirthday] = useState<string | null>(null);
  const [logDates, setLogDates] = useState<Set<string>>(new Set());
  const [todayDone, setTodayDone] = useState({
    feeding: false,
    sleep: false,
    diaper: false,
  });
  const [celebrating, setCelebrating] = useState(false);

  const [eventType, setEventType] = useState<GrowthEventType>("checkup");
  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [eventNotes, setEventNotes] = useState("");

  useEffect(() => {
    const init = async () => {
      try {
        setLoadProgress((prev) => Math.max(prev, 15));
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.replace("/login");
          return;
        }

        setLoadProgress((prev) => Math.max(prev, 35));
        setUserId(user.id);

        const { data: relationData, error: relationError } = await supabase
          .from("baby_users")
          .select(
            `
            baby_id,
            babies (
              id,
              name,
              birthday
            )
          `,
          )
          .eq("user_id", user.id)
          .limit(1)
          .maybeSingle();

        if (relationError) {
          console.error("加载宝宝信息失败", relationError);
          setEvents([]);
          return;
        }

        const relation = relationData as {
          baby_id: string | null;
          babies:
            | { id: string; name: string; birthday: string | null }
            | { id: string; name: string; birthday: string | null }[]
            | null;
        } | null;
        const babyRaw = relation?.babies;
        const baby = Array.isArray(babyRaw) ? babyRaw[0] : babyRaw;
        const currentBabyId = relation?.baby_id || baby?.id;

        if (!currentBabyId) {
          router.replace("/welcome");
          return;
        }

        setLoadProgress((prev) => Math.max(prev, 60));
        setBabyId(currentBabyId);
        if (baby?.name) {
          setBabyName(baby.name);
        }
        if (baby?.birthday) {
          setBabyBirthday(baby.birthday);
        }

        const { data: rows, error: eventsError } = await supabase
          .from("growth_events")
          .select("id,title,event_date,type,notes,created_at")
          .eq("baby_id", currentBabyId)
          .order("event_date", { ascending: false })
          .order("created_at", { ascending: false });

        if (eventsError) {
          console.error("加载成长事件失败", eventsError);
          setEvents([]);
          return;
        }

        const normalizedRows = (rows || []) as GrowthEventRow[];

        setEvents(
          normalizedRows.map((row) => ({
            id: row.id,
            title: row.title,
            date: row.event_date,
            type: row.type,
            notes: row.notes || "",
            createdAt: row.created_at,
          })),
        );
      } catch (error) {
        console.error("初始化成长事件失败", error);
        setEvents([]);
      } finally {
        setLoadProgress((prev) => Math.max(prev, 85));
        setLoading(false);
      }
    };

    init();
  }, [router]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const shouldOpen = sessionStorage.getItem("openGrowthEvent") === "1";
    if (shouldOpen) {
      sessionStorage.removeItem("openGrowthEvent");
      requestAnimationFrame(() => setDialogOpen(true));
    }

    const openHandler = () => setDialogOpen(true);
    window.addEventListener("open-growth-event", openHandler);

    return () => {
      window.removeEventListener("open-growth-event", openHandler);
    };
  }, []);

  // 今日护理汇总（喂养奶量 / 睡眠时长 / 尿布次数）
  useEffect(() => {
    if (!babyId) return;
    let cancelled = false;

    const fetchToday = async () => {
      const todayStart = startOfDay(new Date()).toISOString();
      const { data, error } = await supabase
        .from("logs")
        .select("type, details")
        .eq("baby_id", babyId)
        .gte("start_time", todayStart);

      if (error || !data) return;

      let feedingMl = 0;
      let sleepMinutes = 0;
      let diaperCount = 0;
      let hasFeeding = false;
      let hasSleep = false;
      let hasDiaper = false;

      (data as {
        type: string;
        details: { amount?: number; duration_minutes?: number } | null;
      }[]).forEach((log) => {
        if (log.type === "feeding") {
          feedingMl += log.details?.amount || 0;
          hasFeeding = true;
        } else if (log.type === "sleep") {
          sleepMinutes += log.details?.duration_minutes || 0;
          hasSleep = true;
        } else if (log.type === "diaper") {
          diaperCount += 1;
          hasDiaper = true;
        }
      });

      setTodaySummary({ feedingMl, sleepMinutes, diaperCount });
      setTodayDone({
        feeding: hasFeeding,
        sleep: hasSleep,
        diaper: hasDiaper,
      });
    };

    // 近 90 天记录日期（用于打卡 streak + heatmap）
    const fetchLogDates = async () => {
      const ninetyDaysAgo = subDays(startOfDay(new Date()), 90).toISOString();
      const { data, error } = await supabase
        .from("logs")
        .select("start_time")
        .eq("baby_id", babyId)
        .gte("start_time", ninetyDaysAgo);

      if (error || !data) return;

      const dates = new Set<string>();
      (data as { start_time: string }[]).forEach((row) => {
        dates.add(format(parseISO(row.start_time), "yyyy-MM-dd"));
      });
      setLogDates(dates);
    };

    setLogsLoading(true);
    Promise.all([fetchToday(), fetchLogDates()]).finally(() => {
      if (!cancelled) {
        setLoadProgress((prev) => Math.max(prev, 100));
        setLogsLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [babyId]);

  // 加载期间让进度缓慢爬升，避免接口慢时进度条长时间停住（最多到 90）
  useEffect(() => {
    const isBusy = loading || (!!babyId && logsLoading);
    if (!isBusy) return;

    const timer = window.setInterval(() => {
      setLoadProgress((prev) =>
        prev >= 90 ? prev : Math.min(90, prev + Math.max(0.4, (90 - prev) * 0.04)),
      );
    }, 180);

    return () => window.clearInterval(timer);
  }, [loading, babyId, logsLoading]);

  const sortedDesc = useMemo(
    () =>
      [...events].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      ),
    [events],
  );

  // 时间线搜索：标题、备注、类型、日期都能搜
  const filteredDesc = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return sortedDesc;

    return sortedDesc.filter((event) => {
      const typeLabel = eventTypeMap[event.type].label;
      const dateLabel = format(parseISO(event.date), "yyyy年M月d日");
      const age = getBabyAgeAt(babyBirthday, event.date);
      return [event.title, event.notes, typeLabel, dateLabel, age?.label ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [sortedDesc, searchQuery, babyBirthday]);

  const nextEvent = useMemo(() => {
    const today = startOfDay(new Date()).getTime();
    const upcoming = events
      .filter((event) => new Date(event.date).getTime() >= today)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    return upcoming[0] || null;
  }, [events]);

  const daysLeft = nextEvent
    ? differenceInCalendarDays(parseISO(nextEvent.date), startOfDay(new Date()))
    : null;

  // 数据卡片 / 倒计时的 count-up 动效
  const feedingMlAnimated = useCountUp(todaySummary.feedingMl);
  const sleepHoursAnimated = useCountUp(todaySummary.sleepMinutes / 60);
  const diaperCountAnimated = useCountUp(todaySummary.diaperCount);
  const daysLeftAnimated = useCountUp(
    daysLeft !== null && daysLeft > 0 ? daysLeft : 0,
  );

  const upcomingCount = useMemo(() => {
    const today = startOfDay(new Date()).getTime();
    return events.filter((event) => new Date(event.date).getTime() >= today)
      .length;
  }, [events]);

  const resetForm = () => {
    setEventType("checkup");
    setEventTitle("");
    setEventDate("");
    setEventNotes("");
  };

  const handleCreateEvent = async () => {
    if (!eventTitle.trim() || !eventDate) {
      alert("请填写事件标题和日期");
      return;
    }

    if (!babyId || !userId) {
      alert("请先绑定宝宝后再记录事件");
      return;
    }

    const payload = {
      baby_id: babyId,
      title: eventTitle.trim(),
      event_date: eventDate,
      type: eventType,
      notes: eventNotes.trim() || null,
      created_by: userId,
    };

    const { data, error } = await supabase
      .from("growth_events")
      .insert(payload)
      .select("id,title,event_date,type,notes,created_at")
      .single<GrowthEventRow>();

    if (error || !data) {
      alert(`保存失败：${error?.message || "请检查表结构"}`);
      return;
    }

    const event: GrowthEvent = {
      id: data.id,
      title: data.title,
      date: data.event_date,
      type: data.type,
      notes: data.notes || "",
      createdAt: data.created_at,
    };

    setEvents((prev) => [event, ...prev]);
    setDialogOpen(false);
    resetForm();
    setCelebrating(true);
  };

  const handleDeleteEvent = async (id: string) => {
    const { error } = await supabase
      .from("growth_events")
      .delete()
      .eq("id", id)
      .eq("baby_id", babyId || "");

    if (error) {
      alert(`删除失败：${error.message}`);
      return;
    }

    setEvents((prev) => prev.filter((event) => event.id !== id));
    setPendingDeleteId(null);
  };

  // 事件与今日记录都到位后再渲染，避免先闪一下"暂无事件 / 0 ml"
  if (loading || (!!babyId && logsLoading)) {
    return <SheepLoadingScreen value={loadProgress} label="正在加载成长记录…" />;
  }

  return (
    <main className="island-page relative min-h-screen overflow-hidden pb-24">
      <FloatingParticles count={18} />
      <AnchorNav sections={ANCHOR_SECTIONS} />
      <div className="island-shell relative z-10 space-y-4">
        <div className="pointer-events-none absolute -top-16 -right-10 h-40 w-40 rounded-full bg-[#f7cd67]/30 blur-3xl" />
        <div className="pointer-events-none absolute top-40 -left-12 h-36 w-36 rounded-full bg-[#8ac68a]/25 blur-3xl" />

        <header className="relative space-y-1">
          <AgeBadge birthday={babyBirthday} />
          <div className="pr-24">
            <p className="text-xs font-bold text-[#6fba2c]">Baby Tracker</p>
            <h1 className="text-2xl font-black text-[#725d42] tracking-tight">
              {babyName} 的成长记录
            </h1>
            <p className="text-xs text-[#9f927d]" suppressHydrationWarning>
              {format(new Date(), "yyyy年MM月dd日 EEEE", { locale: zhCN })}
            </p>
          </div>
          <BabyAge
            birthday={babyBirthday}
            extraBadges={
              <>
                <span className="inline-flex items-center rounded-full bg-[#fffdf5]/90 px-2.5 py-1 text-[11px] text-[#725d42] border border-[#e8dcc8] shadow-sm">
                  共 {events.length} 条事件
                </span>
                <span className="inline-flex items-center rounded-full bg-[#eef6e7] px-2.5 py-1 text-[11px] text-[#5a7f38] border border-[#d9e8c9] shadow-sm">
                  待进行 {upcomingCount} 条
                </span>
              </>
            }
          />
          <DailyQuote />
        </header>

        <Reveal delay={0} id="next">
          <Card
            color="app-yellow"
            className="island-card relative overflow-hidden text-[#725d42]"
          >
          <div className="absolute -right-8 -top-8 h-24 w-24 rounded-full bg-white/25" />
          <div className="absolute -bottom-10 left-8 h-20 w-20 rounded-full bg-[#fff7dc]/45" />
          <CardHeader className="relative z-10 pb-2">
            <CardTitle className="flex items-center gap-2 text-xs font-black text-[#725d42]">
              <CalendarClock size={14} className="text-[#9a6a1f]" />
              下一个事件
            </CardTitle>
          </CardHeader>
          <CardContent className="relative z-10 pb-4 pt-0">
            {loading ? (
              <div className="animate-pulse space-y-2 rounded-3xl bg-white/40 p-3">
                <div className="h-4 w-2/3 rounded-full bg-white/55" />
                <div className="h-3 w-24 rounded-full bg-white/45" />
                <div className="h-2 w-16 rounded-full bg-white/40" />
              </div>
            ) : nextEvent ? (
              <div className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-3xl bg-white/45 p-3 ring-1 ring-white/45">
                <div className="min-w-0 space-y-2">
                  <div className="space-y-1">
                    <p className="truncate text-sm font-black leading-snug text-[#725d42]">
                      {nextEvent.title}
                    </p>
                    <p className="text-xs font-semibold text-[#8a7358]">
                      {format(parseISO(nextEvent.date), "MM月d日")} ·{" "}
                      {eventTypeMap[nextEvent.type].label}
                    </p>
                  </div>
                  <p className="inline-flex rounded-full bg-[#fff7dc] px-2.5 py-1 text-[11px] font-bold text-[#9a6a1f] ring-1 ring-[#efd28a]">
                    {daysLeft === 0
                      ? "今天就要完成啦"
                      : daysLeft !== null && daysLeft > 0
                        ? `距离计划还有 ${Math.round(daysLeftAnimated)} 天`
                        : "已过期，请更新计划"}
                  </p>
                </div>

                <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-[1.75rem] bg-[#fffdf5] text-center shadow-[0_6px_0_rgba(154,106,31,0.18)] ring-2 ring-white/70">
                  {daysLeft === 0 ? (
                    <span className="text-xl font-black text-[#d07044]">
                      今天
                    </span>
                  ) : daysLeft !== null && daysLeft > 0 ? (
                    <>
                      <span className="text-3xl font-black leading-none text-[#d07044]">
                        {Math.round(daysLeftAnimated)}
                      </span>
                      <span className="mt-1 text-[11px] font-black tracking-widest text-[#9a6a1f]">
                        DAYS
                      </span>
                    </>
                  ) : (
                    <span className="text-lg font-black text-[#d07044]">
                      待更新
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <p className="rounded-3xl bg-white/45 p-3 text-xs font-semibold text-[#8a7358] ring-1 ring-white/45">
                暂无未来事件，点击下方中间 + 开始添加。
              </p>
            )}
          </CardContent>
          </Card>
        </Reveal>

        <Divider type="wave-yellow" />

        <section id="timeline">
          <Card color="app-green" className="island-card text-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-white flex items-center gap-2 drop-shadow-sm">
                <Sparkles size={14} className="text-white/90" />
                成长时间线
                {sortedDesc.length > 0 && (
                  <span className="ml-auto rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold text-white/90">
                    {filteredDesc.length}/{sortedDesc.length}
                  </span>
                )}
              </CardTitle>
              {sortedDesc.length > 0 && (
                <div className="relative mt-1.5">
                  <Search
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9f927d]"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索标题、备注、类型或日期"
                    aria-label="搜索成长事件"
                    className="h-10 w-full rounded-full border-2 border-white/70 bg-white/90 pl-9 pr-9 text-sm font-semibold text-[#725d42] placeholder:text-[#b0a38f] outline-none transition-colors focus:border-[#f7cd67]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="清空搜索"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#9f927d] transition-colors hover:bg-[#f0e8d8] hover:text-[#725d42]"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              )}
            </CardHeader>
          <CardContent className="p-1">
            {sortedDesc.length === 0 ? (
              <Reveal>
                <div className="rounded-3xl border-2 border-dashed border-white/55 bg-white/70 p-6 text-center text-sm font-semibold text-[#725d42]">
                  暂无事件，先添加第一条体检/疫苗/大事件吧。
                </div>
              </Reveal>
            ) : filteredDesc.length === 0 ? (
              <Reveal>
                <div className="rounded-3xl border-2 border-dashed border-white/55 bg-white/70 p-6 text-center text-sm font-semibold text-[#725d42]">
                  没有找到和「{searchQuery.trim()}」匹配的事件
                </div>
              </Reveal>
            ) : (
              <div className="timeline-scroll max-h-[min(58vh,26rem)] space-y-4 overflow-y-auto px-0.5 py-1">
                {filteredDesc.map((event, index) => {
                  const typeMeta = eventTypeMap[event.type];
                  const Icon = typeMeta.icon;
                  const isFirst = index === 0;
                  const isLast = index === filteredDesc.length - 1;
                  const age = getBabyAgeAt(babyBirthday, event.date);

                  return (
                    <Reveal key={event.id} delay={Math.min(index, 5) * 60}>
                      <div className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-3">
                      <div className="relative flex justify-center">
                        {!isFirst && (
                          <div className="absolute -top-4 left-1/2 h-[calc(1rem+1.875rem)] -translate-x-1/2 border-l-2 border-dashed border-white/70" />
                        )}
                        {!isLast && (
                          <div className="absolute left-1/2 top-[1.875rem] -bottom-4 -translate-x-1/2 border-l-2 border-dashed border-white/70" />
                        )}
                        <div className="relative z-10 mt-3 flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#f7cd67] bg-[#fff7dc] text-[#9a6a1f] shadow-[0_4px_10px_rgba(247,205,103,0.34)] ring-4 ring-white/70">
                          <Icon size={15} />
                        </div>
                      </div>

                      <div className="relative rounded-2xl border border-[#e8dcc8] bg-[#fffdf5] p-3.5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(114,93,66,0.1)]">
                        <div className="absolute left-0 top-[1.875rem] h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-b border-l border-[#e8dcc8] bg-[#fffdf5]" />

                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1.5">
                            <p className="font-semibold text-[#725d42] text-sm leading-tight">
                              {event.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <p className="text-xs text-[#9f927d]">
                                {format(parseISO(event.date), "yyyy年M月d日")}
                              </p>
                              {age && (
                                <span
                                  className="inline-flex items-center rounded-full border border-[#efd28a] bg-[#fff7dc] px-2 py-0.5 text-[11px] font-bold text-[#9a6a1f]"
                                >
                                  {age.label}
                                </span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(event.id)}
                            className="shrink-0 rounded-full p-1.5 text-[#a0936e] hover:bg-[#f0e8d8] hover:text-red-500 transition-colors"
                            aria-label="删除事件"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>

                        <div className="mt-2 flex flex-wrap items-start gap-2">
                          <span
                            className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium transition-all"
                            style={{
                              backgroundColor: typeMeta.badgeClass.includes(
                                "blue",
                              )
                                ? "#eff6ff"
                                : typeMeta.badgeClass.includes("green")
                                  ? "#f0fdf4"
                                  : typeMeta.badgeClass.includes("purple")
                                    ? "#faf5ff"
                                    : "#f9fafb",
                              borderColor: typeMeta.badgeClass.includes("blue")
                                ? "#bfdbfe"
                                : typeMeta.badgeClass.includes("green")
                                  ? "#bbf7d0"
                                  : typeMeta.badgeClass.includes("purple")
                                    ? "#e9d5ff"
                                    : "#e5e7eb",
                              color: typeMeta.badgeClass.includes("blue")
                                ? "#1e40af"
                                : typeMeta.badgeClass.includes("green")
                                  ? "#166534"
                                  : typeMeta.badgeClass.includes("purple")
                                    ? "#7c3aed"
                                    : "#6b7280",
                            }}
                          >
                            {typeMeta.label}
                          </span>
                          {event.notes && (
                            <p className="flex-1 min-w-0 text-xs text-[#9f927d] leading-relaxed">
                              {event.notes}
                            </p>
                          )}
                        </div>
                      </div>
                      </div>
                    </Reveal>
                  );
                })}
              </div>
            )}
          </CardContent>
          </Card>
        </section>

        <Reveal delay={40} id="today">
          <Card color="app-green" className="island-card text-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-white flex items-center gap-2 drop-shadow-sm">
                今日护理
              </CardTitle>
            </CardHeader>
            <CardContent className="p-1">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-white/20 p-3 text-center ring-1 ring-white/35">
                  <Droplets size={18} className="mx-auto text-white/90" />
                  <p className="mt-1 text-lg font-black">
                    {Math.round(feedingMlAnimated)}
                  </p>
                  <p className="text-[11px] text-white/85">ml 奶量</p>
                </div>
                <div className="rounded-2xl bg-white/20 p-3 text-center ring-1 ring-white/35">
                  <Moon size={18} className="mx-auto text-white/90" />
                  <p className="mt-1 text-lg font-black">
                    {sleepHoursAnimated.toFixed(1)}
                  </p>
                  <p className="text-[11px] text-white/85">小时睡眠</p>
                </div>
                <div className="rounded-2xl bg-white/20 p-3 text-center ring-1 ring-white/35">
                  <Utensils size={18} className="mx-auto text-white/90" />
                  <p className="mt-1 text-lg font-black">
                    {Math.round(diaperCountAnimated)}
                  </p>
                  <p className="text-[11px] text-white/85">次尿布</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </Reveal>

        <Reveal delay={80} id="streak">
          <Card className="island-card bg-[#fffdf5]">
            <CardContent className="space-y-3 p-4">
              <TaskMonsters
                feeding={todayDone.feeding}
                sleep={todayDone.sleep}
                diaper={todayDone.diaper}
              />
              <div className="border-t-2 border-dashed border-[#e8dcc8]" />
              <StreakHeatmap logDates={logDates} />
            </CardContent>
          </Card>
        </Reveal>

        <Reveal delay={120}>
          <section className="space-y-2.5">
            <Card color="app-green" className="island-card p-3 text-white">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="rounded-2xl bg-white/25 p-2 text-white shadow-sm ring-1 ring-white/35">
                  <Droplets size={18} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white drop-shadow-sm">
                    喂养记录
                  </p>
                  <p className="text-xs text-white/85 mt-0.5">
                    记录喂奶、睡眠、排便
                  </p>
                </div>
              </div>
              <Button
                asChild
                variant="outline"
                className="h-10 border-white/70 bg-white/90 px-4 text-[#2f8f78] shadow-[0_5px_rgba(57,145,123,0.45)] hover:border-white hover:bg-white hover:text-[#247b67]"
              >
                <Link href="/record">去记录</Link>
              </Button>
            </div>
          </Card>

          <Card color="app-blue" className="island-card p-3 text-white">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="rounded-2xl bg-white/25 p-2 text-white shadow-sm ring-1 ring-white/35">
                  <BarChart3 size={18} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white drop-shadow-sm">
                    喂养统计
                  </p>
                  <p className="text-xs text-white/85 mt-0.5">
                    查看喂养、睡眠趋势图表
                  </p>
                </div>
              </div>
              <Button
                asChild
                variant="outline"
                className="h-10 border-white/70 bg-white/90 px-4 text-[#4f63c6] shadow-[0_5px_rgba(80,96,180,0.45)] hover:border-white hover:bg-white hover:text-[#4f63c6]"
              >
                <Link href="/stats">查看</Link>
              </Button>
            </div>
          </Card>
          </section>
        </Reveal>

        <Reveal delay={160} id="share">
          <ShareCard
            babyName={babyName}
            feedingMl={todaySummary.feedingMl}
            sleepHours={todaySummary.sleepMinutes / 60}
            diaperCount={todaySummary.diaperCount}
            birthday={babyBirthday}
            nextEventTitle={nextEvent?.title ?? null}
            nextEventDate={
              nextEvent ? format(parseISO(nextEvent.date), "M月d日") : null
            }
            nextEventType={
              nextEvent ? eventTypeMap[nextEvent.type].label : null
            }
          />
        </Reveal>

        {/* 浮动新增按钮 */}
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="float-glow fixed bottom-24 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#725d42] text-white active:scale-95 transition-transform"
          aria-label="新增成长事件"
        >
          <Plus size={28} strokeWidth={3} />
        </button>

        <Modal
          open={dialogOpen}
          title="新增成长事件"
          width="min(92vw, 380px)"
          typewriter={false}
          onClose={() => setDialogOpen(false)}
          footer={
            <div className="flex w-full gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setDialogOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                className="flex-1"
                onClick={handleCreateEvent}
              >
                保存事件
              </Button>
            </div>
          }
        >
          <div className="mb-3 text-sm text-[#9f927d]">
            记录体检、疫苗和宝宝成长大事件。
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="event-title">事件标题</Label>
              <Input
                id="event-title"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="例如：6月龄体检"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="event-date">日期</Label>
              <Input
                id="event-date"
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="event-type">事件类型</Label>
              <select
                id="event-type"
                value={eventType}
                onChange={(e) =>
                  setEventType(e.target.value as GrowthEventType)
                }
                className="flex h-10 w-full rounded-full border-2 border-[#c4b89e] bg-[#f7f3df] px-4 py-1 text-sm text-[#725d42] shadow-[0_3px_#d4c9b4] outline-none"
              >
                <option value="checkup">体检</option>
                <option value="vaccine">疫苗</option>
                <option value="milestone">大事件</option>
                <option value="custom">其他</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="event-notes">备注</Label>
              <textarea
                id="event-notes"
                value={eventNotes}
                onChange={(e) => setEventNotes(e.target.value)}
                className="min-h-20 w-full rounded-3xl border-2 border-[#c4b89e] bg-[#f7f3df] px-4 py-3 text-sm text-[#725d42] shadow-[0_3px_#d4c9b4] outline-none"
                placeholder="例如：身高68cm，体重8.3kg"
              />
            </div>
          </div>
        </Modal>

        <Dialog
          open={pendingDeleteId !== null}
          onOpenChange={(open) => {
            if (!open) setPendingDeleteId(null);
          }}
        >
          <DialogContent className="rounded-3xl">
            <DialogHeader>
              <DialogTitle>删除这条事件？</DialogTitle>
              <DialogDescription>
                删除后无法恢复，确定要删除这条成长事件吗？
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setPendingDeleteId(null)}
              >
                取消
              </Button>
              <Button
                variant="destructive"
                onClick={() =>
                  pendingDeleteId && handleDeleteEvent(pendingDeleteId)
                }
              >
                删除
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <CelebrationOverlay
          open={celebrating}
          onClose={() => setCelebrating(false)}
        />
      </div>
    </main>
  );
}
