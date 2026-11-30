"use client";

import { useState, useTransition, useEffect, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
    Edit,
    Loader2,
    Barcode,
    TrendingUp,
    AlertTriangle,
    MapPin,
    Settings2,
    Truck,
    Plus,
    Minus,
    Hash,
    Sparkles
} from "lucide-react";
import { updateProduct, ensureProductBarcode } from "@/lib/actions/product-actions";
import { resolveAIAlertsForProduct } from "@/lib/actions/stock-ai-actions";
import { toast } from "sonner";
import { PriceInput } from "@/components/ui/price-input";
import { cn, formatCurrency } from "@/lib/utils";
import { getInventoryFormFields, extractCoreAndAttributes, getIndustryLabel } from "@/lib/industry-utils";
import { FormFactory } from "@/components/common/form-factory";
import { useDashboardData } from "@/lib/context/dashboard-data-context";

const productSchema = z.object({
    name: z.string().min(2, "Ürün adı en az 2 karakter olmalıdır"),
    categoryId: z.string().min(1, "Kategori seçiniz"),
    supplierId: z.string().optional(),
    buyPrice: z.string().min(1, "Alış fiyatı gereklidir"),
    buyPriceUsd: z.string().optional(),
    sellPrice: z.string().min(1, "Satış fiyatı gereklidir"),
    sellPriceUsd: z.string().optional(),
    stock: z.string().min(1, "Stok miktarı gereklidir"),
    criticalStock: z.string().min(1, "Kritik stok gereklidir"),
    barcode: z.string().optional(),
    sku: z.string().optional(),
    location: z.string().optional(),
});

interface EditProductModalProps {
    product: any;
    categories: any[];
    suppliers?: any[];
    isOpen: boolean;
    onClose: () => void;
    shop?: any;
}

