"use client";

import { useState, useMemo, useEffect } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { cn, getProductCompatibility, matchesProductSearch } from "@/lib/utils";
import { useTransition } from "react";
import {
  Search,
  Filter,
  MoreHorizontal,
  ArrowUpRight,
  Plus,
  Minus,
  Download,
  Edit,
  Trash2,
  ClipboardList,
  MoreVertical,
  ShoppingCart,
  MapPin,
  Barcode as BarcodeIcon,
  RefreshCw,
  ScanLine,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  SlidersHorizontal,
  X,
  RotateCcw,
  Building2,
  ArrowUpDown
} from "lucide-react";
import { ScannerModal } from "@/components/scanner/scanner-modal";
import { useScanner } from "@/hooks/use-scanner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RevealFinancial } from "@/components/ui/reveal-financial";
import { useDashboardData } from "@/lib/context/dashboard-data-context";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { addShortageItem, getCouriers, bulkAssignProductsToCourier } from "@/lib/actions/shortage-actions";
import { quickSellProduct, deleteProduct, ensureProductBarcode, regenerateProductBarcodes, adjustStockById, exportProducts } from "@/lib/actions/product-actions";
import { useQuery } from "@tanstack/react-query";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ProductDetailDrawer } from "./product-detail-drawer";
import { EditProductModal } from "./edit-product-modal";
import { DeleteOrMergeProductModal } from "./delete-or-merge-product-modal";
import { useTableSort } from "@/hooks/use-table-sort";
import { SortableHeader } from "@/components/ui/sortable-header";
import { getIndustryLabel } from "@/lib/industry-utils";
import { BarcodeLabelPrintDialog } from "@/components/barcode/barcode-label-print-dialog";


