"use client";

import { useState } from "react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { format } from "date-fns";
import { tr } from "date-fns/locale";
import {
    CalendarDays,
    ArchiveRestore,
    Wallet,
    Landmark,
    CreditCard,
    Printer,
    Trash2,
    TrendingUp,
    TrendingDown,
    ArrowUpRight,
    ArrowDownRight,
    ArrowRight,
    ShoppingCart,
    Loader2,
    RotateCcw,
    AlertTriangle,
} from "lucide-react";
import { useDashboardData } from "@/lib/context/dashboard-data-context";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { deleteCashRegisterReset } from "@/lib/actions/finance-actions";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";

export function CashResetDetailModal({
    reset,
    children,
}: {
    reset: any;
    children: React.ReactNode;
}) {
    const { defaultCurrency, rates } = useDashboardData();
    const usdRate = Number(rates?.usd) > 0 ? Number(rates.usd) : 34;
    const symbol = defaultCurrency === "USD" ? "$" : "₺";
    const [open, setOpen] = useState(false);
    const [showDeleteOptions, setShowDeleteOptions] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const queryClient = useQueryClient();

    const convertVal = (val: number) =>
        defaultCurrency === "USD" ? val / usdRate : val;

    const formatMoney = (val: number) =>
        `${symbol}${convertVal(val).toLocaleString("tr-TR", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })}`;

    const iconFor = (type: string) => {
        if (type === "BANK") return Landmark;
        if (type === "POS" || type === "CREDIT_CARD") return CreditCard;
        return Wallet;
    };

    const handlePrint = () => {
        window.print();
    };

    const handleNavigateToHistory = (typeFilter: "ALL" | "INCOME" | "EXPENSE") => {
        const refDate = new Date(reset.createdAt);
        const monthKey =
            reset.summary?.monthKey ||
            `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, "0")}`;

        setOpen(false);
        setTimeout(() => {
            window.dispatchEvent(
                new CustomEvent("finance:filter-history", {
                    detail: { monthKey, typeFilter },
                })
            );
            const el = document.getElementById("transaction-history-section");
            if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        }, 120);
    };

    const handleDelete = async (mode: "CARRY_OVER" | "DELETE_ONLY") => {
        setIsDeleting(true);
        try {
            const res = await deleteCashRegisterReset(reset.id, mode);
            if (res.success) {
                toast.success(
                    mode === "CARRY_OVER"
                        ? "Kapanış silindi ve dönem bakiyesi bu aya aktarıldı."
                        : "Kapanış kaydı arşivden tamamen silindi."
                );
                setShowDeleteOptions(false);
                setOpen(false);
                queryClient.invalidateQueries({ queryKey: ["cash-reset-report"] });
                queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
                queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
            } else {
                toast.error(res.error || "Kayıt silinemedi.");
            }
        } catch {
            toast.error("İşlem sırasında hata oluştu.");
        } finally {
            setIsDeleting(false);
        }
    };

    const periodLabel =
        reset.periodType === "MONTH"
            ? "Aylık Kapanış"
            : reset.periodType === "WEEK"
            ? "Haftalık Kapanış"
            : reset.periodType === "DAY"
            ? "Günlük Kapanış"
            : "Manuel Sıfırlama";

    const totalIncome = Number(reset.summary?.totalIncome || 0);
    const totalExpense = Number(reset.summary?.totalExpense || 0);
    const salesVolume = Number(reset.summary?.salesVolume || 0);
    const salesProfit = Number(reset.summary?.salesProfit || 0);
    const salesCount = Number(reset.summary?.salesCount || 0);
    const totalBalance = Number(reset.totalBalance || 0);

    const displayNotes = (() => {
        const rawNotes = (reset.notes || "").trim();
        const hasProfitLine = /satış kârı|satis kari/i.test(rawNotes);
        if (hasProfitLine) return rawNotes;
        const extraLines = [
            `💰 Net Satış (Ciro): ${formatMoney(salesVolume)} (${salesCount} adet satış)`,
            `💵 Net Satış Kârı: ${formatMoney(salesProfit)}`,
        ].join("\n");
        return rawNotes ? `${rawNotes}\n${extraLines}` : extraLines;
    })();

    return (
        <Dialog
            open={open}
            onOpenChange={(val) => {
                setOpen(val);
                if (!val) setShowDeleteOptions(false);
            }}
        >
            <DialogTrigger asChild>{children}</DialogTrigger>
            <DialogContent className="sm:max-w-xl rounded-3xl p-5 sm:p-6 print:m-0 print:shadow-none print:border-none print:max-w-full max-h-[90vh] overflow-y-auto custom-scrollbar">
                <div className="print:block hidden mb-6 text-center border-b pb-4">
                    <h1 className="text-2xl font-bold">Kasa Sıfırlama ve Bilanço Dekontu</h1>
                    <p className="text-sm text-gray-500 mt-1">
                        {format(new Date(reset.createdAt), "dd MMMM yyyy HH:mm", { locale: tr })}
                    </p>
                </div>

                <DialogHeader className="print:hidden pb-3 border-b border-border/50">
                    <div className="flex items-start justify-between gap-3 pr-6">
                        <div className="flex items-center gap-3">
                            <div className="h-10 w-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center shrink-0">
                                <ArchiveRestore className="h-5 w-5 text-indigo-500" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                    <DialogTitle className="text-lg font-bold tracking-tight">
                                        {reset.summary?.monthLabel || reset.title}
                                    </DialogTitle>
                                    <Badge
                                        variant="outline"
                                        className="text-[9px] font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-500 border-indigo-500/20"
                                    >
                                        {periodLabel}
                                    </Badge>
                                </div>
                                <DialogDescription className="text-[11px] flex items-center gap-1.5 mt-0.5">
                                    <CalendarDays className="h-3 w-3" />
                                    {format(new Date(reset.createdAt), "dd MMM yyyy HH:mm", { locale: tr })}
                                    {reset.user?.name ? ` • ${reset.user.name}` : ""}
                                </DialogDescription>
                            </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                                variant="outline"
                                size="icon"
                                onClick={handlePrint}
                                className="h-8 w-8 rounded-xl hidden sm:flex"
                                title="Dekont Yazdır"
                            >
                                <Printer className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                                variant="outline"
                                size="icon"
                                onClick={() => setShowDeleteOptions((v) => !v)}
                                disabled={isDeleting}
                                className={cn(
                                    "h-8 w-8 rounded-xl text-rose-500 hover:bg-rose-500/10 border-rose-500/20",
                                    showDeleteOptions && "bg-rose-500/15"
                                )}
                                title="Kapanışı Sil / Yönet"
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                    </div>
                </DialogHeader>

                {/* Silme Seçenekleri Paneli */}
                {showDeleteOptions && (
                    <div className="p-4 rounded-2xl border border-rose-500/30 bg-rose-500/5 space-y-3 animate-in fade-in slide-in-from-top-1 duration-200">
                        <div className="flex items-start gap-2.5">
                            <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                            <div>
                                <p className="text-xs font-bold text-foreground">
                                    Bu kasa kapanışı nasıl silinsin?
                                </p>
                                <p className="text-[11px] text-muted-foreground mt-0.5">
                                    Satış kayıtları, arşiv ve ürün stokları korunur (stok iadesi yapılmaz); yalnızca kapanış bakiyesinin kasaya etkisi belirlenir.
                                </p>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={isDeleting}
                                onClick={() => handleDelete("CARRY_OVER")}
                                className="h-auto py-2.5 px-3 rounded-xl border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-left flex flex-col items-start gap-0.5"
                            >
                                <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
                                    {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
                                    Bu Aya Aktar & Sil
                                </span>
                                <span className="text-[10px] text-muted-foreground font-normal whitespace-normal">
                                    Kapanış iptal edilir, {formatMoney(totalBalance)} güncel kasaya eklenir.
                                </span>
                            </Button>

                            <Button
                                type="button"
                                variant="outline"
                                disabled={isDeleting}
                                onClick={() => handleDelete("DELETE_ONLY")}
                                className="h-auto py-2.5 px-3 rounded-xl border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-left flex flex-col items-start gap-0.5"
                            >
                                <span className="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                                    {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                                    Tamamen Sil
                                </span>
                                <span className="text-[10px] text-muted-foreground font-normal whitespace-normal">
                                    Kayıt silinir, güncel kasa bakiyenize aktarılmaz.
                                </span>
                            </Button>
                        </div>
                    </div>
                )}

                <div className="space-y-4 mt-1">
                    {/* Tıklanabilir Dönem Özet Kartları (Kısayollar) */}
                    <div>
                        <div className="flex items-center justify-between mb-2 px-0.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                Dönem Özeti & Hızlı Geçiş (Detay için tıklayın)
                            </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            {/* Gelir Kısayolu */}
                            <button
                                type="button"
                                onClick={() => handleNavigateToHistory("INCOME")}
                                className="p-3.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 hover:bg-emerald-500/15 transition-all text-left group cursor-pointer"
                            >
                                <div className="flex items-center justify-between text-emerald-500 mb-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Toplam Gelir</span>
                                    <TrendingUp className="h-3.5 w-3.5" />
                                </div>
                                <div className="text-base font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                                    +{formatMoney(totalIncome)}
                                </div>
                                <div className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 font-semibold mt-1 flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                                    <span>Gelirleri gör</span>
                                    <ArrowRight className="h-2.5 w-2.5" />
                                </div>
                            </button>

                            {/* Gider Kısayolu */}
                            <button
                                type="button"
                                onClick={() => handleNavigateToHistory("EXPENSE")}
                                className="p-3.5 rounded-2xl border border-rose-500/25 bg-rose-500/5 hover:bg-rose-500/15 transition-all text-left group cursor-pointer"
                            >
                                <div className="flex items-center justify-between text-rose-500 mb-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Toplam Gider</span>
                                    <TrendingDown className="h-3.5 w-3.5" />
                                </div>
                                <div className="text-base font-black text-rose-600 dark:text-rose-400 tabular-nums">
                                    -{formatMoney(totalExpense)}
                                </div>
                                <div className="text-[10px] text-rose-600/80 dark:text-rose-400/80 font-semibold mt-1 flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                                    <span>Giderleri gör</span>
                                    <ArrowRight className="h-2.5 w-2.5" />
                                </div>
                            </button>

                            {/* Kapanış / Cebe Kalan Kısayolu */}
                            <button
                                type="button"
                                onClick={() => handleNavigateToHistory("ALL")}
                                className="p-3.5 rounded-2xl border border-indigo-500/25 bg-indigo-500/5 hover:bg-indigo-500/15 transition-all text-left group cursor-pointer"
                            >
                                <div className="flex items-center justify-between text-indigo-500 mb-1">
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Kasadaki Tutar</span>
                                    <Wallet className="h-3.5 w-3.5" />
                                </div>
                                <div className="text-base font-black text-foreground tabular-nums">
                                    {formatMoney(totalBalance)}
                                </div>
                                <div className="text-[10px] text-indigo-500 font-semibold mt-1 flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                                    <span>Tüm hareketler</span>
                                    <ArrowRight className="h-2.5 w-2.5" />
                                </div>
                            </button>
                        </div>
                    </div>

                    {/* Net Satış (Ciro) & Net Satış Kârı Şeridi */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-blue-500/5 border border-blue-500/20 text-xs">
                            <span className="flex items-center gap-2 text-muted-foreground font-medium">
                                <ShoppingCart className="h-3.5 w-3.5 text-blue-500" />
                                Net Satış ({salesCount} işlem)
                            </span>
                            <span className="font-bold text-blue-600 dark:text-blue-400 tabular-nums">{formatMoney(salesVolume)}</span>
                        </div>
                        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-xs">
                            <span className="flex items-center gap-2 text-muted-foreground font-medium">
                                <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                                Net Satış Kârı
                            </span>
                            <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">+{formatMoney(salesProfit)}</span>
                        </div>
                    </div>

                    {/* Hesap Bazında Kapanış Bakiyeleri */}
                    <div>
                        <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2 px-0.5">
                            Hesap Bazında Kapanış ({reset.accounts.length})
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {reset.accounts.map((account: any) => {
                                const Icon = iconFor(account.accountType);
                                const val = Number(account.closingBalance || 0);
                                return (
                                    <div
                                        key={account.id}
                                        className="rounded-xl border border-border/50 bg-background/60 p-3 flex items-center justify-between"
                                    >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <div className="h-8 w-8 rounded-lg bg-muted/60 flex items-center justify-center shrink-0">
                                                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-xs font-bold text-foreground truncate">{account.accountName}</p>
                                                <p className="text-[10px] text-muted-foreground">
                                                    {account.accountType === "CASH"
                                                        ? "Nakit Kasa"
                                                        : account.accountType === "BANK"
                                                        ? "Banka"
                                                        : account.accountType === "POS"
                                                        ? "POS"
                                                        : "Hesap"}
                                                </p>
                                            </div>
                                        </div>
                                        <p className="text-xs font-black tabular-nums text-foreground shrink-0">
                                            {formatMoney(val)}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {displayNotes && (
                        <div className="rounded-xl border border-border/50 bg-muted/15 p-3 space-y-1">
                            <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                Dönem Notları
                            </h4>
                            <div className="text-[11px] text-muted-foreground whitespace-pre-line leading-relaxed">
                                {displayNotes}
                            </div>
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