export function EditProductModal({ product, categories, suppliers = [], isOpen, onClose, shop }: EditProductModalProps) {
    const { rates: exchangeRates, defaultCurrency } = useDashboardData();
    const [isPending, startTransition] = useTransition();
    const [isGeneratingBarcode, setIsGeneratingBarcode] = useState(false);
    const [currency, setCurrency] = useState<"TRY" | "USD" | "EUR">(defaultCurrency);

    useEffect(() => {
        if (defaultCurrency) {
            setCurrency(defaultCurrency as any);
        }
    }, [defaultCurrency]);

    const industryFields = getInventoryFormFields(shop);

    const {
        register,
        handleSubmit,
        watch,
        setValue,
        control,
        formState: { errors },
        reset,
    } = useForm<any>({
        resolver: zodResolver(productSchema.passthrough()),
    });

    useEffect(() => {
        if (product) {
            reset({
                name: product.name,
                categoryId: product.categoryId,
                buyPrice: product.buyPrice.toString(),
                buyPriceUsd: product.buyPriceUsd?.toString() || "",
                sellPrice: product.sellPrice.toString(),
                sellPriceUsd: product.sellPriceUsd?.toString() || "",
                stock: product.stock.toString(),
                criticalStock: product.criticalStock.toString(),
                barcode: product.barcode || "",
                sku: product.sku || "",
                location: product.location || "",
                supplierId: product.supplierId || "none",
                ...(product.attributes || {}),
            });
        }
    }, [product, reset]);

    const handlePriceChange = (type: "buy" | "sell", value: number) => {
        if (type === "buy") {
            if (currency === "TRY") {
                setValue("buyPrice", String(value));
                setValue("buyPriceUsd", (value / (exchangeRates?.usd || 34)).toFixed(2));
            } else if (currency === "USD") {
                setValue("buyPriceUsd", String(value));
                setValue("buyPrice", Math.round(value * (exchangeRates?.usd || 34)).toString());
            } else if (currency === "EUR") {
                const tlVal = Math.round(value * (exchangeRates?.eur || 37));
                setValue("buyPrice", String(tlVal));
                setValue("buyPriceUsd", (tlVal / (exchangeRates?.usd || 34)).toFixed(2));
            }
        } else {
            if (currency === "TRY") {
                setValue("sellPrice", String(value));
                setValue("sellPriceUsd", (value / (exchangeRates?.usd || 34)).toFixed(2));
            } else if (currency === "USD") {
                setValue("sellPriceUsd", String(value));
                setValue("sellPrice", Math.round(value * (exchangeRates?.usd || 34)).toString());
            } else if (currency === "EUR") {
                const tlVal = Math.round(value * (exchangeRates?.eur || 37));
                setValue("sellPrice", String(tlVal));
                setValue("sellPriceUsd", (tlVal / (exchangeRates?.usd || 34)).toFixed(2));
            }
        }
    };

    const getDisplayPrice = (type: "buy" | "sell") => {
        const val = watch(type === "buy" ? "buyPrice" : "sellPrice");
        const valUsd = watch(type === "buy" ? "buyPriceUsd" : "sellPriceUsd");

        if (currency === "TRY") return val;
        if (currency === "USD") return valUsd || (Number(val) / (exchangeRates?.usd || 34)).toFixed(2);
        if (currency === "EUR") return (Number(val) / (exchangeRates?.eur || 37)).toFixed(2);
        return val;
    };

    // Live profit calculation
    const profitStats = useMemo(() => {
        const buy = Number(watch("buyPrice") || 0);
        const sell = Number(watch("sellPrice") || 0);
        const diff = sell - buy;
        const pct = buy > 0 ? Math.round((diff / buy) * 100) : sell > 0 ? 100 : 0;
        return { diff, pct };
    }, [watch("buyPrice"), watch("sellPrice")]);

    const handleStepStock = (delta: number) => {
        const current = Number(watch("stock") || 0);
        const next = Math.max(0, current + delta);
        setValue("stock", String(next));
    };

    const handleGenerateBarcode = async () => {
        if (!product?.id) return;
        setIsGeneratingBarcode(true);
        try {
            const res = await ensureProductBarcode(product.id);
            if (res.success && res.product?.barcode) {
                setValue("barcode", res.product.barcode);
                toast.success("Barkod oluşturuldu.");
            } else {
                toast.error(res.error || "Barkod oluşturulamadı.");
            }
        } catch {
            toast.error("Barkod oluşturulurken hata oluştu.");
        } finally {
            setIsGeneratingBarcode(false);
        }
    };

    const onSubmit = async (data: any) => {
        startTransition(async () => {
            const { name, barcode, location, attributes } = extractCoreAndAttributes(industryFields, data);

            const result = await updateProduct(product.id, {
                name: name || data.name,
                categoryId: data.categoryId,
                supplierId: data.supplierId === "none" ? null : data.supplierId,
                buyPrice: Number(data.buyPrice),
                buyPriceUsd: data.buyPriceUsd ? Number(data.buyPriceUsd) : null,
                sellPrice: Number(data.sellPrice),
                sellPriceUsd: data.sellPriceUsd ? Number(data.sellPriceUsd) : null,
                stock: Number(data.stock),
                criticalStock: Number(data.criticalStock),
                barcode: barcode || data.barcode,
                sku: data.sku || undefined,
                location: location || data.location,
                attributes,
            });

            if (result.success) {
                await resolveAIAlertsForProduct(product.id);
                toast.success("Ürün başarıyla güncellendi.");
                onClose();
            } else {
                toast.error("Ürün güncellenirken bir hata oluştu.");
            }
        });
    };

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[700px] bg-card border-border/60 p-0 overflow-hidden shadow-2xl rounded-2xl">
                <form onSubmit={handleSubmit(onSubmit)}>
                    {/* Kompakt Başlık */}
                    <DialogHeader className="px-5 py-4 border-b border-border/50 bg-muted/20">
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="h-9 w-9 rounded-xl bg-blue-500/10 flex items-center justify-center border border-blue-500/20 shrink-0">
                                    <Edit className="h-4 w-4 text-blue-500" />
                                </div>
                                <div className="min-w-0">
                                    <DialogTitle className="font-bold text-base text-foreground tracking-tight truncate">
                                        {getIndustryLabel(shop, "inventory")} Düzenle
                                    </DialogTitle>
                                    <DialogDescription className="text-[11px] text-muted-foreground truncate">
                                        Fiyat, stok, tedarikçi ve ürün detaylarını hızlıca güncelleyin.
                                    </DialogDescription>
                                </div>
                            </div>
                            {product?.sku && (
                                <Badge variant="outline" className="text-[10px] font-mono shrink-0">
                                    {product.sku}
                                </Badge>
                            )}
                        </div>
                    </DialogHeader>

                    {/* Kompakt Form Gövdesi */}
                    <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar">
                        {/* Satır 1: Ürün Adı & Kategori */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-7 space-y-1.5">
                                <Label htmlFor="name" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5">
                                    {getIndustryLabel(shop, "productLabel")} Adı
                                </Label>
                                <Input
                                    id="name"
                                    {...register("name")}
                                    onFocus={e => e.target.select()}
                                    className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-medium text-foreground"
                                />
                                {errors.name && <p className="text-[10px] text-rose-500 font-bold">{String(errors.name.message || "")}</p>}
                            </div>

                            <div className="sm:col-span-5 space-y-1.5">
                                <Label className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5">
                                    Kategori
                                </Label>
                                <Select
                                    onValueChange={(val) => setValue("categoryId", val)}
                                    value={watch("categoryId") || ""}
                                >
                                    <SelectTrigger className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-medium">
                                        <SelectValue placeholder="Seçiniz" />
                                    </SelectTrigger>
                                    <SelectContent className="bg-popover border-border max-h-60">
                                        {categories.map((cat) => (
                                            <SelectItem key={cat.id} value={cat.id} className="text-xs">{cat.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        {/* Satır 2: Fiyatlandırma & Canlı Kâr Marjı */}
                        <div className="bg-muted/20 p-3.5 rounded-2xl border border-border/50 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <h4 className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                                        <TrendingUp className="h-3.5 w-3.5 text-blue-500" /> Fiyatlandırma
                                    </h4>
                                    <Badge
                                        variant="outline"
                                        className={cn(
                                            "text-[10px] font-bold px-2 py-0 h-5",
                                            profitStats.diff >= 0
                                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                                : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                                        )}
                                    >
                                        Kâr: {profitStats.diff >= 0 ? "+" : ""}₺{formatCurrency(profitStats.diff)} (%{profitStats.pct})
                                    </Badge>
                                </div>

                                <div className="flex bg-muted/60 p-0.5 rounded-lg border border-border/50">
                                    {(["TRY", "USD", "EUR"] as const).map((c) => (
                                        <Button
                                            key={c}
                                            type="button"
                                            size="sm"
                                            variant={currency === c ? "default" : "ghost"}
                                            onClick={() => setCurrency(c)}
                                            className={cn(
                                                "h-6 px-2.5 text-[10px] font-bold rounded-md transition-all",
                                                currency === c
                                                    ? c === "TRY"
                                                        ? "bg-amber-500 hover:bg-amber-400 text-black"
                                                        : c === "USD"
                                                        ? "bg-emerald-500 hover:bg-emerald-400 text-black"
                                                        : "bg-blue-500 hover:bg-blue-400 text-white"
                                                    : "text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            {c === "TRY" ? "₺ TRY" : c === "USD" ? "$ USD" : "€ EUR"}
                                        </Button>
                                    ))}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <Label htmlFor="buyPrice" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5">
                                        Alış Fiyatı
                                    </Label>
                                    <PriceInput
                                        id="buyPrice"
                                        value={getDisplayPrice("buy")}
                                        onChange={(v) => handlePriceChange("buy", Number(v))}
                                        prefix={currency === "TRY" ? "₺" : currency === "USD" ? "$" : "€"}
                                        className="bg-background border-border/60 rounded-xl h-10 text-xs font-semibold"
                                    />
                                    {currency !== "TRY" && (
                                        <p className="text-[10px] font-medium text-muted-foreground px-1">
                                            ≈ ₺{formatCurrency(Number(watch("buyPrice")))}
                                        </p>
                                    )}
                                </div>

                                <div className="space-y-1">
                                    <Label htmlFor="sellPrice" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5">
                                        Satış Fiyatı
                                    </Label>
                                    <PriceInput
                                        id="sellPrice"
                                        value={getDisplayPrice("sell")}
                                        onChange={(v) => handlePriceChange("sell", Number(v))}
                                        prefix={currency === "TRY" ? "₺" : currency === "USD" ? "$" : "€"}
                                        className="bg-emerald-500/5 border-emerald-500/30 rounded-xl h-10 text-xs text-emerald-600 dark:text-emerald-400 font-bold"
                                    />
                                    {currency !== "TRY" && (
                                        <p className="text-[10px] font-medium text-emerald-600/80 px-1">
                                            ≈ ₺{formatCurrency(Number(watch("sellPrice")))}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Satır 3: Mevcut Stok (+/-), Kritik Limit, Raf / Konum */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="stock" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5">
                                    Mevcut Stok
                                </Label>
                                <div className="flex items-center gap-1">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="icon"
                                        onClick={() => handleStepStock(-1)}
                                        className="h-10 w-9 rounded-xl border-border/60 shrink-0 hover:bg-rose-500/10 hover:text-rose-500"
                                        title="1 Azalt"
                                    >
                                        <Minus className="h-3.5 w-3.5" />
                                    </Button>
                                    <Input
                                        id="stock"
                                        type="number"
                                        {...register("stock")}
                                        onFocus={e => e.target.select()}
                                        className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-bold text-center"
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="icon"
                                        onClick={() => handleStepStock(1)}
                                        className="h-10 w-9 rounded-xl border-border/60 shrink-0 hover:bg-emerald-500/10 hover:text-emerald-500"
                                        title="1 Artır"
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <Label htmlFor="criticalStock" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5 flex items-center gap-1">
                                    <AlertTriangle className="h-3 w-3 text-rose-500" /> Kritik Limit
                                </Label>
                                <Input
                                    id="criticalStock"
                                    type="number"
                                    {...register("criticalStock")}
                                    onFocus={e => e.target.select()}
                                    className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-medium"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <Label htmlFor="location" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5 flex items-center gap-1">
                                    <MapPin className="h-3 w-3 text-blue-500" /> Raf / Konum
                                </Label>
                                <Input
                                    id="location"
                                    {...register("location")}
                                    placeholder="Örn: A-12, Vitrin"
                                    onFocus={e => e.target.select()}
                                    className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-medium"
                                />
                            </div>
                        </div>

                        {/* Satır 4: Tedarikçi, SKU & Barkod */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="supplierId" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5 flex items-center gap-1">
                                    <Truck className="h-3 w-3 text-orange-400" /> Tedarikçi
                                </Label>
                                <Select onValueChange={(val) => setValue("supplierId", val)} value={watch("supplierId") || "none"}>
                                    <SelectTrigger id="supplierId" className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-medium">
                                        <SelectValue placeholder="Seçilmedi" />
                                    </SelectTrigger>
                                    <SelectContent className="bg-popover border-border max-h-60">
                                        <SelectItem value="none" className="text-xs">Seçilmedi</SelectItem>
                                        {suppliers.map((s) => (
                                            <SelectItem key={s.id} value={s.id} className="text-xs">{s.name}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-1.5">
                                <Label htmlFor="sku" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5 flex items-center gap-1">
                                    <Hash className="h-3 w-3 text-muted-foreground" /> SKU Kodu
                                </Label>
                                <Input
                                    id="sku"
                                    {...register("sku")}
                                    placeholder="STK-0001"
                                    onFocus={e => e.target.select()}
                                    className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-mono"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <Label htmlFor="barcode" className="font-bold text-[10px] text-muted-foreground uppercase tracking-wider ml-0.5 flex items-center gap-1">
                                    <Barcode className="h-3 w-3 text-muted-foreground" /> Barkod
                                </Label>
                                <div className="flex items-center gap-1">
                                    <Input
                                        id="barcode"
                                        {...register("barcode")}
                                        placeholder="Barkod..."
                                        onFocus={e => e.target.select()}
                                        className="bg-muted/30 border-border/60 rounded-xl h-10 text-xs font-mono"
                                    />
                                    {!watch("barcode") && (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="icon"
                                            disabled={isGeneratingBarcode}
                                            onClick={handleGenerateBarcode}
                                            title="Otomatik Barkod Üret"
                                            className="h-10 w-9 rounded-xl border-border/60 shrink-0 hover:bg-primary/10 hover:text-primary"
                                        >
                                            {isGeneratingBarcode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                                        </Button>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Satır 5: Teknik Özellikler (Varsa) */}
                        {industryFields.length > 0 && (
                            <div className="bg-muted/20 p-3.5 rounded-2xl border border-border/50 space-y-2.5">
                                <h4 className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                                    <Settings2 className="h-3 w-3 text-blue-500" /> Teknik Özellikler
                                </h4>
                                <FormFactory
                                    fields={industryFields}
                                    register={register}
                                    control={control}
                                    errors={errors}
                                    twoCol={true}
                                />
                            </div>
                        )}
                    </div>

                    {/* Kompakt Alt Çubuk */}
                    <div className="px-5 py-3.5 border-t border-border/50 bg-muted/10 flex items-center justify-end gap-2.5">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={onClose}
                            disabled={isPending}
                            className="h-10 px-4 rounded-xl text-xs font-bold text-muted-foreground hover:bg-muted"
                        >
                            İptal
                        </Button>
                        <Button
                            type="submit"
                            disabled={isPending}
                            className="h-10 px-6 rounded-xl bg-blue-600 text-white hover:bg-blue-700 shadow-sm text-xs font-bold gap-2"
                        >
                            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Edit className="h-3.5 w-3.5" />}
                            Değişiklikleri Kaydet
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