export function StockListTable({
  products,
  categories,
  suppliers = [],
  shop,
  totalCount = 0,
  pageSize = 20,
  currentPage = 1,
  aiSearchQuery,
}: {
  products: any[],
  categories: any[],
  suppliers?: any[],
  shop?: any,
  totalCount?: number,
  pageSize?: number,
  currentPage?: number;
  aiSearchQuery?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { defaultCurrency = "TRY", rates } = useDashboardData();
  const usdRate = Number(rates?.usd) > 0 ? Number(rates.usd) : 34;
  const isUSD = defaultCurrency === "USD";
  const highlightedId = searchParams.get("highlight");
  const activeAiSearch = aiSearchQuery || searchParams.get("ai_search");

  const handleClearAiSearch = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("ai_search");
    params.set("page", "1");
    startTransition(() => {
      router.replace(`?${params.toString()}`, { scroll: false });
    });
  };

  const [searchTerm, setSearchTerm] = useState(searchParams.get("q") || "");
  const [selectedCategory, setSelectedCategory] = useState<string>(searchParams.get("categoryId") || "ALL");
  const [selectedSupplier, setSelectedSupplier] = useState<string>(searchParams.get("supplierId") || "ALL");
  const [minPrice, setMinPrice] = useState<string>(searchParams.get("minPrice") || "");
  const [maxPrice, setMaxPrice] = useState<string>(searchParams.get("maxPrice") || "");
  const [minStock, setMinStock] = useState<string>(searchParams.get("minStock") || "");
  const [maxStock, setMaxStock] = useState<string>(searchParams.get("maxStock") || "");
  const [locationFilter, setLocationFilter] = useState<string>(searchParams.get("location") || "");
  const [sortOption, setSortOption] = useState<string>(searchParams.get("sort") || "updated_desc");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(() => {
    return Boolean(
      searchParams.get("minPrice") ||
      searchParams.get("maxPrice") ||
      searchParams.get("minStock") ||
      searchParams.get("maxStock") ||
      searchParams.get("location") ||
      (searchParams.get("sort") && searchParams.get("sort") !== "updated_desc")
    );
  });

  const [selectedProduct, setSelectedProduct] = useState<any>(null);
  const [printProduct, setPrintProduct] = useState<any>(null);
  const [printProducts, setPrintProducts] = useState<any[]>([]);

  const [isPending, startTransition] = useTransition();

  // Selection persistence across pages
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem("stock_selected_ids");
      return saved ? JSON.parse(saved) : [];
    }
    return [];
  });

  useEffect(() => {
    localStorage.setItem("stock_selected_ids", JSON.stringify(selectedIds));
  }, [selectedIds]);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isPrintDialogOpen, setIsPrintDialogOpen] = useState(false);
  const [deleteTargetProduct, setDeleteTargetProduct] = useState<any>(null);

  const [scannerRoomId, setScannerRoomId] = useState<string>("");
  const [isScannerModalOpen, setIsScannerModalOpen] = useState(false);

  type StockStatusType = "ALL" | "IN_STOCK" | "CRITICAL" | "OUT_OF_STOCK";
  const getInitialStockStatus = (): StockStatusType => {
    const s = searchParams.get("stockStatus");
    if (s === "IN_STOCK" || s === "CRITICAL" || s === "OUT_OF_STOCK") return s;
    if (searchParams.get("outOfStock") === "true") return "OUT_OF_STOCK";
    if (searchParams.get("isCritical") === "true") return "CRITICAL";
    return "ALL";
  };
  const [stockStatus, setStockStatus] = useState<StockStatusType>(getInitialStockStatus);

  const updateUrlParams = (updates: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(updates).forEach(([key, val]) => {
      if (val === null || val === "" || val === "ALL") {
        params.delete(key);
      } else {
        params.set(key, val);
      }
    });
    params.set("page", "1");
    startTransition(() => {
      router.replace(`?${params.toString()}`, { scroll: false });
    });
  };

  useEffect(() => {
    setStockStatus(getInitialStockStatus());
    setSelectedCategory(searchParams.get("categoryId") || "ALL");
    setSelectedSupplier(searchParams.get("supplierId") || "ALL");
    setSortOption(searchParams.get("sort") || "updated_desc");
  }, [searchParams]);

  const handleStockStatusChange = (nextStatus: StockStatusType) => {
    setStockStatus(nextStatus);
    updateUrlParams({
      stockStatus: nextStatus === "ALL" ? null : nextStatus,
      outOfStock: null,
      isCritical: null,
    });
  };

  const handleCategoryChange = (catId: string) => {
    setSelectedCategory(catId);
    updateUrlParams({ categoryId: catId === "ALL" ? null : catId });
  };

  const handleSupplierChange = (supId: string) => {
    setSelectedSupplier(supId);
    updateUrlParams({ supplierId: supId === "ALL" ? null : supId });
  };

  const handleSortChange = (nextSort: string) => {
    setSortOption(nextSort);
    updateUrlParams({ sort: nextSort === "updated_desc" ? null : nextSort });
  };

  const handleResetAllFilters = () => {
    setSearchTerm("");
    setSelectedCategory("ALL");
    setSelectedSupplier("ALL");
    setStockStatus("ALL");
    setMinPrice("");
    setMaxPrice("");
    setMinStock("");
    setMaxStock("");
    setLocationFilter("");
    setSortOption("updated_desc");
    startTransition(() => {
      router.replace("?page=1", { scroll: false });
    });
  };

  const [selectedCourierId, setSelectedCourierId] = useState<string>("");
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);

  const { initializeScannerRoom, sendSuccessFeedback } = useScanner(
    (barcode: string) => {
      setSearchTerm(barcode);
      sendSuccessFeedback("Ürün Arandı");
      toast.success("Barkod okutuldu");
      setIsScannerModalOpen(false);
    },
    { allowGlobal: true }
  );

  useEffect(() => {
    if (shop?.id) {
      setScannerRoomId(shop.id);
      initializeScannerRoom(shop.id);
    }
  }, [initializeScannerRoom, shop?.id]);

  const filteredProducts = useMemo(() => {
    const currentUrlQ = searchParams.get("q") || "";
    // Server already filters by q, categoryId, supplierId, stockStatus, price, stock, location.
    // Apply client-side search only during the brief 300ms debounce window while typing.
    if (searchTerm === currentUrlQ) return products;
    return products.filter((p) => matchesProductSearch(p, searchTerm));
  }, [products, searchTerm, searchParams]);

  const couriersQuery = useQuery<any[]>({
    queryKey: ["couriers-list"],
    queryFn: getCouriers,
  });

  // Debounced search update for URL
  useEffect(() => {
    const timer = setTimeout(() => {
      const currentQ = searchParams.get("q") || "";
      if (searchTerm === currentQ) return;
      updateUrlParams({ q: searchTerm || null });
    }, 300);

    return () => clearTimeout(timer);
  }, [searchTerm, searchParams]);

  // Debounced advanced numeric/location filter updates for URL
  useEffect(() => {
    const timer = setTimeout(() => {
      const currMinP = searchParams.get("minPrice") || "";
      const currMaxP = searchParams.get("maxPrice") || "";
      const currMinS = searchParams.get("minStock") || "";
      const currMaxS = searchParams.get("maxStock") || "";
      const currLoc = searchParams.get("location") || "";

      if (
        minPrice === currMinP &&
        maxPrice === currMaxP &&
        minStock === currMinS &&
        maxStock === currMaxS &&
        locationFilter === currLoc
      ) {
        return;
      }

      updateUrlParams({
        minPrice: minPrice || null,
        maxPrice: maxPrice || null,
        minStock: minStock || null,
        maxStock: maxStock || null,
        location: locationFilter.trim() || null,
      });
    }, 450);

    return () => clearTimeout(timer);
  }, [minPrice, maxPrice, minStock, maxStock, locationFilter, searchParams]);

  const activeAdvancedCount = useMemo(() => {
    let count = 0;
    if (minPrice || maxPrice) count++;
    if (minStock || maxStock) count++;
    if (locationFilter.trim()) count++;
    if (sortOption && sortOption !== "updated_desc") count++;
    return count;
  }, [minPrice, maxPrice, minStock, maxStock, locationFilter, sortOption]);

  const hasAnyFilter = useMemo(() => {
    return Boolean(
      searchTerm.trim() ||
      selectedCategory !== "ALL" ||
      selectedSupplier !== "ALL" ||
      stockStatus !== "ALL" ||
      activeAdvancedCount > 0 ||
      activeAiSearch
    );
  }, [searchTerm, selectedCategory, selectedSupplier, stockStatus, activeAdvancedCount, activeAiSearch]);

  const { sortedData, sortField, sortOrder, toggleSort } = useTableSort(filteredProducts, undefined, null);
  const selectedProducts = useMemo(
    () => sortedData.filter((product: any) => selectedIds.includes(product.id)),
    [sortedData, selectedIds]
  );

  // Auto-select courier if existing shortage items have one assigned
  useEffect(() => {
    if (selectedProducts.length > 0) {
      const assignedCouriers = selectedProducts.flatMap(p =>
        (p.shortageItems || [])
          .filter((si: any) => !si.isResolved && si.assignedToId)
          .map((si: any) => si.assignedToId)
      );

      if (assignedCouriers.length > 0 && !selectedCourierId) {
        setSelectedCourierId(assignedCouriers[0]);
      }
    }
  }, [selectedProducts, selectedCourierId]);
  const allVisibleSelected = sortedData.length > 0 && sortedData.every((product: any) => selectedIds.includes(product.id));

  const toggleProductSelection = (productId: string) => {
    setSelectedIds((current) =>
      current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]
    );
  };

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((current) => current.filter((id) => !sortedData.some((product: any) => product.id === id)));
      return;
    }

    setSelectedIds((current) => Array.from(new Set([...current, ...sortedData.map((product: any) => product.id)])));
  };

  const handleBulkAssign = async (courierId: string | null) => {
    if (selectedIds.length === 0) return;
    setIsBulkProcessing(true);
    try {
      const res = await bulkAssignProductsToCourier(selectedIds, courierId);
      if (res.success) {
        toast.success(courierId ? `${res.count} ürün kuryeye atandı.` : `${res.count} ürün eksik listesine eklendi.`);
        setSelectedIds([]);
        router.refresh();
      } else {
        toast.error(res.error || "İşlem başarısız.");
      }
    } catch (error) {
      toast.error("İşlem sırasında hata oluştu.");
    } finally {
      setIsBulkProcessing(false);
    }
  };

  const [isExporting, setIsExporting] = useState(false);

  const escapeCsvCell = (val: any) => {
    const str = val === null || val === undefined ? "" : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const downloadCsvFromProducts = (items: any[], filenamePrefix: string) => {
    if (!items || items.length === 0) {
      toast.error("Dışa aktarılacak ürün bulunamadı.");
      return;
    }

    const headers = [
      "Ürün Adı",
      "Uyumlu Modeller",
      "SKU",
      "Barkod",
      "Kategori",
      "Tedarikçi",
      "Raf / Konum",
      "Stok",
      "Kritik Stok",
      "Stok Durumu",
      "Alış (TL)",
      "Alış (USD)",
      "Satış (TL)",
      "Satış (USD)"
    ];

    const csvData = items.map((p) => {
      const stockNum = Number(p.stock ?? 0);
      const critNum = Number(p.criticalStock ?? 1);
      const stockState = stockNum <= 0 ? "Tükendi" : stockNum <= critNum ? "Kritik Stok" : "Stokta";
      return [
        escapeCsvCell(p.name),
        escapeCsvCell(getProductCompatibility(p) || "-"),
        escapeCsvCell(p.sku || "-"),
        escapeCsvCell(p.barcode || "-"),
        escapeCsvCell(p.category?.name || "-"),
        escapeCsvCell(p.supplier?.name || "-"),
        escapeCsvCell(p.location || "-"),
        stockNum,
        critNum,
        escapeCsvCell(stockState),
        Number(p.buyPrice ?? 0).toFixed(2),
        p.buyPriceUsd ? Number(p.buyPriceUsd).toFixed(2) : "-",
        Number(p.sellPrice ?? 0).toFixed(2),
        p.sellPriceUsd ? Number(p.sellPriceUsd).toFixed(2) : "-"
      ];
    });

    const csvContent = "\uFEFF" + [headers.map(escapeCsvCell).join(";"), ...csvData.map((row) => row.join(";"))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `${filenamePrefix}_${new Date().toISOString().split("T")[0]}.csv`);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`${items.length} ürün Excel/CSV olarak dışa aktarıldı.`);
  };

  const handleExportMode = async (mode: "ALL_FILTERED" | "CURRENT_PAGE" | "SELECTED") => {
    if (mode === "CURRENT_PAGE") {
      downloadCsvFromProducts(sortedData, "stok_sayfa_listesi");
      return;
    }

    if (mode === "SELECTED") {
      if (selectedIds.length === 0) {
        toast.error("Önce en az bir ürün seçmelisiniz.");
        return;
      }
      setIsExporting(true);
      try {
        const res = await exportProducts({ ids: selectedIds });
        if (res.success) {
          downloadCsvFromProducts(res.products, "stok_secilen_urunler");
        } else {
          toast.error(res.error || "Seçili ürünler dışa aktarılamadı.");
        }
      } catch {
        toast.error("Dışa aktarma sırasında hata oluştu.");
      } finally {
        setIsExporting(false);
      }
      return;
    }

    // ALL_FILTERED: Fetch ALL matching products from server without page limit
    setIsExporting(true);
    try {
      const parseNum = (val: string) => (val !== "" && !isNaN(Number(val)) ? Number(val) : undefined);
      const res = await exportProducts({
        search: searchTerm.trim() || undefined,
        categoryId: selectedCategory !== "ALL" ? selectedCategory : undefined,
        supplierId: selectedSupplier !== "ALL" ? selectedSupplier : undefined,
        location: locationFilter.trim() || undefined,
        minPrice: parseNum(minPrice),
        maxPrice: parseNum(maxPrice),
        minStock: parseNum(minStock),
        maxStock: parseNum(maxStock),
        isCritical: stockStatus === "CRITICAL",
        outOfStock: stockStatus === "OUT_OF_STOCK",
        inStock: stockStatus === "IN_STOCK",
        sort: sortOption !== "updated_desc" ? sortOption : undefined,
      });

      if (res.success) {
        const prefix =
          stockStatus === "OUT_OF_STOCK"
            ? "stogu_bitenler"
            : stockStatus === "CRITICAL"
            ? "kritik_stoklar"
            : stockStatus === "IN_STOCK"
            ? "stokta_olanlar"
            : "stok_listesi";
        downloadCsvFromProducts(res.products, prefix);
      } else {
        toast.error(res.error || "Dışa aktarma başarısız.");
      }
    } catch {
      toast.error("Dışa aktarma sırasında hata oluştu.");
    } finally {
      setIsExporting(false);
    }
  };

  const onAddToShortage = async (product: any) => {
    try {
      const res = await addShortageItem({ productId: product.id, name: product.name, quantity: 1 });
      if (res.success) {
        toast.success(`${product.name} eksikler listesine eklendi.`);
      } else {
        toast.error("İşlem başarısız.");
      }
    } catch (error) {
      toast.error("İşlem başarısız.");
    }
  };

  const onQuickSell = async (product: any) => {
    if (product.stock <= 0) {
      toast.error("Stokta ürün bulunmuyor.");
      return;
    }

    const confirm = window.confirm(`${product.name} için 1 adet hızlı satış yapılacak. Onaylıyor musunuz?`);
    if (!confirm) return;

    try {
      const res = await quickSellProduct(product.id, 1);
      if (res.success) {
        toast.success("Hızlı satış işlemi tamamlandı.");
      } else {
        toast.error(res.error);
      }
    } catch (error) {
      toast.error("Satış işlemi sırasında bir hata oluştu.");
    }
  };

  const handleAdjustStock = async (e: React.MouseEvent, productId: string, amount: number) => {
    e.stopPropagation();
    try {
      const res = await adjustStockById(productId, amount);
      if (res.success) {
        toast.success(amount > 0 ? "Stok artırıldı." : "Stok azaltıldı.", { duration: 1000 });
        router.refresh();
      } else {
        toast.error(res.error);
      }
    } catch (error) {
      toast.error("Stok güncellenemedi.");
    }
  };

  const handleProductClick = (product: any) => {
    setSelectedProduct(product);
    setIsDrawerOpen(true);
  };

  const handleEditClick = (product: any) => {
    setSelectedProduct(product);
    setIsEditModalOpen(true);
  };

  const handlePrintClick = async (product: any) => {
    try {
      if (product.barcode) {
        setPrintProduct(product);
        setPrintProducts([]);
        setIsPrintDialogOpen(true);
        return;
      }

      toast.loading("Barkod oluşturuluyor...", { id: "ensure-barcode" });
      const res = await ensureProductBarcode(product.id);
      toast.dismiss("ensure-barcode");

      if (res.success && res.product) {
        setPrintProduct({ ...product, ...res.product });
        setPrintProducts([]);
        setIsPrintDialogOpen(true);
        toast.success("Barkod hazırlandı.");
      } else {
        toast.error(res.error || "Barkod oluşturulamadı.");
      }
    } catch (error) {
      toast.dismiss("ensure-barcode");
      toast.error("Barkod yazdırma hazırlanamadı.");
    }
  };

  const handleBulkPrint = async (regenerate = false) => {
    if (selectedProducts.length === 0) {
      toast.error("Barkod yazdırmak için ürün seçin.");
      return;
    }

    try {
      let productsForPrint = selectedProducts;
      const productsWithoutBarcode = selectedProducts.filter((product: any) => !product.barcode);
      const idsToRegenerate = regenerate
        ? selectedProducts.map((product: any) => product.id)
        : productsWithoutBarcode.map((product: any) => product.id);

      if (idsToRegenerate.length > 0) {
        toast.loading(regenerate ? "Barkodlar ürün adına göre yenileniyor..." : "Eksik barkodlar hazırlanıyor...", { id: "bulk-barcodes" });
        const res = await regenerateProductBarcodes(idsToRegenerate);
        toast.dismiss("bulk-barcodes");

        if (!res.success || !res.products) {
          toast.error(res.error || "Barkodlar hazırlanamadı.");
          return;
        }

        const updatedById = new Map(res.products.map((updatedProduct: any) => [updatedProduct.id, updatedProduct]));
        productsForPrint = selectedProducts.map((selectedProduct: any) => ({
          ...selectedProduct,
          ...(updatedById.get(selectedProduct.id) || {}),
        }));
        router.refresh();
      }

      setPrintProduct(null);
      setPrintProducts(productsForPrint);
      setIsPrintDialogOpen(true);
      toast.success(regenerate ? "Barkodlar yenilendi, yazdırmaya hazır." : "Toplu barkod çıktısı hazır.");
    } catch (error) {
      toast.dismiss("bulk-barcodes");
      toast.error("Toplu barkod çıktısı hazırlanamadı.");
    }
  };

  const handleDeleteClick = (product: any) => {
    setDeleteTargetProduct(product);
  };

  return (
    <div className="space-y-4">
      {activeAiSearch && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-violet-500/10 dark:bg-violet-500/15 border-b border-violet-500/20 text-xs">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-600 text-white font-bold text-[10px] tracking-wide uppercase shadow-xs">
              <Sparkles className="h-3 w-3 animate-pulse" />
              BAŞAR AI Doğal Dil Filtresi
            </span>
            <span className="font-semibold text-foreground italic">
              "{activeAiSearch}"
            </span>
            <span className="text-muted-foreground/80">• {totalCount} ürün listelendi</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearAiSearch}
            className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground rounded-lg hover:bg-violet-500/15"
          >
            Filtreyi Temizle ✕
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-3 p-4 lg:p-6 border-b border-border/50 bg-transparent">
        {/* Üst Araç Çubuğu: Arama, Kategori, Tedarikçi, Detaylı Filtre, Dışa Aktar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/80" />
            <Input
              placeholder={`${getIndustryLabel(shop, "productLabel")} adı, uyumlu model, SKU veya barkod ara...`}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 pr-20 bg-muted/30 border-border rounded-xl text-[13px] font-medium text-foreground h-10 placeholder:text-muted-foreground/80 focus-visible:ring-1 focus-visible:ring-primary/50 transition-all"
            />
            {searchTerm && (
              <Button
                variant="ghost"
                size="icon"
                title="Aramayı Temizle"
                className="absolute right-9 top-1/2 -translate-y-1/2 h-7 w-7 text-muted-foreground hover:text-foreground rounded-lg"
                onClick={() => setSearchTerm("")}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              title="Barkod Tara"
              className="absolute right-1 top-1/2 -translate-y-1/2 h-8 w-8 text-muted-foreground hover:text-blue-500 hover:bg-blue-500/10 rounded-lg transition-colors"
              onClick={() => setIsScannerModalOpen(true)}
            >
              <ScanLine className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Kategori Filtresi (Sunucu Taraflı) */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "h-10 px-3.5 text-[12px] font-medium rounded-xl transition-colors",
                    selectedCategory !== "ALL"
                      ? "bg-primary/10 border-primary/30 text-primary font-semibold"
                      : "text-foreground bg-muted/30 border-border hover:bg-muted"
                  )}
                >
                  <Filter className="h-3.5 w-3.5 mr-2 opacity-70" />
                  <span className="max-w-[140px] truncate">
                    {selectedCategory === "ALL" ? "Tüm Kategoriler" : categories.find(c => c.id === selectedCategory)?.name || "Kategori"}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground shadow-xl min-w-[210px] max-h-[320px] overflow-y-auto">
                <DropdownMenuItem onClick={() => handleCategoryChange("ALL")} className="text-[12px] font-medium p-2.5 cursor-pointer focus:bg-muted">
                  Tüm Kategoriler
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-border/50" />
                {categories.map(cat => (
                  <DropdownMenuItem
                    key={cat.id}
                    onClick={() => handleCategoryChange(cat.id)}
                    className={cn(
                      "text-[12px] font-medium p-2.5 cursor-pointer focus:bg-muted",
                      selectedCategory === cat.id && "bg-primary/10 text-primary font-bold"
                    )}
                  >
                    {cat.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Tedarikçi Filtresi (Sunucu Taraflı) */}
            {suppliers.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      "h-10 px-3.5 text-[12px] font-medium rounded-xl transition-colors",
                      selectedSupplier !== "ALL"
                        ? "bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400 font-semibold"
                        : "text-foreground bg-muted/30 border-border hover:bg-muted"
                    )}
                  >
                    <Building2 className="h-3.5 w-3.5 mr-2 opacity-70" />
                    <span className="max-w-[140px] truncate">
                      {selectedSupplier === "ALL" ? "Tüm Tedarikçiler" : suppliers.find(s => s.id === selectedSupplier)?.name || "Tedarikçi"}
                    </span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground shadow-xl min-w-[210px] max-h-[320px] overflow-y-auto">
                  <DropdownMenuItem onClick={() => handleSupplierChange("ALL")} className="text-[12px] font-medium p-2.5 cursor-pointer focus:bg-muted">
                    Tüm Tedarikçiler
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-border/50" />
                  {suppliers.map(sup => (
                    <DropdownMenuItem
                      key={sup.id}
                      onClick={() => handleSupplierChange(sup.id)}
                      className={cn(
                        "text-[12px] font-medium p-2.5 cursor-pointer focus:bg-muted",
                        selectedSupplier === sup.id && "bg-amber-500/10 text-amber-600 font-bold"
                      )}
                    >
                      {sup.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* Detaylı Filtreler Toggle */}
            <Button
              variant="outline"
              onClick={() => setShowAdvancedFilters(prev => !prev)}
              className={cn(
                "h-10 px-3.5 text-[12px] font-medium rounded-xl transition-all gap-2",
                showAdvancedFilters || activeAdvancedCount > 0
                  ? "bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-400 font-semibold"
                  : "text-foreground bg-muted/30 border-border hover:bg-muted"
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Detaylı Filtre</span>
              {activeAdvancedCount > 0 && (
                <Badge className="h-4 min-w-[16px] px-1 text-[10px] bg-blue-600 text-white border-none rounded-full">
                  {activeAdvancedCount}
                </Badge>
              )}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  disabled={isExporting}
                  variant="outline"
                  className="h-10 px-3.5 text-[12px] font-medium text-foreground bg-muted/30 border-border rounded-xl hover:bg-muted transition-colors gap-1.5"
                >
                  {isExporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                  <span>Dışa Aktar</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground shadow-xl min-w-[240px]">
                <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Excel / CSV Dışa Aktarım
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-border/50" />
                {selectedIds.length > 0 && (
                  <DropdownMenuItem
                    onClick={() => handleExportMode("SELECTED")}
                    className="text-[12px] font-bold p-2.5 cursor-pointer text-primary focus:bg-primary/10 flex items-center justify-between"
                  >
                    <span>Seçilen Ürünler</span>
                    <Badge variant="secondary" className="text-[10px] h-5 px-1.5">{selectedIds.length}</Badge>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={() => handleExportMode("ALL_FILTERED")}
                  className="text-[12px] font-medium p-2.5 cursor-pointer focus:bg-muted flex items-center justify-between"
                >
                  <span>{hasAnyFilter ? "Filtrelenen Tüm Ürünler" : "Tüm Envanter"}</span>
                  <Badge variant="outline" className="text-[10px] h-5 px-1.5">{totalCount}</Badge>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => handleExportMode("CURRENT_PAGE")}
                  className="text-[12px] font-medium p-2.5 cursor-pointer focus:bg-muted flex items-center justify-between"
                >
                  <span>Sadece Bu Sayfadakiler</span>
                  <Badge variant="outline" className="text-[10px] h-5 px-1.5">{sortedData.length}</Badge>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* İkinci Satır: Stok Durumu Sekmeleri, Sonuç Sayısı & Toplu Seçim Eylemleri */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-muted/40 rounded-xl border border-border/60 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => handleStockStatusChange("ALL")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap",
                stockStatus === "ALL"
                  ? "bg-background text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Tümü
            </button>
            <button
              type="button"
              onClick={() => handleStockStatusChange("IN_STOCK")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1.5 whitespace-nowrap",
                stockStatus === "IN_STOCK"
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Stokta Olanlar
            </button>
            <button
              type="button"
              onClick={() => handleStockStatusChange("CRITICAL")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1.5 whitespace-nowrap",
                stockStatus === "CRITICAL"
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              Kritik Stok
            </button>
            <button
              type="button"
              onClick={() => handleStockStatusChange("OUT_OF_STOCK")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1.5 whitespace-nowrap",
                stockStatus === "OUT_OF_STOCK"
                  ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
              Stoğu Bitenler
            </button>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            {isPending && (
              <span className="flex items-center gap-1.5 text-[11px] text-primary font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Güncelleniyor...
              </span>
            )}
            <span className="text-[11px] font-semibold text-muted-foreground bg-muted/40 px-2.5 py-1 rounded-lg border border-border/40">
              {totalCount} ürün
            </span>
            {hasAnyFilter && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleResetAllFilters}
                className="h-8 px-2.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 rounded-lg gap-1"
              >
                <RotateCcw className="h-3 w-3" />
                Tümünü Temizle
              </Button>
            )}
          </div>
        </div>

        {/* Açılır Detaylı Filtreler Paneli */}
        {showAdvancedFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-border/40 animate-in fade-in slide-in-from-top-1 duration-200">
            {/* Fiyat Aralığı */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Fiyat Aralığı (Min - Max)
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  placeholder="Min"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  className="h-9 text-xs bg-muted/30 border-border rounded-xl"
                />
                <span className="text-muted-foreground text-xs">-</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  className="h-9 text-xs bg-muted/30 border-border rounded-xl"
                />
              </div>
            </div>

            {/* Stok Adedi Aralığı */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Stok Adedi Aralığı
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  placeholder="Min Adet"
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  className="h-9 text-xs bg-muted/30 border-border rounded-xl"
                />
                <span className="text-muted-foreground text-xs">-</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="Max Adet"
                  value={maxStock}
                  onChange={(e) => setMaxStock(e.target.value)}
                  className="h-9 text-xs bg-muted/30 border-border rounded-xl"
                />
              </div>
            </div>

            {/* Raf / Konum */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Raf / Konum
              </label>
              <div className="relative">
                <MapPin className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Örn: Raf A1, Vitrin..."
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  className="pl-8 h-9 text-xs bg-muted/30 border-border rounded-xl"
                />
              </div>
            </div>

            {/* Sunucu Taraflı Sıralama */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                <ArrowUpDown className="h-3 w-3" /> Sıralama
              </label>
              <Select value={sortOption} onValueChange={handleSortChange}>
                <SelectTrigger className="h-9 text-xs rounded-xl border-border bg-muted/30">
                  <SelectValue placeholder="Sıralama seç..." />
                </SelectTrigger>
                <SelectContent className="rounded-xl border-border">
                  <SelectItem value="updated_desc" className="text-xs">Son Güncellenenler</SelectItem>
                  <SelectItem value="name_asc" className="text-xs">İsim (A → Z)</SelectItem>
                  <SelectItem value="name_desc" className="text-xs">İsim (Z → A)</SelectItem>
                  <SelectItem value="stock_asc" className="text-xs">Stok (Azdan Çoğa)</SelectItem>
                  <SelectItem value="stock_desc" className="text-xs">Stok (Çoktan Aza)</SelectItem>
                  <SelectItem value="price_asc" className="text-xs">Satış Fiyatı (Ucuz → Pahalı)</SelectItem>
                  <SelectItem value="price_desc" className="text-xs">Satış Fiyatı (Pahalı → Ucuz)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {/* Toplu Seçim Aksiyon Barı */}
        {selectedProducts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border/40 animate-in zoom-in-95 duration-200">
            <Badge variant="secondary" className="h-9 rounded-xl px-3 whitespace-nowrap">
              {selectedProducts.length} seçili
            </Badge>

            <Select value={selectedCourierId} onValueChange={setSelectedCourierId}>
              <SelectTrigger className="w-[180px] h-9 text-[12px] rounded-xl border-border bg-muted/30">
                <SelectValue placeholder={couriersQuery.isPending ? "YÜKLENİYOR..." : "KURYE SEÇ..."} />
              </SelectTrigger>
              <SelectContent className="rounded-xl border-border z-[110]">
                {couriersQuery.isPending ? (
                  <div className="p-4 text-center">
                    <Loader2 className="h-4 w-4 animate-spin mx-auto text-primary" />
                  </div>
                ) : couriersQuery.data?.length === 0 ? (
                  <div className="p-4 text-center text-[10px] text-muted-foreground uppercase tracking-widest">
                    PERSONEL BULUNAMADI
                  </div>
                ) : (
                  couriersQuery.data?.map(c => (
                    <SelectItem key={c.id} value={c.id} className="text-xs">
                      {c.name} {c.surname} ({c.role})
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>

            <Button
              disabled={isBulkProcessing || !selectedCourierId}
              onClick={() => handleBulkAssign(selectedCourierId)}
              className="h-9 rounded-xl px-4 text-[12px] font-medium bg-primary text-primary-foreground hover:opacity-90"
            >
              {isBulkProcessing ? <Loader2 className="h-3 w-3 animate-spin" /> : "ATAMA YAP"}
            </Button>

            <Button
              variant="outline"
              disabled={isBulkProcessing}
              onClick={() => handleBulkAssign(null)}
              className="h-9 rounded-xl px-4 text-[12px] font-medium bg-muted/30 border-border"
            >
              {isBulkProcessing ? <Loader2 className="h-3 w-3 animate-spin" /> : "EKSİK LİSTESİ"}
            </Button>

            <Button onClick={() => handleBulkPrint(false)} variant="outline" className="h-9 px-4 text-[12px] font-medium bg-muted/30 border-border rounded-xl gap-2">
              <BarcodeIcon className="h-3.5 w-3.5" />
              Seçilenleri Yazdır
            </Button>

            <Button
              onClick={() => handleExportMode("SELECTED")}
              disabled={isExporting}
              variant="outline"
              className="h-9 px-4 text-[12px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20 rounded-xl gap-2"
            >
              {isExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Seçilenleri Dışa Aktar
            </Button>
          </div>
        )}
      </div>

      <div className="p-0">
        <div className="block lg:hidden space-y-4 p-4">
          {sortedData.length === 0 ? (
            <p className="text-center py-10 text-muted-foreground/80 ">Ürün bulunamadı.</p>
          ) : (
            sortedData.map((product: any) => (
              <div
                key={product.id}
                className={cn(
                  "bg-card p-5 rounded-2xl border border-border shadow-sm space-y-4 cursor-pointer relative overflow-hidden",
                  highlightedId === product.id ? "ring-2 ring-primary bg-primary/5 animate-in fade-in zoom-in duration-500" : ""
                )}
                onClick={() => handleProductClick(product)}
              >
                {highlightedId === product.id && (
                  <div className="absolute inset-0 bg-primary/10 animate-pulse pointer-events-none" />
                )}
                <div className="flex justify-between items-start gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <Checkbox
                      checked={selectedIds.includes(product.id)}
                      onCheckedChange={() => toggleProductSelection(product.id)}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <h3 className="font-semibold text-foreground text-[14px] leading-tight">{product.name}</h3>
                      {getProductCompatibility(product) && (
                        <p className="text-[11px] text-blue-600 dark:text-blue-400 font-medium mt-0.5 line-clamp-1">
                          Uyumlu: {getProductCompatibility(product)}
                        </p>
                      )}
                      <p className="text-[11px] text-muted-foreground font-medium mt-1">SKU: {product.sku || '-'}</p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <div className="bg-muted px-2 py-0.5 rounded-md border border-border text-[10px] font-medium text-muted-foreground">
                      {product.category.name}
                    </div>
                    {product.location && (
                      <div className="flex items-center gap-1 text-muted-foreground/80">
                        <MapPin className="h-3 w-3" />
                        <span className="text-[10px] font-medium">{product.location}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="bg-muted/40 p-3 rounded-xl border border-border flex flex-col justify-center">
                    <p className="text-[9px] font-medium text-muted-foreground/80 mb-1.5 uppercase tracking-wider">STOK DURUMU</p>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {product.stock <= product.criticalStock ? (
                          <div className="flex items-center gap-1.5">
                            <div className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.6)]" />
                            <span className="text-[13px] font-semibold text-rose-500">{product.stock} Adet</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]" />
                            <span className="text-[13px] font-medium text-foreground">{product.stock} Adet</span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          onClick={(e) => handleAdjustStock(e, product.id, -1)}
                          variant="outline"
                          size="icon"
                          className="h-7 w-7 rounded-lg border-border/50 hover:bg-rose-500/10 hover:text-rose-500 transition-colors"
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <Button
                          onClick={(e) => handleAdjustStock(e, product.id, 1)}
                          variant="outline"
                          size="icon"
                          className="h-7 w-7 rounded-lg border-border/50 hover:bg-emerald-500/10 hover:text-emerald-500 transition-colors"
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  </div>
                  <div className="bg-muted/40 p-3 rounded-xl border border-border flex flex-col justify-center text-right">
                    <p className="text-[9px] font-medium text-muted-foreground/80 mb-1.5 uppercase tracking-wider">SATIŞ FİYATI</p>
                    <div className="flex flex-col items-end gap-1">
                      {isUSD ? (
                        <>
                          <span className="text-[14px] font-semibold text-foreground">
                            ${Number(product.sellPriceUsd ? product.sellPriceUsd : (Number(product.sellPrice || 0) / usdRate)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <span className="text-[10px] text-muted-foreground font-medium bg-muted/60 px-1.5 py-0.5 rounded border border-border/40">
                            ₺{Number(product.sellPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-[14px] font-semibold text-foreground">
                            ₺{Number(product.sellPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          {product.sellPriceUsd && (
                            <span className="text-[10px] text-emerald-500 font-medium bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                              ${Number(product.sellPriceUsd).toFixed(2)}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 mt-1 border-t border-border/50">
                  <div className="flex flex-col items-start gap-1">
                    <div className="flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px] text-rose-500">MALİYET</div>
                    <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-2 py-1">
                      {isUSD ? (
                        <>
                          <RevealFinancial 
                            amount={product.buyPriceUsd ? Number(product.buyPriceUsd) : (Number(product.buyPrice || 0) / usdRate)} 
                            prefix="$" 
                            decimals={2} 
                            className="text-[12px] text-rose-500 font-semibold" 
                          />
                          <span className="text-[10px] text-muted-foreground font-medium bg-muted/60 px-1.5 py-0.5 rounded border border-border/40">
                            ₺{Number(product.buyPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </>
                      ) : (
                        <>
                          <RevealFinancial amount={product.buyPrice} prefix="₺" decimals={2} className="text-[12px] text-rose-500 font-semibold" />
                          {product.buyPriceUsd && (
                            <span className="text-[11px] text-blue-400 flex items-center gap-1 bg-blue-500/10 px-1.5 py-0.5 rounded border border-blue-500/20">
                              ${Number(product.buyPriceUsd).toFixed(2)}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button onClick={(e) => { e.stopPropagation(); onAddToShortage(product); }} variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-blue-400 hover:bg-blue-500/10 transition-all">
                      <Plus className="h-4 w-4" />
                    </Button>
                    <Button onClick={(e) => { e.stopPropagation(); handlePrintClick(product); }} variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-violet-400 hover:bg-violet-500/10 transition-all" title="Barkod Yazdır">
                      <BarcodeIcon className="h-4 w-4" />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-muted transition-all outline-none">
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-48 shadow-xl">
                        <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onQuickSell(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-muted">
                          <ShoppingCart className="h-3.5 w-3.5 text-emerald-500" /> Hızlı Satış
                        </DropdownMenuItem>
                        <DropdownMenuSeparator className="bg-white/5" />
                        <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleEditClick(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-white/5">
                          <Edit className="h-3.5 w-3.5 text-blue-500" /> Düzenle
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handlePrintClick(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-white/5">
                          <BarcodeIcon className="h-3.5 w-3.5 text-violet-500" /> Barkod Yazdır
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={(e) => { e.stopPropagation(); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-white/5">
                          <ClipboardList className="h-3.5 w-3.5 text-orange-400" /> Hareket Geçmişi
                        </DropdownMenuItem>
                        <DropdownMenuSeparator className="bg-white/5" />
                        <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleDeleteClick(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer text-rose-500 focus:text-rose-400 focus:bg-rose-400/10">
                          <Trash2 className="h-3.5 w-3.5" /> Sil
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <Table className="hidden lg:table">
          <TableHeader>
            <TableRow className="border-b border-border/50 hover:bg-transparent">
              <TableHead className="w-12 py-3 pl-8 h-11">
                <Checkbox checked={allVisibleSelected} onCheckedChange={toggleAllVisible} />
              </TableHead>
              <TableHead className="font-medium py-3 h-11">
                <SortableHeader label={`${getIndustryLabel(shop, "productLabel")} Bilgisi`} field="name" sortField={sortField as string} sortOrder={sortOrder} onSort={toggleSort} />
              </TableHead>
              <TableHead className="font-medium py-3 h-11">
                <SortableHeader label="Kategori" field="categoryId" sortField={sortField as string} sortOrder={sortOrder} onSort={toggleSort} />
              </TableHead>
              <TableHead className="font-medium py-3 h-11">
                <SortableHeader label="Stok" field="stock" sortField={sortField as string} sortOrder={sortOrder} onSort={toggleSort} align="center" />
              </TableHead>
              <TableHead className="font-medium py-3 h-11">
                <SortableHeader label="Fiyat" field="sellPrice" sortField={sortField as string} sortOrder={sortOrder} onSort={toggleSort} align="right" />
              </TableHead>
              <TableHead className="font-medium py-3 pr-8 h-11 text-right text-[10px] uppercase tracking-widest text-muted-foreground/60">İŞLEMLER</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedData.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-[13px] font-medium text-muted-foreground/80">Kayıtlı ürün bulunamadı.</TableCell>
              </TableRow>
            ) : (
              sortedData.map((product: any) => (
                <TableRow
                  key={product.id}
                  className={cn(
                    "border-b border-border/40 hover:bg-muted/40 transition-colors group cursor-pointer relative",
                    highlightedId === product.id ? "bg-primary/20 ring-2 ring-primary ring-inset animate-in fade-in duration-500" : ""
                  )}
                  onClick={() => handleProductClick(product)}
                >
                  <TableCell className="py-4 pl-8 relative" onClick={(e) => { e.stopPropagation(); }}>
                    {highlightedId === product.id && (
                      <div className="absolute inset-0 bg-primary/10 animate-pulse pointer-events-none z-0" />
                    )}
                    <Checkbox
                      checked={selectedIds.includes(product.id)}
                      onCheckedChange={() => toggleProductSelection(product.id)}
                    />
                  </TableCell>
                  <TableCell className="py-4">
                    <div className="flex flex-col">
                      <span className="text-[13px] font-medium text-foreground/90 group-hover:text-blue-400 transition-colors">{product.name}</span>
                      {getProductCompatibility(product) && (
                        <span className="text-[11px] text-blue-600/90 dark:text-blue-400/90 font-medium mt-0.5 line-clamp-1" title={getProductCompatibility(product)}>
                          Uyumlu: {getProductCompatibility(product)}
                        </span>
                      )}
                      <span className="text-[11px] text-muted-foreground/80 font-medium mt-0.5">SKU: {product.sku || 'Belirtilmedi'}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1.5 items-start">
                      <span className="text-[12px] font-medium text-muted-foreground bg-muted border border-border/50 px-2 py-0.5 rounded-md">
                        {product.category.name}
                      </span>
                      {product.location && (
                        <div className="flex items-center gap-1.5 text-muted-foreground/80">
                          <MapPin className="h-3 w-3" />
                          <span className="text-[11px] font-medium">{product.location}</span>
                        </div>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-center gap-4">
                      <Button
                        onClick={(e) => handleAdjustStock(e, product.id, -1)}
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 rounded-full opacity-0 group-hover:opacity-100 hover:bg-rose-500/10 hover:text-rose-500 transition-all border border-transparent hover:border-rose-500/20"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>

                      <div className="flex flex-col items-center justify-center gap-1 min-w-[60px]">
                        <div className="flex items-center gap-2">
                          {product.stock <= product.criticalStock ? (
                            <div className="flex items-center gap-1.5">
                              <div className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.6)]" />
                              <span className="text-[12px] font-semibold text-rose-400">{product.stock} Adet</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.4)]" />
                              <span className="text-[12px] font-medium text-foreground">{product.stock} Adet</span>
                            </div>
                          )}
                        </div>
                        {product.stock <= product.criticalStock && (
                          <span className="text-[10px] font-medium text-rose-500/80 uppercase tracking-tighter">
                            {product.stock === 0 ? 'Tükendi' : 'Kritik'}
                          </span>
                        )}
                      </div>

                      <Button
                        onClick={(e) => handleAdjustStock(e, product.id, 1)}
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 rounded-full opacity-0 group-hover:opacity-100 hover:bg-emerald-500/10 hover:text-emerald-500 transition-all border border-transparent hover:border-emerald-500/20"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-col items-end">
                      <div className="flex items-center gap-2">
                        {isUSD ? (
                          <>
                            <span className="text-[10px] font-semibold text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded border border-border/40">
                              ₺{Number(product.sellPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                            <span className="text-[14px] font-semibold text-foreground transition-colors">
                              ${Number(product.sellPriceUsd ? product.sellPriceUsd : (Number(product.sellPrice || 0) / usdRate)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </>
                        ) : (
                          <>
                            {product.sellPriceUsd && (
                              <span className="text-[10px] font-semibold text-emerald-500 bg-emerald-500/5 px-1.5 py-0.5 rounded border border-emerald-500/20">
                                ${Number(product.sellPriceUsd).toFixed(2)}
                              </span>
                            )}
                            <span className="text-[14px] font-semibold text-foreground transition-colors">
                              ₺{Number(product.sellPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[9px] uppercase tracking-widest text-rose-500">Maliyet:</span>
                        <div className="flex items-center gap-1.5 bg-rose-500/5 px-2 py-0.5 rounded-lg border border-rose-500/30">
                          {isUSD ? (
                            <>
                              <RevealFinancial 
                                amount={product.buyPriceUsd ? Number(product.buyPriceUsd) : (Number(product.buyPrice || 0) / usdRate)} 
                                prefix="$" 
                                decimals={2} 
                                className="text-[11px] text-rose-500 font-semibold" 
                              />
                              <span className="text-[9px] text-muted-foreground/50">=</span>
                              <span className="text-[10px] font-semibold text-muted-foreground">
                                ₺{Number(product.buyPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </>
                          ) : (
                            <>
                              {product.buyPriceUsd && (
                                <>
                                  <span className="text-[10px] font-semibold text-blue-400/90">${Number(product.buyPriceUsd).toFixed(2)}</span>
                                  <span className="text-[9px] text-muted-foreground/50">=</span>
                                </>
                              )}
                              <RevealFinancial amount={product.buyPrice} prefix="₺" decimals={2} className="text-[11px] text-rose-500 font-semibold" />
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right pr-4">
                    <div className="flex items-center justify-end gap-1 transition-opacity">
                      <Button onClick={(e) => { e.stopPropagation(); onAddToShortage(product); }} variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-blue-400 hover:bg-blue-500/10 transition-all" title="Eksik Listesine Ekle">
                        <Plus className="h-4 w-4" />
                      </Button>
                      <Button onClick={(e) => { e.stopPropagation(); handlePrintClick(product); }} variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:text-violet-400 hover:bg-violet-500/10 transition-all" title="Barkod Yazdır">
                        <BarcodeIcon className="h-4 w-4" />
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-muted transition-all outline-none">
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-48 shadow-xl">
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onQuickSell(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-muted">
                            <ShoppingCart className="h-3.5 w-3.5 text-emerald-500" /> Hızlı Satış
                          </DropdownMenuItem>
                          <DropdownMenuSeparator className="bg-white/5" />
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleEditClick(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-white/5">
                            <Edit className="h-3.5 w-3.5 text-blue-500" /> Düzenle
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handlePrintClick(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-white/5">
                            <BarcodeIcon className="h-3.5 w-3.5 text-violet-500" /> Barkod Yazdır
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer focus:bg-white/5">
                            <ClipboardList className="h-3.5 w-3.5 text-orange-400" /> Hareket Geçmişi
                          </DropdownMenuItem>
                          <DropdownMenuSeparator className="bg-white/5" />
                          <DropdownMenuItem onClick={(e) => { e.stopPropagation(); handleDeleteClick(product); }} className="text-[11px] font-medium p-3 gap-2 cursor-pointer text-rose-500 focus:text-rose-400 focus:bg-rose-400/10">
                            <Trash2 className="h-3.5 w-3.5" /> Sil
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <ProductDetailDrawer
        product={selectedProduct}
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
      />

      <EditProductModal
        product={selectedProduct}
        categories={categories}
        suppliers={suppliers}
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        shop={shop}
      />

      <DeleteOrMergeProductModal
        product={deleteTargetProduct}
        isOpen={!!deleteTargetProduct}
        onClose={() => setDeleteTargetProduct(null)}
        onSuccess={() => {
          if (deleteTargetProduct?.id) {
            setSelectedIds((prev) => prev.filter((id) => id !== deleteTargetProduct.id));
          }
          router.refresh();
        }}
      />

      <BarcodeLabelPrintDialog
        product={printProduct}
        products={printProducts}
        isOpen={isPrintDialogOpen}
        onOpenChange={setIsPrintDialogOpen}
      />
      <ScannerModal open={isScannerModalOpen} onOpenChange={setIsScannerModalOpen} shopIdOrUserId={shop?.id || "global"} />

      {/* Pagination Controls */}
      {
        totalCount > pageSize && (
          <div className="flex items-center justify-between px-8 py-6 border-t border-border/40 bg-muted/5">
            <div className="flex-1 text-[12px] font-medium text-muted-foreground/80">
              Toplam <span className="text-foreground">{totalCount}</span> üründen
              <span className="text-foreground"> {(currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, totalCount)}</span> arası gösteriliyor
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const params = new URLSearchParams(searchParams.toString());
                  params.set("page", (currentPage - 1).toString());
                  router.push(`?${params.toString()}`);
                }}
                disabled={currentPage <= 1}
                className="h-9 px-4 rounded-xl gap-2 text-[12px] font-medium border-border/80 hover:bg-muted"
              >
                <ChevronLeft className="h-4 w-4" />
                Önceki
              </Button>

              <div className="flex items-center gap-1">
                {Array.from({ length: Math.min(5, Math.ceil(totalCount / pageSize)) }, (_, i) => {
                  // Show pages around current page
                  const totalPages = Math.ceil(totalCount / pageSize);
                  let pageNum = currentPage;
                  if (totalPages <= 5) pageNum = i + 1;
                  else {
                    if (currentPage <= 3) pageNum = i + 1;
                    else if (currentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                    else pageNum = currentPage - 2 + i;
                  }

                  return (
                    <Button
                      key={pageNum}
                      variant={currentPage === pageNum ? "default" : "outline"}
                      size="sm"
                      onClick={() => {
                        const params = new URLSearchParams(searchParams.toString());
                        params.set("page", pageNum.toString());
                        router.push(`?${params.toString()}`);
                      }}
                      className={cn(
                        "h-9 w-9 p-0 rounded-xl text-[12px] font-medium transition-all",
                        currentPage === pageNum ? "shadow-md shadow-primary/20" : "border-border/80 hover:bg-muted"
                      )}
                    >
                      {pageNum}
                    </Button>
                  );
                })}
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const params = new URLSearchParams(searchParams.toString());
                  params.set("page", (currentPage + 1).toString());
                  router.push(`?${params.toString()}`);
                }}
                disabled={currentPage >= Math.ceil(totalCount / pageSize)}
                className="h-9 px-4 rounded-xl gap-2 text-[12px] font-medium border-border/80 hover:bg-muted"
              >
                Sonraki
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )
      }
    </div >
  );
}





