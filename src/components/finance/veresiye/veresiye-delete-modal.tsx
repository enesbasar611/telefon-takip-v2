"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
    AlertTriangle,
    Loader2,
    PackageCheck,
    RotateCcw,
    Trash2,
    Wallet,
} from "lucide-react";

export interface VeresiyeDeleteCustomerItem {
    customerId: string;
    name: string;
    totalRemainingTRY: number;
    totalRemainingUSD: number;
    debtCount: number;
    activeDebtCount?: number;
}

interface VeresiyeDeleteModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    customers: VeresiyeDeleteCustomerItem[];
    accounts: any[];
    usdRate: number;
    isPending?: boolean;
    onConfirm: (payload: {
        customerIds: string[];
        stockMode: "RESTORE_STOCK" | "KEEP_SOLD";
        balanceMode: "NONE" | "FULL" | "MANUAL";
        manualAmountTRY?: number;
        accountId?: string;
    }) => Promise<void> | void;
}

export function VeresiyeDeleteModal({
    open,
    onOpenChange,
    customers,
    accounts,
    usdRate,
    isPending = false,
    onConfirm,
}: VeresiyeDeleteModalProps) {
    const [stockMode, setStockMode] = useState<"RESTORE_STOCK" | "KEEP_SOLD">("KEEP_SOLD");
    const [balanceMode, setBalanceMode] = useState<"NONE" | "FULL" | "MANUAL">("NONE");
    const [manualAmount, setManualAmount] = useState<string>("");
    const [accountId, setAccountId] = useState<string>("");

    const activeAccounts = useMemo(
        () => (accounts || []).filter((a: any) => a.isActive !== false),
        [accounts]
    );

    const totals = useMemo(() => {
        let sumTRY = 0;
        let sumUSD = 0;
        for (const c of customers) {
            sumTRY += Number(c.totalRemainingTRY || 0);
            sumUSD += Number(c.totalRemainingUSD || 0);
        }
        const combinedTRY = Math.round((sumTRY + sumUSD * (usdRate > 0 ? usdRate : 35)) * 100) / 100;
        return {
            sumTRY: Math.round(sumTRY * 100) / 100,
            sumUSD: Math.round(sumUSD * 100) / 100,
            combinedTRY,
        };
    }, [customers, usdRate]);

    useEffect(() => {
        if (open) {
            setStockMode("KEEP_SOLD");
            setBalanceMode("NONE");
            setManualAmount(totals.combinedTRY > 0 ? String(totals.combinedTRY) : "");
            const defAcc = activeAccounts.find((a: any) => a.isDefault) || activeAccounts[0];
            setAccountId(defAcc?.id || "");
        }
    }, [open, totals.combinedTRY, activeAccounts]);

    const handleConfirm = async () => {
        const parsedManual = parseFloat(manualAmount.replace(",", "."));
        await onConfirm({
            customerIds: customers.map((c) => c.customerId),
            stockMode,
            balanceMode,
            manualAmountTRY: balanceMode === "MANUAL" && Number.isFinite(parsedManual) ? parsedManual : 0,
            accountId: balanceMode !== "NONE" ? accountId : undefined,
        });
    };

    const isManualInvalid =
        balanceMode === "MANUAL" &&
        (!manualAmount.trim() || Number.isNaN(parseFloat(manualAmount.replace(",", "."))) || parseFloat(manualAmount.replace(",", ".")) <= 0);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg rounded-3xl p-5 sm:p-6 max-h-[90vh] overflow-y-auto custom-scrollbar">
                <DialogHeader className="pb-3 border-b border-border/50">
                    <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500 shrink-0">
                            <Trash2 className="h-5 w-5" />
                        </div>
                        <div>
                            <DialogTitle className="text-base sm:text-lg font-bold tracking-tight">
                                {customers.length > 1
                                    ? `${customers.length} Veresiye Müşterisini Sil`
                                    : `${customers[0]?.name || "Müşteriyi"} Veresiyeden Sil`}
                            </DialogTitle>
                            <DialogDescription className="text-xs mt-0.5">
                                Seçilen müşterilerin veresiye borç kayıtları kaldırılacaktır. Stok ve kasa etkisini belirleyin.
                            </DialogDescription>
                        </div>
                    </div>
                </DialogHeader>

                <div className="space-y-4 py-2">
                    {/* Seçilen Müşteriler & Toplam Borç Özeti */}
                    <div className="rounded-2xl border border-rose-500/25 bg-rose-500/5 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                Seçilen Toplam Kalan Borç
                            </span>
                            <Badge variant="outline" className="text-[10px] font-bold border-rose-500/30 text-rose-600 dark:text-rose-400">
                                {customers.length} Müşteri
                            </Badge>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-xl sm:text-2xl font-black text-rose-600 dark:text-rose-400 tabular-nums">
                                ₺{totals.combinedTRY.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                            {(totals.sumUSD > 0 || totals.sumTRY > 0) && (
                                <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
                                    {totals.sumTRY > 0 ? `₺${totals.sumTRY.toLocaleString("tr-TR")}` : ""}
                                    {totals.sumTRY > 0 && totals.sumUSD > 0 ? " + " : ""}
                                    {totals.sumUSD > 0 ? `$${totals.sumUSD.toLocaleString("tr-TR", { minimumFractionDigits: 2 })}` : ""}
                                </span>
                            )}
                        </div>

                        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-rose-500/15 max-h-28 overflow-y-auto">
                            {customers.map((c) => (
                                <Badge
                                    key={c.customerId}
                                    variant="outline"
                                    className="text-[11px] font-bold bg-background text-foreground border-border/70 px-2.5 py-0.5"
                                >
                                    {c.name}
                                </Badge>
                            ))}
                        </div>
                    </div>

                    {/* 1. Ürün & Stok Seçeneği */}
                    <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            1. Satılan Ürünler Ne Olsun?
                        </Label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                                type="button"
                                onClick={() => setStockMode("KEEP_SOLD")}
                                className={cn(
                                    "p-3 rounded-xl border text-left transition-all flex flex-col gap-1",
                                    stockMode === "KEEP_SOLD"
                                        ? "border-primary bg-primary/10 ring-2 ring-primary/30"
                                        : "border-border/60 bg-background/60 hover:bg-muted/40"
                                )}
                            >
                                <span className="text-xs font-bold flex items-center gap-1.5 text-foreground">
                                    <PackageCheck className="h-3.5 w-3.5 text-blue-500" />
                                    Satıldı Olarak Kalsın
                                </span>
                                <span className="text-[10px] text-muted-foreground leading-snug">
                                    Satış kayıtları arşivde korunur, ürün stokları değiştirilmez.
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setStockMode("RESTORE_STOCK")}
                                className={cn(
                                    "p-3 rounded-xl border text-left transition-all flex flex-col gap-1",
                                    stockMode === "RESTORE_STOCK"
                                        ? "border-amber-500 bg-amber-500/10 ring-2 ring-amber-500/30"
                                        : "border-border/60 bg-background/60 hover:bg-muted/40"
                                )}
                            >
                                <span className="text-xs font-bold flex items-center gap-1.5 text-foreground">
                                    <RotateCcw className="h-3.5 w-3.5 text-amber-500" />
                                    Ürünleri Stoğa Geri Ekle
                                </span>
                                <span className="text-[10px] text-muted-foreground leading-snug">
                                    Veresiye satışındaki ürünler stoğa geri eklenir, satış sıfırlanır.
                                </span>
                            </button>
                        </div>
                    </div>

                    {/* 2. Borç Bakiyeye (Kasaya) Eklensin mi? */}
                    <div className="space-y-2">
                        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            2. Borç Tutarı Kasaya / Bakiyeye Eklensin mi?
                        </Label>
                        <div className="grid grid-cols-3 gap-2">
                            <button
                                type="button"
                                onClick={() => setBalanceMode("NONE")}
                                className={cn(
                                    "p-2.5 rounded-xl border text-center transition-all",
                                    balanceMode === "NONE"
                                        ? "border-slate-500 bg-muted ring-2 ring-slate-400/30 font-bold"
                                        : "border-border/60 bg-background/60 hover:bg-muted/40"
                                )}
                            >
                                <span className="text-xs block">Ekleme</span>
                                <span className="text-[10px] text-muted-foreground">Sadece sil</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setBalanceMode("FULL")}
                                disabled={totals.combinedTRY <= 0}
                                className={cn(
                                    "p-2.5 rounded-xl border text-center transition-all disabled:opacity-40",
                                    balanceMode === "FULL"
                                        ? "border-emerald-500 bg-emerald-500/10 ring-2 ring-emerald-500/30 font-bold"
                                        : "border-border/60 bg-background/60 hover:bg-muted/40"
                                )}
                            >
                                <span className="text-xs block text-emerald-600 dark:text-emerald-400">Tamamını Ekle</span>
                                <span className="text-[10px] text-muted-foreground tabular-nums">
                                    ₺{totals.combinedTRY.toLocaleString("tr-TR")}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setBalanceMode("MANUAL")}
                                className={cn(
                                    "p-2.5 rounded-xl border text-center transition-all",
                                    balanceMode === "MANUAL"
                                        ? "border-indigo-500 bg-indigo-500/10 ring-2 ring-indigo-500/30 font-bold"
                                        : "border-border/60 bg-background/60 hover:bg-muted/40"
                                )}
                            >
                                <span className="text-xs block text-indigo-600 dark:text-indigo-400">Manuel Tutar</span>
                                <span className="text-[10px] text-muted-foreground">Tutar belirle</span>
                            </button>
                        </div>

                        {balanceMode !== "NONE" && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 animate-in fade-in duration-150">
                                {balanceMode === "MANUAL" && (
                                    <div className="space-y-1">
                                        <Label className="text-[11px] font-semibold">Kasaya Eklenecek Tutar (₺)</Label>
                                        <Input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={manualAmount}
                                            onChange={(e) => setManualAmount(e.target.value)}
                                            placeholder="Örn: 1500"
                                            className="h-9 rounded-xl text-xs font-bold"
                                        />
                                    </div>
                                )}

                                <div className={cn("space-y-1", balanceMode === "FULL" && "sm:col-span-2")}>
                                    <Label className="text-[11px] font-semibold flex items-center gap-1">
                                        <Wallet className="h-3 w-3 text-emerald-500" />
                                        Aktarılacak Kasa / Hesap
                                    </Label>
                                    <Select value={accountId} onValueChange={setAccountId}>
                                        <SelectTrigger className="h-9 rounded-xl text-xs">
                                            <SelectValue placeholder="Kasa seçin" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {activeAccounts.map((acc: any) => (
                                                <SelectItem key={acc.id} value={acc.id} className="text-xs">
                                                    {acc.name} (₺{Number(acc.balance || 0).toLocaleString("tr-TR")})
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <DialogFooter className="pt-3 border-t border-border/40 gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => onOpenChange(false)}
                        disabled={isPending}
                        className="rounded-xl h-9 text-xs font-semibold"
                    >
                        Vazgeç
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        onClick={handleConfirm}
                        disabled={isPending || customers.length === 0 || isManualInvalid || (balanceMode !== "NONE" && !accountId)}
                        className="rounded-xl h-9 text-xs font-bold gap-1.5"
                    >
                        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        <span>Veresiyeden Sil ({customers.length})</span>
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
