"use client";

import { useRef } from "react";
import dynamic from "next/dynamic";
import { ExportButtons } from "@/components/reports/export-buttons";

// Dynamic imports for heavy chart components to save RAM
const SalesTrendChart = dynamic(() => import("@/components/charts/sales-trend-chart").then(m => m.SalesTrendChart), { ssr: false });
const ServiceStatusChart = dynamic(() => import("@/components/charts/service-status-chart").then(m => m.ServiceStatusChart), { ssr: false });
const CashflowChart = dynamic(() => import("@/components/charts/cashflow-chart").then(m => m.CashflowChart), { ssr: false });
const DeviceBrandChart = dynamic(() => import("@/components/charts/device-brand-chart").then(m => m.DeviceBrandChart), { ssr: false });
const TopProductsChart = dynamic(() => import("@/components/charts/top-products-chart").then(m => m.TopProductsChart), { ssr: false });

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/ui/page-header";
import { cn } from "@/lib/utils";
import type { SalesHistoryReport } from "@/lib/actions/activity-actions";
import {
    TrendingUp, TrendingDown, Wrench, Users, AlertTriangle,
    BarChart3, Wallet, Smartphone, Package, Activity, Zap,
    ArrowUpRight, ArrowDownRight, Calendar, Award, Sparkles,
    CreditCard, Banknote, Landmark, Receipt, Layers, UserCheck
} from "lucide-react";
import { format } from "date-fns";
import { tr } from "date-fns/locale";

interface RaporlarClientProps {
    stats: any;
    salesData: any[];
    serviceMetrics: any[];
    cashflow: any[];
    topProducts: any[];
    brandDistribution: any[];
    comparisonReport?: SalesHistoryReport;
    comparisonMode?: "TTD" | "FULL_MONTH";
    onComparisonModeChange?: (mode: "TTD" | "FULL_MONTH") => void;
    isRefreshing?: boolean;
}

