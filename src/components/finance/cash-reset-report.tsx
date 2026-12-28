"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
    ArchiveRestore,
    CalendarDays,
    Wallet,
    Archive,
    Search,
    ChevronLeft,
    ChevronRight,
    SlidersHorizontal,
    TrendingUp,
    TrendingDown,
    ArrowUpRight,
} from "lucide-react";
import { getCashRegisterResetReport } from "@/lib/actions/finance-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useDashboardData } from "@/lib/context/dashboard-data-context";
import { cn } from "@/lib/utils";
import { CashResetModal } from "./cash-reset-modal";
import { CashResetDetailModal } from "./cash-reset-detail-modal";

const periods = [
    { value: "ALL", label: "Tümü" },
    { value: "MONTH", label: "Bu Ay" },
    { value: "WEEK", label: "Haftalık" },
    { value: "DAY", label: "Günlük" },
] as const;

export function CashResetReport() {
    const [period, setPeriod] = useState<"ALL" | "MONTH" | "WEEK" | "DAY">("ALL");
    const [selectedMonthYear, setSelectedMonthYear] = useState<string>("ALL");
    const [accountId, setAccountId] = useState("ALL");
    const [searchQuery, setSearchQuery] = useState("");
    const [showFilters, setShowFilters] = useState(false);
    const carouselRef = useRef<HTMLDivElement>(null);

    const { defaultCurrency, rates } = useDashboardData();
    const usdRate = Number(rates?.usd) > 0 ? Number(rates.usd) : 34;
    const symbol = defaultCurrency === "USD" ? "$" : "₺";

    const filterYear = selectedMonthYear !== "ALL" ? Number(selectedMonthYear.split("-")[0]) : undefined;
    const filterMonth = selectedMonthYear !== "ALL" ? Number(selectedMonthYear.split("-")[1]) : undefined;

    const { data, isPending } = useQuery({
        queryKey: ["cash-reset-report", period, accountId, filterYear, filterMonth],
        queryFn: () =>
            getCashRegisterResetReport({
                period: selectedMonthYear !== "ALL" ? undefined : period,
                year: filterYear,
                month: filterMonth,
                accountId: accountId === "ALL" ? undefined : accountId,
            }),
    });

    const resets = data?.resets || [];
    const accounts = data?.accounts || [];
    const cumulative = data?.cumulative || {
        totalArchivedBalance: 0,
        totalIncome: 0,
        totalExpense: 0,
        netPocket: 0,
        totalSalesVolume: 0,
        totalSalesProfit: 0,
    };

    const filteredResets = useMemo(() => {
        if (!searchQuery.trim()) return resets;
        const q = searchQuery.toLowerCase();
        return resets.filter(
            (r: any) =>
                r.title?.toLowerCase().includes(q) ||
                r.summary?.monthLabel?.toLowerCase().includes(q) ||
                r.notes?.toLowerCase().includes(q) ||
                r.accounts?.some((a: any) => a.accountName?.toLowerCase().includes(q))
        );
    }, [resets, searchQuery]);

    const formatMoney = (val: number) => {
        const converted = defaultCurrency === "USD" ? val / usdRate : val;
        return `${symbol}${converted.toLocaleString("tr-TR", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })}`;
    };

    const monthOptions = useMemo(() => {
        const set = new Set<string>();
        const now = new Date();
        for (let i = 0; i < 14; i++) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
        }
        resets.forEach((r: any) => {
            if (r.createdAt) {
                const d = new Date(r.createdAt);
                set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
            }
        });

        const list = Array.from(set).sort().reverse();
        const monthNames = [
            "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
            "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
        ];
        return list.map((val) => {
            const [y, m] = val.split("-");
            return { value: val, label: `${monthNames[Number(m) - 1]} ${y}` };
        });
    }, [resets]);

    const scrollCarousel = (dir: "left" | "right") => {
        if (!carouselRef.current) return;
        const amount = dir === "left" ? -280 : 280;
        carouselRef.current.scrollBy({ left: amount, behavior: "smooth" });
    };

    const totalArchived = useMemo(
        () => filteredResets.reduce((sum: number, r: any) => sum + Number(r.totalBalance || 0), 0),
        [filteredResets]
    );

    return (
        <section className="rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl p-4 space-y-3.5 shadow-sm">
            {/* Kompakt Üst Başlık & Aksiyonlar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                    <div className="h-9 w-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center shrink-0">
                        <ArchiveRestore className="h-4 w-4 text-indigo-500" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="font-bold text-sm text-foreground tracking-tight">
                                Kasa Sıfırlama & Arşiv Geçmişi
                            </h2>
                            <Badge
                                variant="outline"
                                className="text-[9px] font-bold bg-indigo-500/10 text-indigo-500 border-indigo-500/20 px-1.5 py-0 h-4"
                            >
                                {filteredResets.length} Dönem
                            </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                            Detaylı gelir-gider özeti ve kısayollar için ay kartına tıklayın
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowFilters((v) => !v)}
                        className={cn(
                            "h-8 px-2.5 rounded-xl text-[11px] font-bold gap-1.5",
                            showFilters && "bg-indigo-500/10 border-indigo-500/30 text-indigo-500"
                        )}
                    >
                        <SlidersHorizontal className="h-3 w-3" />
                        <span>Filtrele</span>
                    </Button>

                    <CashResetModal
                        defaultTab="MONTH"
                        trigger={
                            <Button className="h-8 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] gap-1.5 shadow-sm">
                                <CalendarDays className="h-3.5 w-3.5" />
                                <span>Ay Kapat</span>
                            </Button>
                        }
                    />
                    <CashResetModal
                        defaultTab="LIVE"
                        trigger={
                            <Button
                                variant="outline"
                                className="h-8 px-3 rounded-xl border-rose-500/30 text-rose-500 hover:bg-rose-500/10 font-bold text-[11px] gap-1.5"
                            >
                                <Archive className="h-3.5 w-3.5" />
                                <span>Kasaları Sıfırla</span>
                            </Button>
                        }
                    />
                </div>
            </div>

            {/* Geçmiş Aylar Kümülatif Özet Şeridi (Cebimizdeki Kuruşuna Kadar) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 px-3 py-2">
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-indigo-500">
                        <span>Arşivlenen (Kasa)</span>
                        <Wallet className="h-3 w-3" />
                    </div>
                    <p className="text-sm sm:text-base font-black text-foreground tabular-nums mt-0.5">
                        {formatMoney(totalArchived)}
                    </p>
                </div>

                <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 px-3 py-2">
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-blue-500">
                        <span>Net Satış (Ciro)</span>
                        <TrendingUp className="h-3 w-3" />
                    </div>
                    <p className="text-sm sm:text-base font-black text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
                        {formatMoney(Number(cumulative.totalSalesVolume || 0))}
                    </p>
                </div>

                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        <span>Net Satış Kârı</span>
                        <TrendingUp className="h-3 w-3" />
                    </div>
                    <p className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                        +{formatMoney(Number(cumulative.totalSalesProfit || 0))}
                    </p>
                </div>

                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-emerald-500">
                        <span>Toplam Gelir</span>
                        <TrendingUp className="h-3 w-3" />
                    </div>
                    <p className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                        +{formatMoney(cumulative.totalIncome)}
                    </p>
                </div>

                <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-3 py-2">
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-rose-500">
                        <span>Toplam Gider</span>
                        <TrendingDown className="h-3 w-3" />
                    </div>
                    <p className="text-sm sm:text-base font-black text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
                        -{formatMoney(cumulative.totalExpense)}
                    </p>
                </div>

                <div className="rounded-xl border border-border/60 bg-muted/20 px-3 py-2">
                    <div className="flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                        <span>Dönem Net Fark</span>
                        <ArchiveRestore className="h-3 w-3" />
                    </div>
                    <p className="text-sm sm:text-base font-black text-foreground tabular-nums mt-0.5">
                        {formatMoney(cumulative.netPocket)}
                    </p>
                </div>
            </div>

            {/* Açılır Filtre Barı */}
            {showFilters && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/40 animate-in fade-in duration-150">
                    <div className="flex rounded-lg bg-muted/40 p-0.5 border border-border/50">
                        {periods.map((item) => (
                            <button
                                key={item.value}
                                type="button"
                                onClick={() => {
                                    setPeriod(item.value);
                                    setSelectedMonthYear("ALL");
                                }}
                                className={cn(
                                    "h-7 rounded-md text-[11px] font-bold px-2.5 transition-all",
                                    period === item.value && selectedMonthYear === "ALL"
                                        ? "bg-background text-indigo-500 shadow-2xs"
                                        : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>

                    <div className="w-[150px]">
                        <Select value={selectedMonthYear} onValueChange={setSelectedMonthYear}>
                            <SelectTrigger className="h-8 rounded-lg text-[11px] bg-background/80 border-border/60">
                                <SelectValue placeholder="Ay Seçimi" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="ALL" className="text-xs">Tüm Aylar</SelectItem>
                                {monthOptions.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value} className="text-xs">
                                        {opt.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="w-[150px]">
                        <Select value={accountId} onValueChange={setAccountId}>
                            <SelectTrigger className="h-8 rounded-lg text-[11px] bg-background/80 border-border/60">
                                <SelectValue placeholder="Hesap" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="ALL" className="text-xs">Tüm Hesaplar</SelectItem>
                                {accounts.map((account: any) => (
                                    <SelectItem key={account.id} value={account.id} className="text-xs">
                                        {account.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="relative flex-1 min-w-[140px]">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
                        <Input
                            placeholder="Ay veya not ara..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="h-8 pl-7 text-[11px] rounded-lg bg-background/80 border-border/60"
                        />
                    </div>
                </div>
            )}

            {/* Yatay Kapanış Carousel (Sadece Ay ve Kapanış Tutarı) */}
            {isPending ? (
                <div className="h-20 rounded-xl bg-muted/30 animate-pulse" />
            ) : filteredResets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/70 py-5 px-4 text-center">
                    <p className="text-xs font-semibold text-muted-foreground">
                        Kayıtlı dönem kapanışı bulunmuyor.
                    </p>
                </div>
            ) : (
                <div className="relative group/carousel">
                    {filteredResets.length > 3 && (
                        <>
                            <button
                                type="button"
                                onClick={() => scrollCarousel("left")}
                                className="hidden sm:flex absolute -left-2 top-1/2 -translate-y-1/2 z-10 h-7 w-7 rounded-full bg-background/95 border border-border shadow-md items-center justify-center text-muted-foreground hover:text-foreground opacity-0 group-hover/carousel:opacity-100 transition-opacity"
                                aria-label="Sola kaydır"
                            >
                                <ChevronLeft className="h-4 w-4" />
                            </button>
                            <button
                                type="button"
                                onClick={() => scrollCarousel("right")}
                                className="hidden sm:flex absolute -right-2 top-1/2 -translate-y-1/2 z-10 h-7 w-7 rounded-full bg-background/95 border border-border shadow-md items-center justify-center text-muted-foreground hover:text-foreground opacity-0 group-hover/carousel:opacity-100 transition-opacity"
                                aria-label="Sağa kaydır"
                            >
                                <ChevronRight className="h-4 w-4" />
                            </button>
                        </>
                    )}

                    <div
                        ref={carouselRef}
                        className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory pb-1 no-scrollbar"
                    >
                        {filteredResets.map((reset: any) => {
                            const periodTag =
                                reset.periodType === "MONTH"
                                    ? "Aylık"
                                    : reset.periodType === "WEEK"
                                    ? "Haftalık"
                                    : reset.periodType === "DAY"
                                    ? "Günlük"
                                    : "Manuel";
                            const displayTitle = reset.summary?.monthLabel || reset.title;

                            return (
                                <CashResetDetailModal key={reset.id} reset={reset}>
                                    <button
                                        type="button"
                                        className="min-w-[195px] sm:min-w-[215px] snap-start rounded-xl border border-border/60 bg-background/70 hover:bg-indigo-500/5 hover:border-indigo-500/40 p-3 text-left transition-all cursor-pointer group flex flex-col justify-between gap-2 shrink-0"
                                    >
                                        <div className="flex items-center justify-between gap-2 w-full">
                                            <span className="text-xs font-bold text-foreground group-hover:text-indigo-500 transition-colors truncate">
                                                {displayTitle}
                                            </span>
                                            <Badge
                                                variant="outline"
                                                className="text-[9px] font-bold px-1.5 py-0 h-4 border-indigo-500/20 text-indigo-500 bg-indigo-500/5 shrink-0"
                                            >
                                                {periodTag}
                                            </Badge>
                                        </div>

                                        <div className="flex items-end justify-between w-full">
                                            <div>
                                                <span className="text-[9px] uppercase tracking-wider text-muted-foreground font-semibold block">
                                                    Kapanış Bakiyesi
                                                </span>
                                                <span className="text-base font-black text-foreground tabular-nums">
                                                    {formatMoney(Number(reset.totalBalance || 0))}
                                                </span>
                                            </div>
                                            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground/50 group-hover:text-indigo-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                                        </div>

                                        <div className="pt-1.5 border-t border-border/40 grid grid-cols-3 gap-1 w-full text-[10px]">
                                            <div className="min-w-0">
                                                <span className="text-[8px] uppercase text-muted-foreground block">Ciro</span>
                                                <span className="font-bold text-blue-600 dark:text-blue-400 tabular-nums truncate block">
                                                    {formatMoney(Number(reset.summary?.salesVolume || 0))}
                                                </span>
                                            </div>
                                            <div className="min-w-0">
                                                <span className="text-[8px] uppercase text-muted-foreground block">Kâr</span>
                                                <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums truncate block">
                                                    +{formatMoney(Number(reset.summary?.salesProfit || 0))}
                                                </span>
                                            </div>
                                            <div className="min-w-0">
                                                <span className="text-[8px] uppercase text-muted-foreground block">Gider</span>
                                                <span className="font-bold text-rose-600 dark:text-rose-400 tabular-nums truncate block">
                                                    -{formatMoney(Number(reset.summary?.totalExpense || 0))}
                                                </span>
                                            </div>
                                        </div>
                                    </button>
                                </CashResetDetailModal>
                            );
                        })}
                    </div>
                </div>
            )}
        </section>
    );
}
