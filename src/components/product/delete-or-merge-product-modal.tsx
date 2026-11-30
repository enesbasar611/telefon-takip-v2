"use client";

import { useState, useEffect } from "react";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
    Trash2,
    GitMerge,
    Archive,
    AlertTriangle,
    Search,
    Package,
    Loader2,
    CheckCircle2,
    ShoppingCart,
    Wrench,
    Truck,
    RotateCcw,
    ArrowRight,
    Building2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
    deleteProduct,
    getProductUsageSummary,
    mergeAndDeleteProduct,
    searchProducts
} from "@/lib/actions/product-actions";

interface DeleteOrMergeProductModalProps {
    product: any | null;
    isOpen: boolean;
    onClose: () => void;
    onSuccess?: () => void;
}

export function DeleteOrMergeProductModal({
    product,
    isOpen,
    onClose,
    onSuccess
}: DeleteOrMergeProductModalProps) {
    const [loadingSummary, setLoadingSummary] = useState(false);
    const [summary, setSummary] = useState<any>(null);
    const [mode, setMode] = useState<"MERGE" | "ARCHIVE" | "PERMANENT">("ARCHIVE");

    // Merge state
    const [targetQuery, setTargetQuery] = useState("");
    const [searchingTargets, setSearchingTargets] = useState(false);
    const [targetCandidates, setTargetCandidates] = useState<any[]>([]);
    const [selectedTarget, setSelectedTarget] = useState<any>(null);
    const [transferStock, setTransferStock] = useState(true);
    const [transferSupplier, setTransferSupplier] = useState(true);

    const [isSubmitting, setIsSubmitting] = useState(false);

    useEffect(() => {
        if (!isOpen || !product?.id) return;

        setSummary(null);
        setTargetQuery("");
        setTargetCandidates([]);
        setSelectedTarget(null);
        setTransferStock(true);
        setTransferSupplier(true);
        setLoadingSummary(true);

        getProductUsageSummary(product.id)
            .then((res) => {
                if (res.success && res.summary) {
                    setSummary(res.summary);
                    setMode(res.summary.hasUsage ? "MERGE" : "PERMANENT");
                } else {
                    toast.error(res.error || "Ürün bilgileri yüklenemedi.");
                }
            })
            .catch(() => {
                toast.error("Ürün bilgileri alınırken hata oluştu.");
            })
            .finally(() => {
                setLoadingSummary(false);
            });
    }, [isOpen, product?.id]);

    // Debounced search for target merge product
    useEffect(() => {
        if (!isOpen || mode !== "MERGE") return;
        const q = targetQuery.trim();
        if (q.length < 2) {
            setTargetCandidates([]);
            return;
        }

        const timer = setTimeout(async () => {
            setSearchingTargets(true);
            try {
                const results = await searchProducts(q);
                setTargetCandidates(
                    (results || []).filter((p: any) => p.id !== product?.id)
                );
            } catch {
                setTargetCandidates([]);
            } finally {
                setSearchingTargets(false);
            }
        }, 250);

        return () => clearTimeout(timer);
    }, [targetQuery, isOpen, mode, product?.id]);

    const handleConfirm = async () => {
        if (!product?.id) return;
        setIsSubmitting(true);
        try {
            if (mode === "MERGE") {
                if (!selectedTarget?.id) {
                    toast.error("Lütfen geçmişin aktarılacağı hedef ürünü seçin.");
                    setIsSubmitting(false);
                    return;
                }
                const res = await mergeAndDeleteProduct(product.id, selectedTarget.id, {
                    transferStock,
                    transferSupplier
                });
                if (res.success) {
                    toast.success(`"${product.name}" tüm geçmişiyle "${selectedTarget.name}" ürününe aktarıldı.`);
                    onSuccess?.();
                    onClose();
                } else {
                    toast.error(res.error || "Birleştirme işlemi başarısız.");
                }
            } else if (mode === "ARCHIVE") {
                const res = await deleteProduct(product.id, true);
                if (res.success) {
                    toast.success(`"${product.name}" geçmişi korunarak stok listesinden kaldırıldı.`);
                    onSuccess?.();
                    onClose();
                } else {
                    toast.error(res.error || "Arşivleme işlemi başarısız.");
                }
            } else {
                const res = await deleteProduct(product.id, false);
                if (res.success) {
                    toast.success(`"${product.name}" kalıcı olarak silindi.`);
                    onSuccess?.();
                    onClose();
                } else if ((res as any).requiresConfirmation) {
                    setMode("ARCHIVE");
                    toast.warning("Ürüne ait kayıtlar bulunduğu için arşivleme veya birleştirme seçmelisiniz.");
                } else {
                    toast.error(res.error || "Silme işlemi başarısız.");
                }
            }
        } catch {
            toast.error("İşlem sırasında beklenmedik bir hata oluştu.");
        } finally {
            setIsSubmitting(false);
        }
    };

    if (!product) return null;

    const counts = summary?.counts || {};

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && !isSubmitting && onClose()}>
            <DialogContent className="max-w-xl p-0 overflow-hidden border border-border rounded-3xl bg-card shadow-2xl">
                <DialogHeader className="p-6 pb-4 bg-muted/20 border-b border-border/50">
                    <div className="flex items-start gap-3">
                        <div className="h-11 w-11 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-500 shrink-0">
                            <Trash2 className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <DialogTitle className="text-lg font-bold tracking-tight truncate">
                                Ürün Silme & Birleştirme
                            </DialogTitle>
                            <DialogDescription className="text-xs text-muted-foreground mt-0.5 truncate">
                                İşlem yapılan ürün: <strong className="text-foreground">{product.name}</strong>
                            </DialogDescription>
                        </div>
                    </div>
                </DialogHeader>

                <div className="p-6 space-y-5 max-h-[70vh] overflow-y-auto custom-scrollbar">
                    {loadingSummary ? (
                        <div className="py-12 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                            <Loader2 className="h-6 w-6 animate-spin text-primary" />
                            <span className="text-xs font-medium">Ürünün geçmiş kayıtları analiz ediliyor...</span>
                        </div>
                    ) : (
                        <>
                            {/* Kullanım Özeti Kutusu */}
                            <div className="p-4 rounded-2xl bg-muted/30 border border-border/60 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                        Mevcut Sistem Kayıtları
                                    </span>
                                    <Badge variant="outline" className="text-[10px] font-bold">
                                        Stok: {summary?.stock ?? product.stock} Adet
                                    </Badge>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    <Badge variant="secondary" className="text-[11px] gap-1.5 py-1 px-2.5">
                                        <ShoppingCart className="h-3 w-3 text-emerald-500" />
                                        Satış: {counts.saleItems || 0}
                                    </Badge>
                                    <Badge variant="secondary" className="text-[11px] gap-1.5 py-1 px-2.5">
                                        <Wrench className="h-3 w-3 text-blue-500" />
                                        Servis: {counts.usedInServices || 0}
                                    </Badge>
                                    <Badge variant="secondary" className="text-[11px] gap-1.5 py-1 px-2.5">
                                        <Truck className="h-3 w-3 text-amber-500" />
                                        Alım Emri: {counts.purchaseItems || 0}
                                    </Badge>
                                    <Badge variant="secondary" className="text-[11px] gap-1.5 py-1 px-2.5">
                                        <RotateCcw className="h-3 w-3 text-rose-500" />
                                        İade: {counts.returns || 0}
                                    </Badge>
                                    {summary?.supplierName && (
                                        <Badge variant="outline" className="text-[11px] gap-1.5 py-1 px-2.5 border-amber-500/30 text-amber-600 dark:text-amber-400">
                                            <Building2 className="h-3 w-3" />
                                            Tedarikçi: {summary.supplierName}
                                        </Badge>
                                    )}
                                </div>
                            </div>

                            {/* Seçenek Kartları */}
                            <div className="space-y-2.5">
                                {summary?.hasUsage && (
                                    <button
                                        type="button"
                                        onClick={() => setMode("MERGE")}
                                        className={cn(
                                            "w-full text-left p-4 rounded-2xl border transition-all flex items-start gap-3",
                                            mode === "MERGE"
                                                ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                                                : "border-border/60 bg-background hover:bg-muted/20"
                                        )}
                                    >
                                        <div className={cn(
                                            "h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border",
                                            mode === "MERGE" ? "bg-primary/15 text-primary border-primary/30" : "bg-muted text-muted-foreground border-border"
                                        )}>
                                            <GitMerge className="h-4 w-4" />
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex items-center gap-2">
                                                <span className="font-bold text-sm text-foreground">
                                                    Başka Ürünle Birleştir & Kaldır
                                                </span>
                                                <Badge className="text-[9px] bg-primary/15 text-primary border-none hover:bg-primary/15">
                                                    Önerilen
                                                </Badge>
                                            </div>
                                            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                                                Mükerrer açılan ürünün tüm satış, servis, alım, stok ve tedarikçi geçmişini seçeceğiniz asıl ürüne aktarır ve bu kaydı temizler.
                                            </p>
                                        </div>
                                    </button>
                                )}

                                {summary?.hasUsage ? (
                                    <button
                                        type="button"
                                        onClick={() => setMode("ARCHIVE")}
                                        className={cn(
                                            "w-full text-left p-4 rounded-2xl border transition-all flex items-start gap-3",
                                            mode === "ARCHIVE"
                                                ? "border-amber-500 bg-amber-500/5 ring-1 ring-amber-500/30"
                                                : "border-border/60 bg-background hover:bg-muted/20"
                                        )}
                                    >
                                        <div className={cn(
                                            "h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border",
                                            mode === "ARCHIVE" ? "bg-amber-500/15 text-amber-600 border-amber-500/30" : "bg-muted text-muted-foreground border-border"
                                        )}>
                                            <Archive className="h-4 w-4" />
                                        </div>
                                        <div className="flex-1">
                                            <span className="font-bold text-sm text-foreground">
                                                Geçmişi Koruyarak Stoktan Kaldır (Arşivle)
                                            </span>
                                            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                                                Eski satış fişleri, müşteri ekstreleri ve servis kayıtları bozulmaz. Ürün sadece aktif stok ve satış listelerinden gizlenir.
                                            </p>
                                        </div>
                                    </button>
                                ) : (
                                    <>
                                        <button
                                            type="button"
                                            onClick={() => setMode("PERMANENT")}
                                            className={cn(
                                                "w-full text-left p-4 rounded-2xl border transition-all flex items-start gap-3",
                                                mode === "PERMANENT"
                                                    ? "border-rose-500 bg-rose-500/5 ring-1 ring-rose-500/30"
                                                    : "border-border/60 bg-background hover:bg-muted/20"
                                            )}
                                        >
                                            <div className={cn(
                                                "h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border",
                                                mode === "PERMANENT" ? "bg-rose-500/15 text-rose-500 border-rose-500/30" : "bg-muted text-muted-foreground border-border"
                                            )}>
                                                <Trash2 className="h-4 w-4" />
                                            </div>
                                            <div className="flex-1">
                                                <span className="font-bold text-sm text-foreground">
                                                    Kalıcı Olarak Sil
                                                </span>
                                                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                                                    Bu ürüne bağlı satış, servis veya alım kaydı bulunmuyor. Veritabanından tamamen silinecek.
                                                </p>
                                            </div>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => setMode("MERGE")}
                                            className={cn(
                                                "w-full text-left p-4 rounded-2xl border transition-all flex items-start gap-3",
                                                mode === "MERGE"
                                                    ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                                                    : "border-border/60 bg-background hover:bg-muted/20"
                                            )}
                                        >
                                            <div className={cn(
                                                "h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border",
                                                mode === "MERGE" ? "bg-primary/15 text-primary border-primary/30" : "bg-muted text-muted-foreground border-border"
                                            )}>
                                                <GitMerge className="h-4 w-4" />
                                            </div>
                                            <div className="flex-1">
                                                <span className="font-bold text-sm text-foreground">
                                                    Stok / Tedarikçiyi Başka Ürüne Aktar & Sil
                                                </span>
                                                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                                                    Kalan stoğu, hareket loglarını ve tedarikçiyi seçeceğiniz başka bir ürüne devreder.
                                                </p>
                                            </div>
                                        </button>
                                    </>
                                )}
                            </div>

                            {/* Birleştirme Hedef Ürün Seçimi */}
                            {mode === "MERGE" && (
                                <div className="p-4 rounded-2xl border border-primary/30 bg-primary/[0.03] space-y-3 animate-in fade-in duration-200">
                                    <label className="text-[11px] font-bold uppercase tracking-wider text-foreground block">
                                        1. Geçmişin Aktarılacağı Hedef Ürünü Seçin
                                    </label>

                                    {selectedTarget ? (
                                        <div className="p-3 rounded-xl bg-background border border-primary/40 flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                                                <div className="min-w-0">
                                                    <p className="text-xs font-bold text-foreground truncate">{selectedTarget.name}</p>
                                                    <p className="text-[10px] text-muted-foreground">
                                                        Mevcut Stok: {selectedTarget.stock} Adet • {selectedTarget.category?.name || "-"}
                                                    </p>
                                                </div>
                                            </div>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => setSelectedTarget(null)}
                                                className="h-7 px-2 text-[11px] text-rose-500 hover:bg-rose-500/10 rounded-lg"
                                            >
                                                Değiştir
                                            </Button>
                                        </div>
                                    ) : (
                                        <div className="space-y-2">
                                            <div className="relative">
                                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                                                <Input
                                                    placeholder="Hedef ürün adı, SKU veya barkod yazın (en az 2 harf)..."
                                                    value={targetQuery}
                                                    onChange={(e) => setTargetQuery(e.target.value)}
                                                    className="pl-9 h-9 text-xs bg-background border-border rounded-xl"
                                                />
                                            </div>

                                            {searchingTargets && (
                                                <div className="py-3 text-center text-xs text-muted-foreground flex items-center justify-center gap-1.5">
                                                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Ürünler aranıyor...
                                                </div>
                                            )}

                                            {!searchingTargets && targetCandidates.length > 0 && (
                                                <div className="max-h-44 overflow-y-auto rounded-xl border border-border bg-background divide-y divide-border/40">
                                                    {targetCandidates.map((cand) => (
                                                        <button
                                                            key={cand.id}
                                                            type="button"
                                                            onClick={() => setSelectedTarget(cand)}
                                                            className="w-full text-left p-2.5 hover:bg-muted/40 transition-colors flex items-center justify-between gap-2"
                                                        >
                                                            <div className="min-w-0">
                                                                <p className="text-xs font-semibold text-foreground truncate">{cand.name}</p>
                                                                <p className="text-[10px] text-muted-foreground">
                                                                    {cand.category?.name || "-"} • SKU: {cand.sku || "-"}
                                                                </p>
                                                            </div>
                                                            <Badge variant="outline" className="text-[10px] shrink-0">
                                                                {cand.stock} Adet
                                                            </Badge>
                                                        </button>
                                                    ))}
                                                </div>
                                            )}

                                            {!searchingTargets && targetQuery.trim().length >= 2 && targetCandidates.length === 0 && (
                                                <p className="text-[11px] text-muted-foreground italic text-center py-2">
                                                    Eşleşen başka ürün bulunamadı.
                                                </p>
                                            )}
                                        </div>
                                    )}

                                    {/* Aktarım Seçenekleri */}
                                    <div className="space-y-2 pt-1">
                                        {(summary?.stock ?? 0) > 0 && (
                                            <label className="flex items-center gap-2 text-xs cursor-pointer">
                                                <Checkbox
                                                    checked={transferStock}
                                                    onCheckedChange={(v) => setTransferStock(!!v)}
                                                />
                                                <span>
                                                    Kalan stoğu (<strong>{summary.stock} adet</strong>) hedef ürüne ekle
                                                </span>
                                            </label>
                                        )}
                                        {summary?.supplierId && (
                                            <label className="flex items-center gap-2 text-xs cursor-pointer">
                                                <Checkbox
                                                    checked={transferSupplier}
                                                    onCheckedChange={(v) => setTransferSupplier(!!v)}
                                                />
                                                <span>
                                                    Hedef üründe tedarikçi yoksa (<strong>{summary.supplierName}</strong>) aktar
                                                </span>
                                            </label>
                                        )}
                                    </div>
                                </div>
                            )}

                            {mode === "ARCHIVE" && (
                                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-300">
                                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                                    <span>
                                        Arşivlenen ürünün stoğu sıfırlanır ve listelerden kaldırılır; geçmiş satış ve servis kayıtları etkilenmez.
                                    </span>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <DialogFooter className="p-6 pt-4 bg-muted/10 border-t border-border/40 flex items-center justify-end gap-2">
                    <Button
                        variant="ghost"
                        onClick={onClose}
                        disabled={isSubmitting}
                        className="rounded-xl text-xs font-bold"
                    >
                        Vazgeç
                    </Button>
                    <Button
                        onClick={handleConfirm}
                        disabled={loadingSummary || isSubmitting || (mode === "MERGE" && !selectedTarget)}
                        variant={mode === "PERMANENT" ? "destructive" : "default"}
                        className={cn(
                            "rounded-xl text-xs font-bold gap-1.5",
                            mode === "ARCHIVE" && "bg-amber-600 hover:bg-amber-700 text-white"
                        )}
                    >
                        {isSubmitting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : mode === "MERGE" ? (
                            <GitMerge className="h-3.5 w-3.5" />
                        ) : mode === "ARCHIVE" ? (
                            <Archive className="h-3.5 w-3.5" />
                        ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                        )}
                        {mode === "MERGE"
                            ? "Birleştir ve Kaldır"
                            : mode === "ARCHIVE"
                            ? "Stoktan Kaldır (Arşivle)"
                            : "Kalıcı Olarak Sil"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