const fmtCurrency = (val: number) =>
    `₺${Number(val || 0).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtCompactCurrency = (val: number) =>
    `₺${Number(val || 0).toLocaleString("tr-TR", { maximumFractionDigits: 0 })}`;

function DeltaBadge({
    value,
    invertColors = false,
    suffix = "%",
}: {
    value: number;
    invertColors?: boolean;
    suffix?: string;
}) {
    const rounded = Math.round(value * 10) / 10;
    const isPositive = rounded > 0;
    const isZero = rounded === 0;
    const isGood = invertColors ? !isPositive : isPositive;

    if (isZero) {
        return (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted/50 text-muted-foreground border border-border/50">
                0{suffix}
            </span>
        );
    }

    return (
        <span
            className={cn(
                "inline-flex items-center gap-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full border",
                isGood
                    ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                    : "text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20"
            )}
        >
            {isPositive ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {isPositive ? "+" : ""}
            {rounded}
            {suffix}
        </span>
    );
}

export function RaporlarClient({
    stats,
    salesData,
    serviceMetrics,
    cashflow,
    topProducts,
    brandDistribution,
    comparisonReport,
    comparisonMode = "TTD",
    onComparisonModeChange,
    isRefreshing = false,
}: RaporlarClientProps) {
    const dashboardRef = useRef<HTMLDivElement>(null!);

    const curr = comparisonReport?.periods?.current;
    const prev = comparisonReport?.periods?.previous;
    const twoAgo = comparisonReport?.periods?.twoAgo;
    const comparisons = comparisonReport?.comparisons;

    const currentRevenue = curr ? curr.revenue : Number(stats?.currentMonthRevenue || 0);
    const prevRevenue = prev ? prev.revenue : Number(stats?.prevMonthRevenue || 0);
    const revenueDelta = comparisons ? comparisons.revenueVsPrevious : Number(stats?.revenueGrowth || 0);

    const currentProfit = curr?.profit ?? 0;
    const prevProfit = prev?.profit ?? 0;
    const profitDelta = comparisons?.profitVsPrevious ?? 0;

    const currentExpense = curr?.expense ?? 0;
    const prevExpense = prev?.expense ?? 0;
    const expenseDelta = comparisons?.expenseVsPrevious ?? 0;

    const currentNetAfterExpense = currentProfit - currentExpense;
    const prevNetAfterExpense = prevProfit - prevExpense;

    const completedCurr = Number(stats?.completedServicesThisMonth || 0);
    const completedPrev = Number(stats?.completedServicesPrevMonth || 0);
    const serviceDelta =
        completedPrev > 0
            ? ((completedCurr - completedPrev) / completedPrev) * 100
            : completedCurr > 0
            ? 100
            : 0;

    const paymentChannels = [
        {
            key: "cash",
            label: "Nakit",
            icon: Banknote,
            color: "bg-emerald-500",
            textColor: "text-emerald-600 dark:text-emerald-400",
            curr: curr?.cashRevenue ?? 0,
            prev: prev?.cashRevenue ?? 0,
        },
        {
            key: "card",
            label: "Kredi Kartı",
            icon: CreditCard,
            color: "bg-blue-500",
            textColor: "text-blue-600 dark:text-blue-400",
            curr: curr?.cardRevenue ?? 0,
            prev: prev?.cardRevenue ?? 0,
        },
        {
            key: "transfer",
            label: "Havale / EFT",
            icon: Landmark,
            color: "bg-violet-500",
            textColor: "text-violet-600 dark:text-violet-400",
            curr: curr?.transferRevenue ?? 0,
            prev: prev?.transferRevenue ?? 0,
        },
        {
            key: "debt",
            label: "Veresiye",
            icon: Receipt,
            color: "bg-amber-500",
            textColor: "text-amber-600 dark:text-amber-400",
            curr: curr?.debtRevenue ?? 0,
            prev: prev?.debtRevenue ?? 0,
        },
    ];

    const totalChannelCurr = paymentChannels.reduce((s, c) => s + c.curr, 0);

    return (
        <div ref={dashboardRef} className="animate-in fade-in duration-700 space-y-4 sm:space-y-6">
            <PageHeader
                title="Raporlar & Analizler"
                description={format(new Date(), "d MMMM yyyy", { locale: tr }) + " • Bu ay ve geçen ay canlı karşılaştırma"}
                icon={BarChart3}
                badge={
                    <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1.5 bg-emerald-500/10 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border border-emerald-500/20">
                            <span className="relative flex h-1.5 w-1.5">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                            </span>
                            <span className="text-[9px] text-emerald-500 uppercase tracking-widest font-bold">
                                {isRefreshing ? "Güncelleniyor..." : "Gerçek Zamanlı"}
                            </span>
                        </div>
                    </div>
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {onComparisonModeChange && (
                            <div className="inline-flex rounded-xl bg-muted/40 p-1 border border-border/60">
                                <button
                                    type="button"
                                    onClick={() => onComparisonModeChange("TTD")}
                                    className={cn(
                                        "px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all",
                                        comparisonMode === "TTD"
                                            ? "bg-background text-primary shadow-sm"
                                            : "text-muted-foreground hover:text-foreground"
                                    )}
                                >
                                    Eşdeğer Gün (MTD)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onComparisonModeChange("FULL_MONTH")}
                                    className={cn(
                                        "px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all",
                                        comparisonMode === "FULL_MONTH"
                                            ? "bg-background text-primary shadow-sm"
                                            : "text-muted-foreground hover:text-foreground"
                                    )}
                                >
                                    Geçen Ay Tam
                                </button>
                            </div>
                        )}
                        <ExportButtons
                            dashboardRef={dashboardRef}
                            stats={stats}
                            salesData={salesData}
                            serviceMetrics={serviceMetrics}
                            cashflow={cashflow}
                            topProducts={topProducts}
                            brandDistribution={brandDistribution}
                        />
                    </div>
                }
            />

            {/* Dönem Bilgi Şeridi */}
            {curr && prev && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl border border-border/50 bg-card/60 backdrop-blur-md text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                        <span className="inline-flex items-center gap-1.5 font-bold text-foreground">
                            <Calendar className="h-3.5 w-3.5 text-primary" />
                            Bu Ay: <span className="text-primary">{curr.shortLabel}</span>
                        </span>
                        <span className="text-muted-foreground">vs</span>
                        <span className="inline-flex items-center gap-1.5 font-semibold text-muted-foreground">
                            Geçen Ay: <span className="text-foreground">{prev.shortLabel}</span>
                        </span>
                        {twoAgo && (
                            <>
                                <span className="text-muted-foreground hidden md:inline">•</span>
                                <span className="hidden md:inline-flex items-center gap-1 text-muted-foreground">
                                    2 Ay Önce ({twoAgo.shortLabel}): <strong className="text-foreground">{fmtCompactCurrency(twoAgo.revenue)}</strong>
                                </span>
                            </>
                        )}
                    </div>
                    <span className="text-[11px] text-muted-foreground font-medium">
                        {comparisonMode === "TTD"
                            ? "Ayın aynı gününe kadar birebir kıyaslama"
                            : "Bu ay (güncel) vs geçen ayın tamamı"}
                    </span>
                </div>
            )}

            {/* 1. Yönetici Özeti: Bu Ay vs Geçen Ay Ana KPI Kartları */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                {/* Net Satış (Ciro) */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm hover:shadow-md transition-all">
                    <CardContent className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="h-9 w-9 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-500">
                                    <TrendingUp className="h-4.5 w-4.5" />
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Net Satış (Ciro)</p>
                                    <p className="text-xl sm:text-2xl font-black text-blue-600 dark:text-blue-400 tabular-nums">
                                        {fmtCurrency(currentRevenue)}
                                    </p>
                                </div>
                            </div>
                            <DeltaBadge value={revenueDelta} />
                        </div>
                        <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                                Geçen Ay: <strong className="text-foreground tabular-nums">{fmtCurrency(prevRevenue)}</strong>
                            </span>
                            <span className="text-muted-foreground">
                                Bugün: <strong className="text-emerald-600 dark:text-emerald-400 tabular-nums">{fmtCompactCurrency(stats?.dailyRevenue || 0)}</strong>
                            </span>
                        </div>
                    </CardContent>
                </Card>

                {/* Net Satış Kârı */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm hover:shadow-md transition-all">
                    <CardContent className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="h-9 w-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
                                    <Wallet className="h-4.5 w-4.5" />
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Net Satış Kârı</p>
                                    <p className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                                        +{fmtCurrency(currentProfit)}
                                    </p>
                                </div>
                            </div>
                            <DeltaBadge value={profitDelta} />
                        </div>
                        <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                                Geçen Ay: <strong className="text-foreground tabular-nums">{fmtCurrency(prevProfit)}</strong>
                            </span>
                            <span className="text-muted-foreground">
                                Kâr Marjı: <strong className="text-emerald-600 dark:text-emerald-400">%{Math.round((curr?.profitMargin || 0) * 10) / 10}</strong>
                            </span>
                        </div>
                    </CardContent>
                </Card>

                {/* Toplam Gider & Net Kalan */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm hover:shadow-md transition-all">
                    <CardContent className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="h-9 w-9 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500">
                                    <TrendingDown className="h-4.5 w-4.5" />
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Toplam Gider</p>
                                    <p className="text-xl sm:text-2xl font-black text-rose-600 dark:text-rose-400 tabular-nums">
                                        -{fmtCurrency(currentExpense)}
                                    </p>
                                </div>
                            </div>
                            <DeltaBadge value={expenseDelta} invertColors />
                        </div>
                        <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                                Geçen Ay: <strong className="text-foreground tabular-nums">{fmtCurrency(prevExpense)}</strong>
                            </span>
                            <span className="text-muted-foreground">
                                Kâr - Gider:{" "}
                                <strong className={cn("tabular-nums", currentNetAfterExpense >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
                                    {fmtCompactCurrency(currentNetAfterExpense)}
                                </strong>
                            </span>
                        </div>
                    </CardContent>
                </Card>

                {/* İşlem Adedi & Ortalama Sepet */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm hover:shadow-md transition-all">
                    <CardContent className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="h-9 w-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500">
                                    <BarChart3 className="h-4.5 w-4.5" />
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Satış Adedi & Sepet</p>
                                    <p className="text-xl sm:text-2xl font-black text-foreground tabular-nums">
                                        {curr?.saleCount ?? 0} <span className="text-xs font-semibold text-muted-foreground">satış ({curr?.itemCount ?? 0} ürün)</span>
                                    </p>
                                </div>
                            </div>
                            <DeltaBadge value={comparisons?.saleCountVsPrevious ?? 0} />
                        </div>
                        <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                                Geçen Ay: <strong className="text-foreground">{prev?.saleCount ?? 0} satış</strong>
                            </span>
                            <span className="text-muted-foreground">
                                Ort. Sepet: <strong className="text-foreground tabular-nums">{fmtCompactCurrency(curr?.averageSale ?? 0)}</strong>
                            </span>
                        </div>
                    </CardContent>
                </Card>

                {/* Servis & Müşteri */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm hover:shadow-md transition-all">
                    <CardContent className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="h-9 w-9 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center text-violet-500">
                                    <Wrench className="h-4.5 w-4.5" />
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Tamamlanan Servis</p>
                                    <p className="text-xl sm:text-2xl font-black text-violet-600 dark:text-violet-400 tabular-nums">
                                        {completedCurr} <span className="text-xs font-semibold text-muted-foreground">cihaz ({stats?.activeServices ?? 0} aktif)</span>
                                    </p>
                                </div>
                            </div>
                            <DeltaBadge value={serviceDelta} />
                        </div>
                        <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                                Geçen Ay: <strong className="text-foreground">{completedPrev} cihaz</strong>
                            </span>
                            <span className="text-muted-foreground">
                                Müşteri: <strong className="text-foreground">{stats?.totalCustomers ?? 0}</strong> (+{stats?.newCustomersThisMonth ?? 0} yeni)
                            </span>
                        </div>
                    </CardContent>
                </Card>

                {/* Stok Durumu & Kritik Uyarı */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm hover:shadow-md transition-all">
                    <CardContent className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="h-9 w-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-500">
                                    <Package className="h-4.5 w-4.5" />
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Envanter & Kritik Stok</p>
                                    <p className="text-xl sm:text-2xl font-black text-foreground tabular-nums">
                                        {fmtCompactCurrency(stats?.totalStockValue || 0)}
                                    </p>
                                </div>
                            </div>
                            <Badge
                                variant="outline"
                                className={cn(
                                    "text-[10px] font-bold",
                                    (stats?.criticalStockCount ?? 0) > 0
                                        ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                                        : "bg-emerald-500/10 text-emerald-600 border-emerald-500/30"
                                )}
                            >
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                {stats?.criticalStockCount ?? 0} Kritik
                            </Badge>
                        </div>
                        <div className="pt-2.5 border-t border-border/40 flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                                Çeşit: <strong className="text-foreground">{stats?.totalProducts ?? 0} ürün</strong>
                            </span>
                            <span className="text-muted-foreground">
                                Toplam Stok: <strong className="text-foreground">{stats?.totalStockUnits ?? 0} adet</strong>
                            </span>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* 2. Ödeme Kanalları Kıyaslaması + En İyi Gün & Akıllı İçgörüler */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 sm:gap-5">
                {/* Ödeme Kanalları (Bu Ay vs Geçen Ay) */}
                <Card className="lg:col-span-2 rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm">
                    <CardHeader className="p-4 sm:p-5 pb-2 border-b border-border/40 flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="text-sm sm:text-base font-bold uppercase tracking-tight">
                                Ödeme Kanalları (Bu Ay vs Geçen Ay)
                            </CardTitle>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                                Tahsilat yöntemlerine göre ciro dağılımı
                            </p>
                        </div>
                        <span className="text-xs font-bold text-muted-foreground">
                            Toplam: <strong className="text-foreground">{fmtCompactCurrency(totalChannelCurr)}</strong>
                        </span>
                    </CardHeader>
                    <CardContent className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        {paymentChannels.map((ch) => {
                            const Icon = ch.icon;
                            const share = totalChannelCurr > 0 ? Math.round((ch.curr / totalChannelCurr) * 100) : 0;
                            const diffPct =
                                ch.prev > 0
                                    ? ((ch.curr - ch.prev) / ch.prev) * 100
                                    : ch.curr > 0
                                    ? 100
                                    : 0;
                            return (
                                <div key={ch.key} className="p-3.5 rounded-2xl border border-border/50 bg-background/50 space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="flex items-center gap-2 text-xs font-bold text-foreground">
                                            <Icon className={cn("h-4 w-4", ch.textColor)} />
                                            {ch.label}
                                        </span>
                                        <DeltaBadge value={diffPct} />
                                    </div>
                                    <div className="flex items-baseline justify-between">
                                        <span className={cn("text-base font-black tabular-nums", ch.textColor)}>
                                            {fmtCurrency(ch.curr)}
                                        </span>
                                        <span className="text-[11px] text-muted-foreground font-semibold">%{share} pay</span>
                                    </div>
                                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                        <div className={cn("h-full rounded-full transition-all", ch.color)} style={{ width: `${share}%` }} />
                                    </div>
                                    <p className="text-[11px] text-muted-foreground">
                                        Geçen Ay: <strong className="text-foreground tabular-nums">{fmtCurrency(ch.prev)}</strong>
                                    </p>
                                </div>
                            );
                        })}
                    </CardContent>
                </Card>

                {/* En İyi Gün + Akıllı İçgörüler */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm flex flex-col">
                    <CardHeader className="p-4 sm:p-5 pb-2 border-b border-border/40">
                        <CardTitle className="text-sm sm:text-base font-bold uppercase tracking-tight flex items-center gap-2">
                            <Sparkles className="h-4 w-4 text-amber-500" />
                            Öne Çıkanlar & İçgörüler
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 sm:p-5 space-y-3 flex-1">
                        {comparisonReport?.bestDay && (
                            <div className="p-3 rounded-2xl border border-amber-500/25 bg-amber-500/5 space-y-1">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
                                        <Award className="h-3.5 w-3.5" /> Ayın En İyi Günü
                                    </span>
                                    <span className="text-[11px] font-bold text-foreground">
                                        {comparisonReport.bestDay.dateFormatted} ({comparisonReport.bestDay.dayName})
                                    </span>
                                </div>
                                <div className="flex items-center justify-between text-xs pt-0.5">
                                    <span className="font-black text-foreground tabular-nums">
                                        {fmtCurrency(comparisonReport.bestDay.revenue)}
                                    </span>
                                    <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                        Kâr: +{fmtCompactCurrency(comparisonReport.bestDay.profit)} ({comparisonReport.bestDay.count} işlem)
                                    </span>
                                </div>
                            </div>
                        )}

                        <div className="space-y-2">
                            {(comparisonReport?.smartInsights || []).slice(0, 3).map((ins, idx) => (
                                <div
                                    key={idx}
                                    className={cn(
                                        "p-2.5 rounded-xl border text-xs",
                                        ins.tone === "positive"
                                            ? "border-emerald-500/20 bg-emerald-500/5"
                                            : ins.tone === "warning"
                                            ? "border-rose-500/20 bg-rose-500/5"
                                            : "border-border/50 bg-muted/20"
                                    )}
                                >
                                    <p className="font-bold text-foreground">{ins.title}</p>
                                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">{ins.text}</p>
                                </div>
                            ))}
                            {(!comparisonReport?.smartInsights || comparisonReport.smartInsights.length === 0) && (
                                <p className="text-xs text-muted-foreground">Bu dönem için yeterli veri oluştuğunda akıllı içgörüler burada listelenir.</p>
                            )}
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* 3. Ana Grafikler: Bento Grid */}
            <div className="grid lg:grid-cols-3 gap-3.5 sm:gap-5">
                {/* Satış Trendi - 2 cols */}
                <Card data-chart="sales-trend" className="lg:col-span-2 rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm overflow-hidden flex flex-col">
                    <CardHeader className="flex flex-row items-center justify-between border-b border-border/40 p-4 sm:p-5 pb-3">
                        <div>
                            <CardTitle className="font-semibold text-sm sm:text-base tracking-tight uppercase">Günlük Satış Trendi</CardTitle>
                            <p className="text-[10px] text-muted-foreground/70 uppercase tracking-widest mt-0.5">Bu ayın günlük satış performansı</p>
                        </div>
                        <div className="flex items-center gap-1.5 bg-blue-500/10 px-2.5 py-1 rounded-xl border border-blue-500/20">
                            <Activity className="h-3 w-3 text-blue-500 animate-pulse" />
                            <span className="text-[9px] text-blue-500 uppercase tracking-tighter font-bold">Canlı</span>
                        </div>
                    </CardHeader>
                    <CardContent className="p-3 sm:p-5 pt-3 h-[240px] sm:h-[300px]">
                        <SalesTrendChart data={salesData} />
                    </CardContent>
                </Card>

                {/* Servis Dağılımı - 1 col */}
                <Card data-chart="service-status" className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm overflow-hidden flex flex-col">
                    <CardHeader className="border-b border-border/40 p-4 sm:p-5 pb-3">
                        <CardTitle className="font-semibold text-sm sm:text-base tracking-tight uppercase">Servis Durum Dağılımı</CardTitle>
                        <p className="text-[10px] text-muted-foreground/70 uppercase tracking-widest mt-0.5">Statü bazlı analiz</p>
                    </CardHeader>
                    <CardContent className="p-3 sm:p-5 pt-3 flex-1">
                        <ServiceStatusChart data={serviceMetrics} />
                    </CardContent>
                </Card>

                {/* Nakit Akışı - 2 cols */}
                <Card data-chart="cashflow" className="lg:col-span-2 rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm overflow-hidden flex flex-col">
                    <CardHeader className="flex flex-row items-center justify-between border-b border-border/40 p-4 sm:p-5 pb-3">
                        <div>
                            <CardTitle className="font-semibold text-sm sm:text-base tracking-tight uppercase">Nakit Akışı</CardTitle>
                            <p className="text-[10px] text-muted-foreground/70 uppercase tracking-widest mt-0.5">Gelir vs Gider karşılaştırması</p>
                        </div>
                        <div className="flex items-center gap-3">
                            <div className="flex items-center gap-1.5">
                                <div className="h-2 w-2 rounded-full bg-emerald-500" />
                                <span className="text-[10px] text-muted-foreground uppercase font-medium">Gelir</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="h-2 w-2 rounded-full bg-red-500" />
                                <span className="text-[10px] text-muted-foreground uppercase font-medium">Gider</span>
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent className="p-3 sm:p-5 pt-3 h-[240px] sm:h-[300px]">
                        <CashflowChart data={cashflow} />
                    </CardContent>
                </Card>

                {/* Cihaz Marka Dağılımı - 1 col */}
                <Card data-chart="device-brand" className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm overflow-hidden flex flex-col">
                    <CardHeader className="border-b border-border/40 p-4 sm:p-5 pb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="h-8 w-8 rounded-xl bg-violet-500/10 flex items-center justify-center border border-violet-500/20">
                                <Smartphone className="h-4 w-4 text-violet-500" />
                            </div>
                            <div>
                                <CardTitle className="font-semibold text-sm sm:text-base tracking-tight uppercase">Cihaz Markaları</CardTitle>
                                <p className="text-[10px] text-muted-foreground/70 uppercase tracking-widest mt-0.5">Servis bazlı dağılım</p>
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent className="p-3 sm:p-5 pt-3 flex-1">
                        {brandDistribution.length > 0 ? (
                            <DeviceBrandChart data={brandDistribution} />
                        ) : (
                            <div className="flex flex-col items-center justify-center h-40 text-center gap-3">
                                <Smartphone className="h-12 w-12 text-muted-foreground/20" />
                                <p className="text-sm text-muted-foreground/50 uppercase tracking-wide">Henüz Veri Yok</p>
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* 4. Kategori, Personel & En Kârlı Ürünler Detay Grid'i */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 sm:gap-5">
                {/* Kategori Bazlı Ciro & Kâr */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm">
                    <CardHeader className="p-4 sm:p-5 pb-2 border-b border-border/40 flex flex-row items-center justify-between">
                        <CardTitle className="text-sm sm:text-base font-bold uppercase tracking-tight flex items-center gap-2">
                            <Layers className="h-4 w-4 text-indigo-500" />
                            Kategori Performansı (Bu Ay)
                        </CardTitle>
                        <Badge variant="outline" className="text-[10px] font-bold">
                            {comparisonReport?.topCategories?.length || 0} Kategori
                        </Badge>
                    </CardHeader>
                    <CardContent className="p-4 sm:p-5 space-y-2.5 max-h-[320px] overflow-y-auto custom-scrollbar">
                        {(comparisonReport?.topCategories || []).map((cat, idx) => (
                            <div key={idx} className="space-y-1">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-foreground truncate pr-2">{cat.name}</span>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="font-bold text-foreground tabular-nums">{fmtCompactCurrency(cat.revenue)}</span>
                                        <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                            +{fmtCompactCurrency(cat.profit)}
                                        </span>
                                    </div>
                                </div>
                                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                    <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${Math.min(100, Math.round(cat.share))}%` }} />
                                </div>
                            </div>
                        ))}
                        {(!comparisonReport?.topCategories || comparisonReport.topCategories.length === 0) && (
                            <p className="text-xs text-muted-foreground">Bu ay kategori bazlı satış verisi bulunamadı.</p>
                        )}
                    </CardContent>
                </Card>

                {/* Personel Performansı */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm">
                    <CardHeader className="p-4 sm:p-5 pb-2 border-b border-border/40">
                        <CardTitle className="text-sm sm:text-base font-bold uppercase tracking-tight flex items-center gap-2">
                            <UserCheck className="h-4 w-4 text-emerald-500" />
                            Personel Performansı (Bu Ay)
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 sm:p-5 space-y-2.5">
                        {(comparisonReport?.staffPerformance || []).slice(0, 5).map((st) => (
                            <div key={st.id} className="flex items-center justify-between p-2.5 rounded-xl border border-border/40 bg-background/50 text-xs">
                                <div className="min-w-0">
                                    <p className="font-bold text-foreground truncate">{st.name}</p>
                                    <p className="text-[11px] text-muted-foreground">{st.saleCount} satış işlemi</p>
                                </div>
                                <div className="text-right shrink-0">
                                    <p className="font-black text-foreground tabular-nums">{fmtCompactCurrency(st.revenue)}</p>
                                    <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                        Kâr: +{fmtCompactCurrency(st.profit)}
                                    </p>
                                </div>
                            </div>
                        ))}
                        {(!comparisonReport?.staffPerformance || comparisonReport.staffPerformance.length === 0) && (
                            <p className="text-xs text-muted-foreground">Bu ay personel satış verisi bulunamadı.</p>
                        )}
                    </CardContent>
                </Card>

                {/* En Çok Kâr Getiren Ürünler (Bu Ay) */}
                <Card className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm">
                    <CardHeader className="p-4 sm:p-5 pb-2 border-b border-border/40">
                        <CardTitle className="text-sm sm:text-base font-bold uppercase tracking-tight flex items-center gap-2">
                            <Zap className="h-4 w-4 text-amber-500" />
                            Bu Ay En Çok Satan & Kâr Getirenler
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 sm:p-5 space-y-2.5">
                        {(comparisonReport?.topProducts || []).slice(0, 5).map((p, idx) => (
                            <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl border border-border/40 bg-background/50 text-xs">
                                <div className="min-w-0 pr-2">
                                    <p className="font-bold text-foreground truncate">{p.name}</p>
                                    <p className="text-[11px] text-muted-foreground">{p.quantity} adet • %{Math.round(p.margin)} marj</p>
                                </div>
                                <div className="text-right shrink-0">
                                    <p className="font-black text-foreground tabular-nums">{fmtCompactCurrency(p.revenue)}</p>
                                    <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                        Kâr: +{fmtCompactCurrency(p.profit)}
                                    </p>
                                </div>
                            </div>
                        ))}
                        {(!comparisonReport?.topProducts || comparisonReport.topProducts.length === 0) && (
                            <p className="text-xs text-muted-foreground">Bu ay ürün satış verisi bulunamadı.</p>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* 5. En Çok Satan Ürünler Grafiği (Genel Top 6) */}
            <Card data-chart="top-products" className="rounded-2xl sm:rounded-3xl bg-card/70 backdrop-blur-xl border-border/50 shadow-sm overflow-hidden flex flex-col">
                <CardHeader className="flex flex-row items-center justify-between border-b border-border/40 p-4 sm:p-5 pb-3">
                    <div className="flex items-center gap-3">
                        <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl bg-amber-500/10 flex items-center justify-center border border-amber-500/20">
                            <Package className="h-4 w-4 sm:h-4.5 sm:w-4.5 text-amber-500" />
                        </div>
                        <div>
                            <CardTitle className="font-semibold text-sm sm:text-base tracking-tight uppercase">En Çok Satan Ürünler (Genel)</CardTitle>
                            <p className="text-[10px] text-muted-foreground/70 uppercase tracking-widest mt-0.5">Satış adedi bazlı sıralama</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 bg-amber-500/10 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl border border-amber-500/20">
                        <Zap className="h-3.5 w-3.5 text-amber-500" />
                        <span className="text-[9px] text-amber-500 uppercase tracking-tighter font-bold">Top 6</span>
                    </div>
                </CardHeader>
                <CardContent className="p-3 sm:p-5 pt-3">
                    {topProducts.length > 0 ? (
                        <TopProductsChart data={topProducts} />
                    ) : (
                        <div className="flex flex-col items-center justify-center h-40 text-center gap-3">
                            <Package className="h-12 w-12 text-muted-foreground/20" />
                            <p className="text-sm text-muted-foreground/50 uppercase tracking-wide">Satış Verisi Bulunamadı</p>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
