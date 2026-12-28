"use client";

import React, { useState, useMemo, useTransition, useEffect, useRef, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import {
    CreditCard,
    Wallet,
    AlertCircle,
    History,
    CalendarClock,
    TrendingDown,
    CheckCircle2,
    Users,
    Phone,
    MessageCircle,
    MoreVertical,
    Search,
    Download,
    SlidersHorizontal,
    ArrowUpRight,
    Loader2,
    RefreshCcw,
    TrendingUp,
    Star,
    Calendar,
    User,
    ChevronDown,
    FileText,
    Receipt,
    LayoutGrid,
    List,
    PlusCircle,
    Pencil,
    Trash2,
    DollarSign,
    RotateCcw,
    Printer,
    ArrowLeftRight,
    Eye,
    Check,
    BarChart3
} from "lucide-react";

import { VeresiyeToolbar } from './veresiye/veresiye-toolbar';
import { VeresiyePaymentSummaryModal, type PaymentSummary } from './veresiye/veresiye-payment-summary-modal';
import { VeresiyePaymentModal } from './veresiye/veresiye-payment-modal';
import { format, startOfMonth, endOfMonth, isWithinInterval } from "date-fns";
import { tr } from "date-fns/locale";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { LayoutCustomizer } from "@/components/common/layout-customizer";
import {
    getDebts,
    getThisMonthCollected,
    getTodayCollected,
    getCustomerStatement,
    getDebtStatsDetails,
    collectGlobalCustomerPayment,
    startTrackingDebt,
    deleteCustomerPayment,
    updateCustomerPayment,
    updateDebt,
    deleteVeresiyeCustomers
} from "@/lib/actions/debt-actions";
import { getAccounts } from "@/lib/actions/finance-actions";
import { getExchangeRates } from "@/lib/actions/currency-actions";
import { getSettings, getShop } from "@/lib/actions/setting-actions";
import { getCustomerById } from "@/lib/actions/customer-actions";
import { VeresiyeStats } from "./veresiye/veresiye-stats";
import { VeresiyeAnalysisSide } from "./veresiye/veresiye-analysis-side";
import { VeresiyeCustomerCard } from "./veresiye/veresiye-customer-card";
import { VeresiyeEmptyState } from "./veresiye/veresiye-empty-state";
import { useQueryClient } from "@tanstack/react-query";

import {
    Card,
    CardContent,
    CardHeader,
    CardTitle
} from "@/components/ui/card";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";

// Combined imports above
import { cn, formatCurrency } from "@/lib/utils";
import { WhatsAppConfirmModal } from "@/components/common/whatsapp-confirm-modal";
import { AddDebtModal } from "./add-debt-modal";
import { AddReturnModal } from "@/components/stock/add-return-modal";
import { DebtReceiptModal } from "./debt-receipt-modal";
import { RefundBalanceModal } from "./veresiye/refund-balance-modal";
import { ReconciliationModal } from "./veresiye/reconciliation-modal";
import { VeresiyeDeleteModal, type VeresiyeDeleteCustomerItem } from "./veresiye/veresiye-delete-modal";
import { WHATSAPP_TEMPLATES, replacePlaceholders, formatWhatsAppLink } from "@/lib/utils/notifications";
import { buildReturnWhatsAppSummaryMessage } from "@/lib/returns/return-whatsapp-message";
import {
    buildDebtStatementEntries,
    getStatementItemTitle,
    buildUnifiedWhatsAppStatement,
    extractCleanPaymentNote,
    getCurrentDebtTotals,
    parseUsdRate,
    RETURNED_STATUSES,
    getCompletedReturns,
    getReturnedDebtAmount,
    getReturnedSaleItemAmount,
    adjustDebtForReturns,
    getPrintableDebts,
} from "@/lib/debt-statement-calculator";
import { calculatePaymentAllocations, PaymentAllocation } from "@/lib/finance/payment-allocator";
import { VERESIYE_LIVE_QUERY_OPTIONS } from "@/lib/finance/veresiye-query-options";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "@/components/ui/dialog";

type Debt = {
    id: string;
    amount: number;
    remainingAmount: number;
    dueDate?: string | null;
    isPaid: boolean;
    notes?: string | null;
    isTracking?: boolean;
    currency?: string;
    createdAt: string;
    customer: { id: string; name: string; phone?: string; photo?: string };
};

interface VeresiyeClientProps {
    debts?: any[];
    thisMonthCollected?: number;
    accounts?: any[];
    rates?: {
        usd: number;
        eur: number;
        ga: number;
        lastUpdate: Date;
    };
    settings?: any[];
    shop?: any;
    shopId?: string | null;
    receiptSettings?: any;
}

const normalizeSearchText = (value: string) =>
    value
        .toLocaleLowerCase("tr-TR")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/ı/g, "i");

const safeExportDate = (value?: string | Date | null) => {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return format(date, "dd.MM.yyyy", { locale: tr });
};

const safeSheetName = (name: string, index: number) => {
    const cleanName = (name || `Musteri ${index + 1}`)
        .replace(/[\\/?*[\]:]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 28);
    return `${index + 1}-${cleanName || "Musteri"}`.slice(0, 31);
};

const csvCell = (value: any) => {
    const text = value === null || value === undefined ? "" : String(value);
    return `"${text.replace(/"/g, '""')}"`;
};

const debtExportTitle = (debt: any) =>
    debt?.sale?.items?.length
        ? debt.sale.items
            .map((item: any) => `${item?.product?.name || item?.productName || "Ürün"} x${item?.quantity || 1}`)
            .join(", ")
        :
        debt?.product?.name ||
        debt?.productName ||
        debt?.itemName ||
        debt?.description ||
        debt?.notes ||
        "Veresiye kaydı";

const paymentExportTitle = (payment: any, customerName?: string | null) =>
    extractCleanPaymentNote(payment, customerName) ||
    payment?.account?.name ||
    "Tahsilat";

const getSafeDebtRemaining = (debt: any) => {
    const amount = Number(debt?.amount);
    const remaining = Number(debt?.remainingAmount);
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    if (!Number.isFinite(remaining)) return 0;
    return Math.min(Math.max(remaining, 0), amount);
};

const filterPaidForOutput = (debts: any[] = [], includePaidItems: boolean) =>
    includePaidItems
        ? debts
        : debts.filter((debt: any) => !debt.isPaid && getSafeDebtRemaining(debt) > 0);

const buildReceiptStatementEntries = (debts: any[] = [], returns: any[] = [], transactions: any[] = []) => [
    ...getPrintableDebts(debts, returns).map((d: any) => ({ ...d, type: "DEBT" })),
    ...(transactions || [])
        .filter((t: any) => t.paymentMethod !== "DEBT" && t.type !== "EXPENSE" && Number(t.amount || 0) > 0)
        .map((t: any) => ({
            ...t,
            type: "PAYMENT",
            originalType: t.type,
            notes: t.description || t.notes || "",
            amount: t.amount,
            remainingAmount: t.amount,
        })),
];

export function VeresiyeClient({
    debts: propsDebts,
    thisMonthCollected: propsThisMonthCollected,
    accounts: propsAccounts,
    rates: propsRates,
    settings: propsSettings,
    shop: propsShop,
    shopId,
    receiptSettings
}: VeresiyeClientProps) {
    // Data Fetching
    const { data: debtsData, isLoading: debtsLoading } = useQuery({
        queryKey: ["debts", shopId],
        queryFn: () => getDebts(),
        ...VERESIYE_LIVE_QUERY_OPTIONS,
    });

    const { data: accountsData, isLoading: accountsLoading } = useQuery({
        queryKey: ["accounts", shopId],
        queryFn: () => getAccounts()
    });

    const { data: ratesData, isLoading: ratesLoading } = useQuery({
        queryKey: ["rates", shopId],
        queryFn: () => getExchangeRates(shopId || null)
    });

    const { data: collectedData, isLoading: collectedLoading } = useQuery({
        queryKey: ["thisMonthCollected", shopId],
        queryFn: () => getThisMonthCollected(),
        ...VERESIYE_LIVE_QUERY_OPTIONS,
    });

    const { data: todayCollectedData } = useQuery({
        queryKey: ["todayCollected", shopId],
        queryFn: () => getTodayCollected(),
        ...VERESIYE_LIVE_QUERY_OPTIONS,
    });

    const { data: settingsData, isLoading: settingsLoading } = useQuery({
        queryKey: ["settings", shopId],
        queryFn: () => getSettings()
    });

    const { data: shopData, isLoading: shopLoading } = useQuery({
        queryKey: ["shop", shopId],
        queryFn: () => getShop()
    });

    const debts = debtsData || propsDebts || [];
    const accounts = accountsData || propsAccounts || [];
    const rates = ratesData || propsRates;
    const thisMonthCollected = collectedData || propsThisMonthCollected || 0;
    const settings = settingsData || propsSettings || [];
    const shop = shopData || propsShop;

    const [searchTerm, setSearchTerm] = useState("");
    const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'overdue' | 'tracking'>('all');
    const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
    const [debtFilter, setDebtFilter] = useState<'all' | 'hasDebt' | 'noDebt'>('all');
    const [isPending, startTransition] = useTransition();
    const router = useRouter();
    const defaultCurrency = settings?.find((s: any) => s.key === "defaultCurrency")?.value || "TRY";
    const rawUsdRate = rates?.usd || (rates as any)?.USD;
    const parsedUsdRate = typeof rawUsdRate === "string" ? parseFloat(rawUsdRate.replace(",", ".")) : Number(rawUsdRate);
    const usdRate = Number.isFinite(parsedUsdRate) && parsedUsdRate > 0 ? parsedUsdRate : 1;

    // Payment States
    const [paymentAmount, setPaymentAmount] = useState("");
    const [paymentNotes, setPaymentNotes] = useState("");
    const [paymentCurrency, setPaymentCurrency] = useState<"TRY" | "USD">("TRY");
    const [ignoreBalance, setIgnoreBalance] = useState(false);
    const [paymentMethod, setPaymentMethod] = useState<"CASH" | "CARD" | "TRANSFER">("CASH");
    const [selectedAccountId, setSelectedAccountId] = useState<string>("");
    const [paymentCustomer, setPaymentCustomer] = useState<any>(null);
    const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
    const [whatsappCustomer, setWhatsappCustomer] = useState<any>(null);
    const [whatsappMessageContent, setWhatsappMessageContent] = useState<string>("");
    const [whatsappStatementData, setWhatsappStatementData] = useState<any>(null);


    // Bulk WhatsApp States
    const [bulkWhatsAppModalOpen, setBulkWhatsAppModalOpen] = useState(false);
    const [bulkCustomersToSend, setBulkCustomersToSend] = useState<any[]>([]);
    const [showMobileAnalysis, setShowMobileAnalysis] = useState(false);
    const [deleteModalCustomers, setDeleteModalCustomers] = useState<VeresiyeDeleteCustomerItem[]>([]);
    const [isDeletingCustomers, setIsDeletingCustomers] = useState(false);

    const filteredAccountsCount = (type: string) => accounts.filter((acc: any) => acc.type === type).length;

    // New History & Portfolio Modals
    const [historyCustomer, setHistoryCustomer] = useState<any>(null);
    const [historySearchTerm, setHistorySearchTerm] = useState("");
    const [historyPage, setHistoryPage] = useState(1);
    const historyItemsPerPage = 5;

    // Debt Edit State
    const [editingDebt, setEditingDebt] = useState<any>(null);
    const [editAmount, setEditAmount] = useState<string>("");

    const [refundCustomer, setRefundCustomer] = useState<any>(null);

    const [receiptCustomer, setReceiptCustomer] = useState<any>(null);
    const [receiptDebts, setReceiptDebts] = useState<any[]>([]);
    const [receiptShowPaid, setReceiptShowPaid] = useState(false);
    const [receiptAutoPDF, setReceiptAutoPDF] = useState(false);

    // Payment Allocation Modal State
    const [allocationModalTx, setAllocationModalTx] = useState<any>(null);
    const [allocations, setAllocations] = useState<PaymentAllocation[]>([]);
    const [reconciliationCustomer, setReconciliationCustomer] = useState<any>(null);
    const [expandedTxId, setExpandedTxId] = useState<string | null>(null);

    const outputPromptResolverRef = useRef<((includePaidItems: boolean) => void) | null>(null);
    const [outputPromptOpen, setOutputPromptOpen] = useState(false);

    const requestIncludePaidItemsInOutput = useCallback(() => {
        return new Promise<boolean>((resolve) => {
            outputPromptResolverRef.current = resolve;
            setOutputPromptOpen(true);
        });
    }, []);

    const resolveOutputPrompt = useCallback((includePaidItems: boolean) => {
        outputPromptResolverRef.current?.(includePaidItems);
        outputPromptResolverRef.current = null;
        setOutputPromptOpen(false);
    }, []);

    // Stats Detail Modal State
    const [statsModalOpen, setStatsModalOpen] = useState(false);
    const [statsModalType, setStatsModalType] = useState<'RECEIVABLE_TRY' | 'RECEIVABLE_USD' | 'GENERAL_TOTAL' | 'OVERDUE' | 'COLLECTED' | null>(null);
    const [statsDates, setStatsDates] = useState<{ start?: string; end?: string }>({});
    const [editNotes, setEditNotes] = useState<string>("");
    const [editDescription, setEditDescription] = useState<string>("");
    const [editCurrency, setEditCurrency] = useState<string>("TRY");
    const [statsSearchQuery, setStatsSearchQuery] = useState("");
    const [statsViewMode, setStatsViewMode] = useState<'list' | 'grid'>('list');
    const [statsCustomerDetail, setStatsCustomerDetail] = useState<any>(null);
    const [statsSortMode, setStatsSortMode] = useState<'amount_desc' | 'amount_asc' | 'date_desc' | 'date_asc'>('amount_desc');
    const [statsPage, setStatsPage] = useState(1);
    const statsPageSize = 12;

    const [portfolioCustomer, setPortfolioCustomer] = useState<any>(null);

    const [bulkReturnModalOpen, setBulkReturnModalOpen] = useState(false);
    const [bulkReturnInitialData, setBulkReturnInitialData] = useState<any>(null);

    const [selectedSaleItemIds, setSelectedSaleItemIds] = useState<string[]>([]);
    const [selectedDebtIds, setSelectedDebtIds] = useState<string[]>([]);

    const [mounted, setMounted] = useState(false);
    useEffect(() => { setMounted(true); }, []);

    const queryClient = useQueryClient();

    const invalidateReceivables = () => {
        queryClient.invalidateQueries({ queryKey: ["debts"] });
        queryClient.invalidateQueries({ queryKey: ["customer-statement"] });
        queryClient.invalidateQueries({ queryKey: ["customer-portfolio"] });
        queryClient.invalidateQueries({ queryKey: ["debt-stats"] });
        queryClient.invalidateQueries({ queryKey: ["accounts"] });
        queryClient.invalidateQueries({ queryKey: ["finance-accounts"] });
        queryClient.invalidateQueries({ queryKey: ["thisMonthCollected"] });
        queryClient.invalidateQueries({ queryKey: ["todayCollected"] });
        queryClient.invalidateQueries({ queryKey: ["dashboard-data"] });
        queryClient.invalidateQueries({ queryKey: ["dashboard-init"] });
    };

    const openInlineReturnModal = (items: any[]) => {
        if (items.length === 0) {
            toast.error("Iade edilecek urun bulunamadi.");
            return;
        }

        setBulkReturnInitialData({
            sourceType: "CUSTOMER",
            sourceId: historyCustomer?.customerId || historyCustomer?.id,
            sourceName: historyCustomer?.name,
            sourcePhone: historyCustomer?.phone || "",
            items: items.map((item) => ({
                ...item,
                processImmediately: item.processImmediately ?? true,
            })),
        });
        setBulkReturnModalOpen(true);
    };

    const handleBulkReturn = () => {
        if (selectedDebtIds.length === 0 && selectedSaleItemIds.length === 0) return;

        const debtSource = statementData?.debts || historyCustomer?.debtItems || [];
        const returnSource = statementData?.activeReturns || [];
        const debtsToProcess = getPrintableDebts(debtSource, returnSource).filter((d: any) => selectedDebtIds.includes(d.id));
        const returnItems: any[] = [];

        // 1. Process selected debts (whole)
        debtsToProcess.forEach((debt: any) => {
            const debtCurrency = debt.currency || "TRY";
            if (debt.sale?.items && debt.sale.items.length > 0) {
                debt.sale.items
                    .filter((si: any) => getReturnedSaleItemAmount(debt, si, returnSource) <= 0)
                    .forEach((si: any) => {
                        // Avoid double counting if specific items are also selected
                        if (!selectedSaleItemIds.includes(si.id)) {
                            returnItems.push({
                                productId: si.productId,
                                name: si.product?.name || si.productName || "Ürün",
                                quantity: si.quantity,
                                maxQuantity: si.quantity,
                                refundAmount: Number(si.unitPrice) * si.quantity,
                                refundCurrency: debtCurrency,
                                unitPrice: Number(si.unitPrice),
                                saleNumber: debt.sale?.saleNumber,
                                soldAt: debt.sale?.createdAt,
                                debtId: debt.id,
                                saleId: debt.saleId,
                                processImmediately: true,
                            });
                        }
                    });
            } else {
                returnItems.push({
                    productId: debt.productId || undefined,
                    name: debt.product?.name || debt.productName || debt.notes || debt.description || "Urun Iadesi",
                    quantity: 1,
                    maxQuantity: 1,
                    refundAmount: getSafeDebtRemaining(debt),
                    refundCurrency: debtCurrency,
                    debtId: debt.id,
                    processImmediately: true,
                });
            }
        });

        // 2. Process specifically selected sale items
        if (selectedSaleItemIds.length > 0) {
            debtSource.forEach((debt: any) => {
                if (debt.sale?.items) {
                    debt.sale.items
                        .filter((si: any) => getReturnedSaleItemAmount(debt, si, returnSource) <= 0)
                        .forEach((si: any) => {
                            if (selectedSaleItemIds.includes(si.id)) {
                                returnItems.push({
                                    productId: si.productId,
                                    name: si.product?.name || si.productName || "Ürün",
                                    quantity: si.quantity,
                                    maxQuantity: si.quantity,
                                    refundAmount: Number(si.unitPrice) * si.quantity,
                                    refundCurrency: debt.currency || "TRY",
                                    unitPrice: Number(si.unitPrice),
                                    saleNumber: debt.sale?.saleNumber,
                                    soldAt: debt.sale?.createdAt,
                                    debtId: debt.id,
                                    saleId: debt.saleId,
                                    processImmediately: true,
                                });
                            }
                        });
                }
            });
        }

        if (returnItems.length === 0) {
            toast.error("İade edilecek ürün bulunamadı.");
            return;
        }

        openInlineReturnModal(returnItems);
    };

    // Queries
    const { data: statementData } = useQuery({
        queryKey: ["customer-statement", historyCustomer?.id || historyCustomer?.customerId],
        queryFn: () => getCustomerStatement(historyCustomer?.id || historyCustomer?.customerId),
        enabled: !!(historyCustomer?.id || historyCustomer?.customerId),
        ...VERESIYE_LIVE_QUERY_OPTIONS,
    });

    const { data: statsModalResults, isLoading: statsIsLoading } = useQuery({
        queryKey: ["debt-stats", statsModalType, statsDates],
        queryFn: () => getDebtStatsDetails({
            type: statsModalType!,
            startDate: statsDates.start ? new Date(statsDates.start) : undefined,
            endDate: statsDates.end ? new Date(statsDates.end) : undefined
        }),
        enabled: !!statsModalType && statsModalOpen,
    });

    const statsModalData = useMemo(() => {
        const rawData = statsModalResults?.success ? statsModalResults.data : [];
        if (!statsSearchQuery) return rawData;

        const lowQuery = normalizeSearchText(statsSearchQuery);
        return rawData.filter((item: any) =>
            normalizeSearchText(item.customer?.name || "").includes(lowQuery) ||
            normalizeSearchText(item.description || item.notes || "").includes(lowQuery)
        );
    }, [statsModalResults, statsSearchQuery]);

    const getStatsDisplayAmount = useCallback((item: any) => {
        if (statsModalType === 'GENERAL_TOTAL') {
            return defaultCurrency === 'USD'
                ? Number(item.totalUSDValue || 0)
                : Number(item.totalTRYValue || 0);
        }
        return item.remainingAmount !== undefined ? getSafeDebtRemaining(item) : Number(item.amount || 0);
    }, [defaultCurrency, statsModalType]);

    const statsDisplayData = useMemo(() => {
        if (statsModalType !== 'RECEIVABLE_TRY' && statsModalType !== 'RECEIVABLE_USD' && statsModalType !== 'GENERAL_TOTAL') {
            return [...statsModalData].sort((a: any, b: any) => {
                const amountA = getStatsDisplayAmount(a);
                const amountB = getStatsDisplayAmount(b);
                const dateA = new Date(a.createdAt).getTime() || 0;
                const dateB = new Date(b.createdAt).getTime() || 0;
                if (statsSortMode === 'amount_asc') return amountA - amountB;
                if (statsSortMode === 'date_asc') return dateA - dateB;
                if (statsSortMode === 'date_desc') return dateB - dateA;
                return amountB - amountA;
            });
        }

        const grouped = new Map<string, any>();
        statsModalData.forEach((item: any) => {
            const customer = item.customer || {};
            const key = customer.id || item.customerId || customer.phone || customer.name || item.id;
            const amount = getSafeDebtRemaining(item);
            const isUSD = item.currency === 'USD';
            const amountTRY = isUSD ? 0 : amount;
            const amountUSD = isUSD ? amount : 0;
            const existing = grouped.get(key);

            if (existing) {
                existing.remainingAmount += amount;
                existing.amount += Number(item.amount || 0);
                existing.totalTRY += amountTRY;
                existing.totalUSD += amountUSD;
                existing.totalTRYValue += amountTRY + (amountUSD * usdRate);
                existing.totalUSDValue += amountUSD + (amountTRY / usdRate);
                existing.itemCount += 1;
                existing.items.push(item);
                if (new Date(item.createdAt).getTime() > new Date(existing.createdAt).getTime()) {
                    existing.createdAt = item.createdAt;
                }
            } else {
                grouped.set(key, {
                    ...item,
                    id: key,
                    customer,
                    currency: statsModalType === 'RECEIVABLE_USD' ? "USD" : "TRY",
                    amount: Number(item.amount || 0),
                    remainingAmount: amount,
                    totalTRY: amountTRY,
                    totalUSD: amountUSD,
                    totalTRYValue: amountTRY + (amountUSD * usdRate),
                    totalUSDValue: amountUSD + (amountTRY / usdRate),
                    itemCount: 1,
                    items: [item],
                    description: statsModalType === 'RECEIVABLE_USD'
                        ? "Müşteri toplam USD borcu"
                        : statsModalType === 'GENERAL_TOTAL'
                            ? "Müşteri toplam portföy borcu"
                            : "Müşteri toplam TL borcu",
                });
            }
        });

        return Array.from(grouped.values())
            .sort((a: any, b: any) => {
                const amountA = getStatsDisplayAmount(a);
                const amountB = getStatsDisplayAmount(b);
                const dateA = new Date(a.createdAt).getTime() || 0;
                const dateB = new Date(b.createdAt).getTime() || 0;
                if (statsSortMode === 'amount_asc') return amountA - amountB;
                if (statsSortMode === 'date_asc') return dateA - dateB;
                if (statsSortMode === 'date_desc') return dateB - dateA;
                return amountB - amountA;
            });
    }, [getStatsDisplayAmount, statsModalData, statsModalType, statsSortMode, usdRate]);

    const statsTotalPages = Math.max(1, Math.ceil(statsDisplayData.length / statsPageSize));
    const statsPagedData = useMemo(() => {
        const safePage = Math.min(Math.max(statsPage, 1), statsTotalPages);
        const start = (safePage - 1) * statsPageSize;
        return statsDisplayData.slice(start, start + statsPageSize);
    }, [statsDisplayData, statsPage, statsTotalPages]);

    useEffect(() => {
        setStatsPage(1);
    }, [statsDates, statsModalType, statsSearchQuery, statsSortMode]);

    const { data: portfolioData } = useQuery({
        queryKey: ["customer-portfolio", portfolioCustomer?.id || portfolioCustomer?.customerId],
        queryFn: () => getCustomerById(portfolioCustomer?.id || portfolioCustomer?.customerId),
        enabled: !!(portfolioCustomer?.id || portfolioCustomer?.customerId),
    });

    // Tracking Modal State
    const [trackingDebt, setTrackingDebt] = useState<Debt | null>(null);
    const [trackingDate, setTrackingDate] = useState("");

    const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
    const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

    React.useEffect(() => {
        const savedViewMode = localStorage.getItem('veresiye_viewMode');
        if (savedViewMode === 'grid' || savedViewMode === 'list') {
            setViewMode(savedViewMode as 'list' | 'grid');
        }
        // Restore last-used currency preference
        const savedCurrency = localStorage.getItem('preferred_currency');
        if (savedCurrency === 'USD' || savedCurrency === 'TRY') {
            setPaymentCurrency(savedCurrency);
        }
    }, []);

    const handleViewModeChange = (mode: 'list' | 'grid') => {
        setViewMode(mode);
        localStorage.setItem('veresiye_viewMode', mode);
    };

    // Transaction Edit State
    const [editingTransaction, setEditingTransaction] = useState<any>(null);
    const [editTxAmount, setEditTxAmount] = useState<string>("");
    const [editTxNotes, setEditTxNotes] = useState<string>("");

    const handleDeleteTransaction = async (txId: string) => {
        if (!confirm("Tahsilatı geri almak istiyor musunuz? Bu işlem kasanızdan tutarı düşecek ve borcu geri yükleyecektir.")) return;

        startTransition(async () => {
            const res = await deleteCustomerPayment(txId, rates?.usd || 1);
            if (res.success && res.before && res.after) {
                const diffTRY = res.after.totalRemainingTRY - res.before.totalRemainingTRY;
                const diffUSD = res.after.totalRemainingUSD - res.before.totalRemainingUSD;

                let impactMsg = "Tahsilat geri alındı.";
                if (diffTRY > 0) impactMsg += ` Borç: +₺${diffTRY.toLocaleString('tr-TR')}`;
                if (diffUSD > 0) impactMsg += ` Borç: +$${diffUSD.toLocaleString('tr-TR')}`;

                toast.success(impactMsg);

                // Update active historyCustomer state if open
                if (historyCustomer && res.after) {
                    const afterData = res.after;
                    setHistoryCustomer((prev: any) => ({
                        ...prev,
                        totalRemainingTRY: afterData.totalRemainingTRY,
                        totalRemainingUSD: afterData.totalRemainingUSD,
                        balance: afterData.balance,
                        balanceUsd: afterData.balanceUsd,
                    }));
                }

                invalidateReceivables();
                await queryClient.refetchQueries({ queryKey: ["customer-statement"] });
                await queryClient.refetchQueries({ queryKey: ["debts"] });
                await queryClient.refetchQueries({ queryKey: ["dashboard-receivables"] });
                router.refresh();
            } else {
                toast.error(res.error || "İşlem geri alınamadı.");
            }
        });
    };

    const handleUpdateTransaction = async () => {
        if (!editingTransaction || !editTxAmount) return;

        startTransition(async () => {
            const res = await updateCustomerPayment(
                editingTransaction.id,
                Number(editTxAmount),
                editTxNotes,
                rates?.usd || 1
            );
            if (res.success && res.after) {
                toast.success(`Tahsilat güncellendi. Yeni Borç: ₺${res.after.totalRemainingTRY.toLocaleString('tr-TR')}${res.after.totalRemainingUSD > 0 ? ` + $${res.after.totalRemainingUSD.toLocaleString('tr-TR')}` : ""}`);
                setEditingTransaction(null);
                invalidateReceivables();
                router.refresh();
            } else {
                toast.error(res.error || "Güncelleme yapılamadı.");
            }
        });
    };

    const [paymentSummary, setPaymentSummary] = useState<PaymentSummary | null>(null);

    const [statementModalOpen, setStatementModalOpen] = useState(false);

    const hasActiveReturn = (debtId?: string, saleId?: string, productId?: string) => {
        const activeReturns = statementData?.activeReturns || [];
        return activeReturns.some((returnTicket: any) =>
            ["PENDING", "APPROVED", "SENT_TO_SUPPLIER"].includes(returnTicket.returnStatus) &&
            (!debtId || returnTicket.debtId === debtId) &&
            (!saleId || returnTicket.saleId === saleId) &&
            (!productId || returnTicket.productId === productId)
        );
    };

    const [needsRefresh, setNeedsRefresh] = useState(false);

    useEffect(() => {
        if (needsRefresh && !paymentSummary && !whatsappModalOpen && !receiptCustomer && !paymentCustomer) {
            router.refresh();
            setNeedsRefresh(false);
        }
    }, [needsRefresh, paymentSummary, whatsappModalOpen, receiptCustomer, paymentCustomer, router]);

    // Layout visibility checks
    const isAnalysisHidden = settings?.find((s: any) => s.key === "layout_hidden_veresiye_analysis")?.value === "true";

    // --- Data Aggregation & Calculations ---

    // --- Data Aggregation & Calculations ---
    const now = useMemo(() => new Date(), []);

    const handleFilterChange = (status: 'all' | 'pending' | 'overdue' | 'tracking') => {
        startTransition(() => {
            setFilterStatus(status);
        });
    };

    // 1. Group by Customer and Calculate Totals
    const aggregatedData = useMemo(() => {
        const groups: Record<string, {
            customerId: string;
            name: string;
            phone?: string | null;
            balance: number;
            balanceUsd: number;
            lastActivity: Date;
            totalRemainingTRY: number;
            totalRemainingUSD: number;
            debtCount: number;
            activeDebtCount: number;
            debtItems: any[];
        }> = {};

        debts.forEach((debt: any) => {
            const customerId = debt.customer.id;
            if (!groups[customerId]) {
                groups[customerId] = {
                    customerId,
                    name: debt.customer.name,
                    phone: debt.customer.phone,
                    balance: Number(debt.customer.balance || 0),
                    balanceUsd: Number(debt.customer.balanceUsd || 0),
                    lastActivity: new Date(debt.createdAt),
                    totalRemainingTRY: 0,
                    totalRemainingUSD: 0,
                    debtCount: 0,
                    activeDebtCount: 0,
                    debtItems: []
                };
            }

            const remainingAmount = getSafeDebtRemaining(debt);
            if (!debt.isPaid && remainingAmount > 0.01) {
                const amount = remainingAmount;
                if (debt.currency === 'USD') groups[customerId].totalRemainingUSD += amount;
                else groups[customerId].totalRemainingTRY += amount;
                groups[customerId].activeDebtCount++;
            }

            groups[customerId].debtCount++;
            groups[customerId].debtItems.push(debt);
            if (new Date(debt.createdAt) > groups[customerId].lastActivity) {
                groups[customerId].lastActivity = new Date(debt.createdAt);
            }
        });

        Object.values(groups).forEach((g) => {
            g.totalRemainingTRY = Math.round(g.totalRemainingTRY * 100) / 100;
            g.totalRemainingUSD = Math.round(g.totalRemainingUSD * 100) / 100;
        });

        let filtered = Object.values(groups);

        // Arama Filtresi
        if (searchTerm) {
            const lowSearch = normalizeSearchText(searchTerm);
            filtered = filtered.filter(item =>
                normalizeSearchText(item.name).includes(lowSearch) ||
                (item.phone && normalizeSearchText(item.phone).includes(lowSearch))
            );
        }

        // Durum Filtresi (Borç Durumu)
        if (debtFilter === 'hasDebt') {
            filtered = filtered.filter(item => item.totalRemainingTRY > 0 || item.totalRemainingUSD > 0);
        } else if (debtFilter === 'noDebt') {
            filtered = filtered.filter(item => item.totalRemainingTRY <= 0 && item.totalRemainingUSD <= 0);
        }

        // Kategori Filtresi
        if (filterStatus === 'overdue') {
            filtered = filtered.filter(item =>
                item.debtItems.some((d: any) => d.dueDate && new Date(d.dueDate) < now)
            );
        } else if (filterStatus === 'tracking') {
            filtered = filtered.filter(item =>
                item.debtItems.some((d: any) => d.isTracking)
            );
        }

        // Sıralama
        return filtered.sort((a, b) => {
            if (sortOrder === 'newest') return b.lastActivity.getTime() - a.lastActivity.getTime();
            return a.lastActivity.getTime() - b.lastActivity.getTime();
        });
    }, [debts, searchTerm, filterStatus, debtFilter, sortOrder, now]);

    const totalReceivableTRY = useMemo(() =>
        debts.filter((d: any) => !d.isPaid && (!d.currency || d.currency === 'TRY')).reduce((sum: number, d: any) => sum + getSafeDebtRemaining(d), 0),
        [debts]);

    const totalReceivableUSD = useMemo(() =>
        debts.filter((d: any) => !d.isPaid && d.currency === 'USD').reduce((sum: number, d: any) => sum + getSafeDebtRemaining(d), 0),
        [debts]);

    const totalOverdue = useMemo(() =>
        debts.filter((d: any) => !d.isPaid && d.dueDate && new Date(d.dueDate) < now)
            .reduce((sum: number, d: any) => sum + getSafeDebtRemaining(d), 0),
        [debts, now]);

    const activeDebtorCount = new Set(debts.filter((d: any) => !d.isPaid && getSafeDebtRemaining(d) > 0).map((d: any) => d.customer.id)).size;

    const statsData = [
        {
            type: 'RECEIVABLE_TRY' as const,
            title: "TL ALACAKLAR",
            value: !mounted ? "--" : `₺${totalReceivableTRY.toLocaleString('tr-TR')}`,
            subValue: !mounted ? "--" : (defaultCurrency === 'USD'
                ? `$${(totalReceivableTRY / usdRate).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : `${activeDebtorCount} Aktif Müşteri`),
            icon: CreditCard,
            color: "text-emerald-500",
            bg: "bg-emerald-500/10"
        },
        {
            type: 'RECEIVABLE_USD' as const,
            title: "DOLAR ALACAKLAR",
            value: !mounted ? "--" : `$${totalReceivableUSD.toLocaleString('tr-TR')}`,
            subValue: !mounted ? "--" : (defaultCurrency === 'TRY'
                ? `₺${Math.round(totalReceivableUSD * usdRate).toLocaleString('tr-TR')}`
                : `${activeDebtorCount} Aktif Müşteri`),
            icon: Wallet,
            color: "text-blue-500",
            bg: "bg-blue-500/10"
        },
        {
            type: 'GENERAL_TOTAL' as const,
            title: defaultCurrency === 'USD' ? "TOPLAM PORTFÖY (USD)" : "TOPLAM PORTFÖY (TL)",
            value: !mounted ? "--" : (defaultCurrency === 'USD'
                ? `$${(totalReceivableUSD + (totalReceivableTRY / usdRate)).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : `₺${Math.round(totalReceivableTRY + (totalReceivableUSD * usdRate)).toLocaleString('tr-TR')}`),
            subValue: "BİRLEŞİK TOPLAM",
            icon: TrendingUp,
            color: "text-amber-500",
            bg: "bg-amber-500/10"
        },
        {
            type: 'COLLECTED' as const,
            title: "Tahsilat Performansı",
            value: !mounted ? "--" : `₺${thisMonthCollected.toLocaleString('tr-TR')}`,
            subValue: !mounted ? "--" : (
                <div className="flex items-center gap-2">
                    <span className="opacity-60 text-[9px]">BU AY</span>
                    <div className="w-1 h-1 rounded-full bg-border" />
                    <span className="text-emerald-500 font-black">BUGÜN: ₺{(todayCollectedData || 0).toLocaleString('tr-TR')}</span>
                </div>
            ),
            icon: CheckCircle2,
            color: "text-indigo-500",
            bg: "bg-indigo-500/10"
        }
    ];

    // 3. Aging Analysis (0-30, 31-60, 60+ Days)

    // 3. Aging Analysis (0-30, 31-60, 60+ Days)
    const aging = useMemo(() => {
        let g1 = 0, g2 = 0, g3 = 0;
        debts.filter((d: any) => !d.isPaid).forEach((d: any) => {
            const days = (now.getTime() - new Date(d.createdAt).getTime()) / (1000 * 60 * 60 * 24);
            let amt = getSafeDebtRemaining(d);

            // Normalize to default currency for calculations
            if (defaultCurrency === 'TRY' && d.currency === 'USD') {
                amt = amt * usdRate;
            } else if (defaultCurrency === 'USD' && (!d.currency || d.currency === 'TRY')) {
                amt = amt / usdRate;
            }

            if (days <= 30) g1 += amt;
            else if (days <= 60) g2 += amt;
            else g3 += amt;
        });
        const total = g1 + g2 + g3 || 1;
        return {
            '0-30': { amount: g1, percentage: (g1 / total) * 100 },
            '31-60': { amount: g2, percentage: (g2 / total) * 100 },
            '60+': { amount: g3, percentage: (g3 / total) * 100 },
        };
    }, [debts, now, defaultCurrency, usdRate]);

    const historyTotals = useMemo(() => {
        if (!historyCustomer) return { try: 0, usd: 0 };
        const custId = historyCustomer.customerId || historyCustomer.id;

        // Get all debts for this customer from the main debts array
        const rawCustomerDebts = debts.filter((d: any) => d.customer?.id === custId);

        // Use activeReturns from statementData to adjust debts for returns
        const returns = statementData?.activeReturns || [];

        // Process through getPrintableDebts and filter out the ones that became fully paid/returned
        const printableDebts = getPrintableDebts(rawCustomerDebts, returns).filter((d: any) => !d.isPaid);

        let tryDebt = 0;
        let usdDebt = 0;
        printableDebts.forEach((d: any) => {
            const remaining = getSafeDebtRemaining(d);
            if (d.currency === 'USD') usdDebt += remaining;
            else tryDebt += remaining;
        });
        return {
            try: Math.round(tryDebt * 100) / 100,
            usd: Math.round(usdDebt * 100) / 100,
        };
    }, [debts, historyCustomer, statementData]);

    const selectedTotals = useMemo(() => {
        if (!historyCustomer) return { try: 0, usd: 0, count: 0, hasSelection: false };
        const hasSelection = selectedDebtIds.length > 0 || selectedSaleItemIds.length > 0;
        if (!hasSelection) {
            return { try: 0, usd: 0, count: 0, hasSelection: false };
        }

        const candidateDebts = [
            ...(statementData?.debts || []),
            ...((historyCustomer as any)?.debtItems || [])
        ];
        const debtMap = new Map<string, any>();
        candidateDebts.forEach((d: any) => {
            if (d?.id && !debtMap.has(d.id)) {
                debtMap.set(d.id, d);
            }
        });

        let sumTRY = 0;
        let sumUSD = 0;
        let count = 0;

        debtMap.forEach((d: any) => {
            if (selectedDebtIds.includes(d.id)) {
                count++;
                const remaining = getSafeDebtRemaining(d);
                if (d.currency === 'USD') sumUSD += remaining;
                else sumTRY += remaining;
            } else if (d.sale?.items) {
                d.sale.items.forEach((si: any) => {
                    if (selectedSaleItemIds.includes(si.id)) {
                        count++;
                        const itemTotal = Number(si.unitPrice || 0) * Number(si.quantity || 1);
                        if (d.currency === 'USD') sumUSD += itemTotal;
                        else sumTRY += itemTotal;
                    }
                });
            }
        });

        return {
            try: sumTRY,
            usd: sumUSD,
            count,
            hasSelection: true,
        };
    }, [historyCustomer, statementData, selectedDebtIds, selectedSaleItemIds]);

    // --- Actions ---
    const handleCurrencySwitch = (newCurrency: "TRY" | "USD") => {
        if (paymentCurrency === newCurrency) return;
        setIgnoreBalance(false);

        const usdRate = rates?.usd || 1;
        const currentAmount = Number(paymentAmount) || 0;

        let converted = 0;
        if (newCurrency === "USD" && paymentCurrency === "TRY") {
            converted = currentAmount / usdRate;
        } else if (newCurrency === "TRY" && paymentCurrency === "USD") {
            converted = currentAmount * usdRate;
        }

        setPaymentCurrency(newCurrency);
        localStorage.setItem('preferred_currency', newCurrency);
        if (converted > 0) {
            setPaymentAmount(String(parseFloat(converted.toFixed(2))));
        } else {
            setPaymentAmount("");
        }
    };

    const openCustomerStatement = async (item: any) => {
        setHistoryCustomer(item);
        setHistoryPage(1);
        setHistorySearchTerm("");
        setSelectedDebtIds([]);
        setSelectedSaleItemIds([]);
    };

    const handleCollectPayment = async () => {
        if (!paymentCustomer || !paymentAmount) return;
        const amount = parseFloat(paymentAmount);
        if (isNaN(amount) || amount <= 0) {
            toast.error("Lütfen geçerli bir tutar giriniz.");
            return;
        }

        startTransition(async () => {
            // Use our new global action
            const { collectGlobalCustomerPayment } = await import("@/lib/actions/debt-actions");
            const res = await collectGlobalCustomerPayment({
                customerId: paymentCustomer.customerId || paymentCustomer.id,
                paymentAmount: amount,
                paymentCurrency,
                paymentMethod,
                accountId: selectedAccountId || undefined,
                usdRate: rates?.usd || 1,
                notes: paymentNotes,
                debtIds: selectedDebtIds,
                ignoreExcess: ignoreBalance
            });

            if (res.success && res.before && res.after) {
                toast.success("Ödeme başarıyla tahsil edildi.");
                invalidateReceivables();
                setNeedsRefresh(true);

                // Trigger whatsapp receipt if customer has phone
                if (paymentCustomer.phone) {
                    const { before, after, paidAmount, currency } = res;
                    const isUSD = currency === "USD";
                    const symbol = isUSD ? "$" : "₺";

                    let msg = `*${paymentCustomer.name} - Tahsilat Makbuzu*\n\n`;
                    msg += `✅ *Ödeme Alındı:* ${symbol}${paidAmount.toLocaleString('tr-TR')}\n`;
                    msg += `📅 *Tarih:* ${format(new Date(), "dd.MM.yyyy HH:mm")}\n\n`;

                    msg += `*📊 Borç Durum Özeti:*\n`;
                    msg += `--------------------\n`;

                    const effectiveUsdRate = parseUsdRate(rates);
                    const beforeTotal = before.totalRemainingTRY + (before.totalRemainingUSD * effectiveUsdRate);
                    const afterTotal = after.totalRemainingTRY + (after.totalRemainingUSD * effectiveUsdRate);

                    if (before.totalRemainingTRY > 0 || after.totalRemainingTRY > 0) {
                        msg += `*Türk Lirası (₺):*\n`;
                        msg += `• Önceki Bakiye: ₺${before.totalRemainingTRY.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`;
                        msg += `• Ödenen Tutarı: ${!isUSD ? '₺' + paidAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}\n`;
                        msg += `• Kalan Bakiye: ₺${after.totalRemainingTRY.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n\n`;
                    }

                    if (before.totalRemainingUSD > 0 || after.totalRemainingUSD > 0) {
                        msg += `*Amerikan Doları ($):*\n`;
                        msg += `• Önceki Bakiye: $${before.totalRemainingUSD.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`;
                        msg += `• Ödenen Tutarı: ${isUSD ? '$' + paidAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}\n`;
                        msg += `• Kalan Bakiye: $${after.totalRemainingUSD.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n\n`;
                    }

                    if (after.balance > 0 || after.balanceUsd > 0) {
                        msg += `*🎁 Emanet Bakiye:*\n`;
                        if (after.balance > 0) msg += `• TL Emanet: ₺${after.balance.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`;
                        if (after.balanceUsd > 0) msg += `• USD Emanet: $${after.balanceUsd.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`;
                        msg += `\n`;
                    }

                    msg += `--------------------\n`;
                    if (after.totalRemainingTRY <= 0.01 && after.totalRemainingUSD <= 0.01) {
                        msg += `✅ *Borcunuz tamamen kapanmıştır.* Teşekkür ederiz.\n`;
                    } else {
                        msg += `*GÜNCEL TOPLAM:* ₺${afterTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`;
                    }

                    msg += `\n_Hayırlı işler dileriz._`;

                    setWhatsappMessageContent(msg);
                    setWhatsappModalOpen(true);
                }

                // Prepare and show summary modal
                const itemsNames = selectedDebtIds.length > 0
                    ? paymentCustomer?.debtItems.filter((d: any) => selectedDebtIds.includes(d.id)).map((d: any) => d.notes || "İsimsiz Borç")
                    : ["Genel Tahsilat"];

                setPaymentSummary({
                    customerId: paymentCustomer.customerId || paymentCustomer.id,
                    customerName: paymentCustomer.name,
                    items: itemsNames,
                    paidAmount: amount,
                    currency: paymentCurrency,
                    previousTRY: res.before.totalRemainingTRY,
                    previousUSD: res.before.totalRemainingUSD,
                    remainingTRY: res.after.totalRemainingTRY,
                    remainingUSD: res.after.totalRemainingUSD
                });

                setPaymentCustomer(null);
                setPaymentAmount("");
                setPaymentNotes("");
                setPaymentMethod("CASH");
                setSelectedAccountId("");
                setSelectedDebtIds([]); // Reset selection after payment
            } else {
                toast.error(res.error || "Tahsilat sırasında bir hata oluştu.");
            }
        });
    };

    const handleDeleteDebt = async (debtId: string) => {
        if (!confirm("Bu borç kaydını kalıcı olarak silmek istediğinize emin misiniz?")) return;

        startTransition(async () => {
            const { deleteDebt } = await import("@/lib/actions/debt-actions");
            const res = await deleteDebt(debtId);
            if (res.success && res.before && res.after) {
                const diffTRY = res.before.totalRemainingTRY - res.after.totalRemainingTRY;
                const diffUSD = res.before.totalRemainingUSD - res.after.totalRemainingUSD;

                let impactMsg = "Borç silindi.";
                if (diffTRY > 0) impactMsg += ` ₺${diffTRY.toLocaleString('tr-TR')} düşüldü.`;
                if (diffUSD > 0) impactMsg += ` $${diffUSD.toLocaleString('tr-TR')} düşüldü.`;

                toast.success(impactMsg);
                invalidateReceivables();
                if (historyCustomer) {
                    setHistoryCustomer({
                        ...historyCustomer,
                        debtItems: historyCustomer.debtItems.filter((d: any) => d.id !== debtId),
                        debtCount: historyCustomer.debtCount - 1
                    });
                }
                router.refresh();
            } else {
                toast.error(res.error || "Borç silinirken bir hata oluştu.");
            }
        });
    };

    const submitDebtUpdate = async () => {
        if (!editingDebt || !editAmount) return;
        startTransition(async () => {
            const { updateDebt } = await import("@/lib/actions/debt-actions");
            const res = await updateDebt({
                id: editingDebt.id,
                amount: parseFloat(editAmount),
                currency: editCurrency,
                notes: editNotes,
                description: editDescription
            });
            if (res.success) {
                toast.success("Borç kaydı güncellendi.");
                invalidateReceivables();
                setEditingDebt(null);
                router.refresh();
            } else {
                toast.error(res.error || "Borç güncellenemedi.");
            }
        });
    };

    const handleFetchPortfolio = async (customerId: string) => {
        // Query automaticly fetches when portfolioCustomer is set
    };

    const handleStartTracking = async () => {
        if (!trackingDebt || !trackingDate) return;

        startTransition(async () => {
            const res = await startTrackingDebt(trackingDebt.id, new Date(trackingDate));
            if (res.success) {
                toast.success("Takip başarıyla başlatıldı.");
                invalidateReceivables();
                setTrackingDebt(null);
                setTrackingDate("");
            } else {
                toast.error(res.error || "Takip başlatılırken hata oluştu.");
            }
        });
    };

    const handleWhatsAppMessage = async (customer: any) => {
        setWhatsappCustomer(customer);
        const toastId = toast.loading("Bilgiler hazırlanıyor...");

        try {
            const res = await getCustomerStatement(customer.customerId || customer.id);

            if (!res.success) {
                toast.error("Hata: " + res.error, { id: toastId });
                return;
            }

            const statementData = {
                customerName: customer.name,
                debts: getPrintableDebts(res.debts || [], res.activeReturns || []),
                transactions: (res.transactions || []).filter((t: any) => t.paymentMethod !== "DEBT" && t.type !== "EXPENSE"),
                usdRate,
                defaultCurrency,
                balanceTRY: Number(customer.balance || 0),
                balanceUSD: Number(customer.balanceUsd || 0),
                shopName: shop?.name || "Başar Teknik"
            };
            const message = buildUnifiedWhatsAppStatement({
                ...statementData,
                includePaid: false,
                includePayments: true
            });

            setWhatsappStatementData(statementData);
            setWhatsappMessageContent(message);
            setWhatsappModalOpen(true);
            toast.dismiss(toastId);
        } catch (error) {
            console.error(error);
            toast.error("Bağlantı hatası oluştu.", { id: toastId });
        }
    };

    const handleReturnWhatsAppMessage = (tickets: any[] = []) => {
        const customerTicket = tickets.find((ticket) => ticket.customer?.phone);
        if (!customerTicket) return;

        const customerTickets = tickets.filter((ticket) => ticket.customer?.id === customerTicket.customer?.id || ticket.customer?.phone === customerTicket.customer?.phone);
        const messageTickets = customerTickets.map((ticket) => ({
            customerName: ticket.customer?.name,
            ticketNumber: ticket.ticketNumber,
            productName: ticket.product?.name || ticket.productName,
            quantity: ticket.quantity,
            refundAmount: ticket.refundAmount,
            refundCurrency: ticket.refundCurrency,
            returnReason: ticket.returnReason,
        }));

        setWhatsappCustomer({
            id: customerTicket.customer?.id || customerTicket.customerId,
            name: customerTicket.customer?.name,
            phone: customerTicket.customer?.phone,
        });
        setWhatsappMessageContent(buildReturnWhatsAppSummaryMessage(messageTickets));
        setWhatsappModalOpen(true);
    };

    const handleBulkWhatsAppReminders = () => {
        if (selectedCustomerIds.length === 0) {
            toast.error("Lütfen en az bir müşteri seçin.");
            return;
        }

        const customersToSend = aggregatedData.filter(c => selectedCustomerIds.includes(c.customerId) && c.phone);

        if (customersToSend.length === 0) {
            toast.error("Seçilen müşterilerin telefon numarası bulunamadı.");
            return;
        }

        setBulkCustomersToSend(customersToSend);
        setBulkWhatsAppModalOpen(true);
    };

    const handleConfirmBulkWhatsApp = async () => {
        setBulkWhatsAppModalOpen(false);
        const toastId = toast.loading(`${bulkCustomersToSend.length} müşteri için detaylı borç ekstresi hazırlanıyor...`);

        try {
            for (const customer of bulkCustomersToSend) {
                const res = await getCustomerStatement(customer.customerId || customer.id);
                if (!res.success) continue;

                const message = buildUnifiedWhatsAppStatement({
                    customerName: customer.name,
                    debts: getPrintableDebts(res.debts || [], res.activeReturns || []),
                    transactions: (res.transactions || []).filter((t: any) => t.paymentMethod !== "DEBT" && t.type !== "EXPENSE"),
                    usdRate,
                    defaultCurrency,
                    balanceTRY: Number(customer.balance || 0),
                    balanceUSD: Number(customer.balanceUsd || 0),
                    includePaid: false,
                    includePayments: true,
                    shopName: shop?.name || "Başar Teknik"
                });

                const url = formatWhatsAppLink(customer.phone ?? "", message);
                window.open(url, '_blank');

                // Delay between tabs to prevent browser popup block
                await new Promise(resolve => setTimeout(resolve, 600));
            }
            toast.success("Tüm mesaj pencereleri açıldı.", { id: toastId });
            setSelectedCustomerIds([]);
        } catch (error) {
            console.error(error);
            toast.error("Bir hata oluştu.", { id: toastId });
        }
    };

    const getExportCustomers = () => {
        const selectedIds = new Set(selectedCustomerIds);
        const customers = selectedIds.size > 0
            ? aggregatedData.filter((item) => selectedIds.has(item.customerId))
            : aggregatedData;

        return customers.sort((a, b) => a.name.localeCompare(b.name, "tr"));
    };

    const buildCustomerExportSections = async (includePaidItems: boolean) => {
        const customers = getExportCustomers();

        if (customers.length === 0) {
            toast.error("Dışarı aktarılacak müşteri bulunamadı.");
            return [];
        }

        const toastId = toast.loading("Veresiye çıktısı hazırlanıyor...");

        try {
            const sections = await Promise.all(customers.map(async (customer) => {
                const statement = await getCustomerStatement(customer.customerId);
                const statementDebts = statement.success ? (statement.debts || []) : [];
                const statementPayments = statement.success ? (statement.transactions || []) : [];
                const statementReturns = statement.success ? (statement.activeReturns || []) : [];
                const debtsForExport = filterPaidForOutput(
                    getPrintableDebts(statementDebts.length > 0 ? statementDebts : customer.debtItems, statementReturns),
                    includePaidItems
                );

                return {
                    customer,
                    debts: debtsForExport,
                    payments: statementPayments,
                    returns: statementReturns,
                };
            }));

            toast.success("Çıktı hazırlandı.", { id: toastId });
            return sections;
        } catch (error) {
            console.error(error);
            toast.error("Çıktı hazırlanırken hata oluştu.", { id: toastId });
            return [];
        }
    };

    const exportRowsForCustomer = (section: any) => {
        const { customer, debts, payments } = section;
        const { try: outputTotalTRY, usd: outputTotalUSD } = getCurrentDebtTotals(debts || []);
        const validPayments = (payments || []).filter(
            (p: any) => p.paymentMethod !== 'DEBT' && p.type !== 'EXPENSE' && Number(p.amount || 0) > 0
        );
        const statementRows = buildDebtStatementEntries([
            ...(debts || []).map((d: any) => ({ ...d, type: 'DEBT' })),
            ...validPayments.map((p: any) => ({
                ...p,
                type: 'PAYMENT',
                originalType: p.type,
                notes: p.description || p.notes || '',
                amount: p.amount,
                currency: p.currency || 'TRY',
            })),
        ], parseUsdRate(rates));
        const rows: any[][] = [
            ["Müşteri", customer.name],
            ["Telefon", customer.phone || "-"],
            ["Kalan Borç (TL)", outputTotalTRY],
            ["Kalan Borç (USD)", outputTotalUSD],
            ["Kayıt Sayısı", debts.length],
            [],
            ["ALINAN ÜRÜNLER / BORÇLAR"],
            ["Tarih", "Ürün / İşlem", "İşlem Tutarı", "Kalan Tutar", "Para Birimi", "Durum", "Vade"],
        ];

        if (debts.length === 0) {
            rows.push(["-", "Borç kaydı yok", 0, 0, "-", "-", "-"]);
        } else {
            debts.forEach((debt: any) => {
                rows.push([
                    safeExportDate(debt.createdAt),
                    debtExportTitle(debt),
                    Number(debt.amount || 0),
                    getSafeDebtRemaining(debt),
                    debt.currency || "TRY",
                    debt.isPaid ? "Ödendi" : "Açık",
                    safeExportDate(debt.dueDate),
                ]);
            });
        }

        rows.push([]);
        rows.push(["ÖDEMELER"]);
        rows.push(["Tarih", "Açıklama", "Tutar", "Para Birimi", "Ödeme Yöntemi"]);

        if (validPayments.length === 0) {
            rows.push(["-", "Ödeme kaydı yok", 0, "-", "-"]);
        } else {
            validPayments.forEach((payment: any) => {
                rows.push([
                    safeExportDate(payment.createdAt || payment.date),
                    paymentExportTitle(payment, customer?.name),
                    Number(payment.amount || 0),
                    payment.currency || "TRY",
                    payment.paymentMethod || payment.type || "-",
                ]);
            });
        }

        rows.push([]);
        rows.push(["KRONOLOJIK EKSTRE"]);
        rows.push(["Tarih", "Tip", "Islem", "Tutar", "Para Birimi", "USD Karsiligi", "TL'ye Uygulanan", "USD'ye Uygulanan", "Kalan TL", "Kalan USD"]);

        if (statementRows.length === 0) {
            rows.push(["-", "Kayit yok", "-", 0, "-", 0, 0, 0, 0, 0]);
        } else {
            statementRows.forEach((entry: any) => {
                const item = entry.item;
                rows.push([
                    safeExportDate(item.createdAt),
                    entry.type === 'PAYMENT' ? "TAHSILAT" : "BORC",
                    getStatementItemTitle(item, customer?.name),
                    Number(entry.amount || 0),
                    entry.currency || "TRY",
                    entry.type === 'PAYMENT' && entry.currency === 'TRY' ? entry.amountUSD : "",
                    entry.appliedTRY,
                    entry.appliedUSD,
                    entry.runningTRY,
                    entry.runningUSD,
                ]);
            });
        }

        return rows;
    };

    const exportToExcel = async () => {
        const includePaidItems = await requestIncludePaidItemsInOutput();
        const sections = await buildCustomerExportSections(includePaidItems);
        if (sections.length === 0) return;

        const XLSX = await import("xlsx");
        const wb = XLSX.utils.book_new();
        const currentUsdRate = parseUsdRate(rates);

        // 1. Müşteri İcmal Listesi (Summary Sheet)
        const summaryHeaders = [
            "Müşteri Adı",
            "Telefon",
            "Kalan Borç (TL)",
            "Kalan Borç (USD)",
            "Emanet / Bakiye (TL)",
            "Emanet / Bakiye (USD)",
            "Toplam Eşdeğer (TL)",
            "Açık Borç Adedi",
            "Risk Durumu",
        ];

        let totalRemainingTRY = 0;
        let totalRemainingUSD = 0;
        let totalBalanceTRY = 0;
        let totalBalanceUSD = 0;
        let totalEquivalentTRY = 0;
        let totalOpenDebtsCount = 0;

        const summaryRows: any[][] = [summaryHeaders];

        sections.forEach(({ customer, debts }) => {
            const totals = getCurrentDebtTotals(debts || []);
            const remTRY = totals.try;
            const remUSD = totals.usd;
            const balTRY = customer.balance || 0;
            const balUSD = customer.balanceUsd || 0;
            const eqTRY = remTRY + (remUSD * currentUsdRate);
            const openDebts = (debts || []).filter((d: any) => !d.isPaid && getSafeDebtRemaining(d) > 0.01).length;

            totalRemainingTRY += remTRY;
            totalRemainingUSD += remUSD;
            totalBalanceTRY += balTRY;
            totalBalanceUSD += balUSD;
            totalEquivalentTRY += eqTRY;
            totalOpenDebtsCount += openDebts;

            const isOverdue = (debts || []).some((d: any) => !d.isPaid && d.dueDate && new Date(d.dueDate) < new Date());
            const hasRisk = (debts || []).some((d: any) => d.isTracking);

            let status = "Güncel";
            if (isOverdue) status = "Vadesi Geçmiş";
            else if (hasRisk) status = "Riskli";
            else if (remTRY <= 0 && remUSD <= 0) status = "Borcu Yok";

            summaryRows.push([
                customer.name,
                customer.phone || "-",
                Number(remTRY.toFixed(2)),
                Number(remUSD.toFixed(2)),
                Number(balTRY.toFixed(2)),
                Number(balUSD.toFixed(2)),
                Number(eqTRY.toFixed(2)),
                openDebts,
                status,
            ]);
        });

        // Add Grand Total Row
        summaryRows.push([]);
        summaryRows.push([
            "GENEL TOPLAM",
            `${sections.length} Müşteri`,
            Number(totalRemainingTRY.toFixed(2)),
            Number(totalRemainingUSD.toFixed(2)),
            Number(totalBalanceTRY.toFixed(2)),
            Number(totalBalanceUSD.toFixed(2)),
            Number(totalEquivalentTRY.toFixed(2)),
            totalOpenDebtsCount,
            "-",
        ]);

        const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
        wsSummary["!cols"] = [
            { wch: 26 },
            { wch: 16 },
            { wch: 16 },
            { wch: 16 },
            { wch: 18 },
            { wch: 18 },
            { wch: 20 },
            { wch: 15 },
            { wch: 16 },
        ];
        XLSX.utils.book_append_sheet(wb, wsSummary, "Musteri_Icmal_Listesi");

        // 2. Detaylı Hareketler (Detailed Debts & Payments Sheet)
        const detailHeaders = [
            "Müşteri Adı",
            "Telefon",
            "Tarih",
            "İşlem Türü",
            "Açıklama / Ürün",
            "Tutar",
            "Para Birimi",
            "Kalan Borç",
            "Durum",
            "Vade Tarihi",
        ];

        const detailRows: any[][] = [detailHeaders];

        sections.forEach(({ customer, debts, payments }) => {
            (debts || []).forEach((debt: any) => {
                detailRows.push([
                    customer.name,
                    customer.phone || "-",
                    safeExportDate(debt.createdAt),
                    "BORÇ",
                    debtExportTitle(debt),
                    Number(Number(debt.amount || 0).toFixed(2)),
                    debt.currency || "TRY",
                    Number(getSafeDebtRemaining(debt).toFixed(2)),
                    debt.isPaid ? "Ödendi" : "Açık",
                    safeExportDate(debt.dueDate),
                ]);
            });

            (payments || [])
                .filter((payment: any) => payment.paymentMethod !== 'DEBT' && payment.type !== 'EXPENSE' && Number(payment.amount || 0) > 0)
                .forEach((payment: any) => {
                    detailRows.push([
                        customer.name,
                        customer.phone || "-",
                        safeExportDate(payment.createdAt || payment.date),
                        "TAHSİLAT",
                        paymentExportTitle(payment, customer?.name),
                        Number(Number(payment.amount || 0).toFixed(2)),
                        payment.currency || "TRY",
                        0,
                        "Tahsil Edildi",
                        "-",
                    ]);
                });
        });

        const wsDetail = XLSX.utils.aoa_to_sheet(detailRows);
        wsDetail["!cols"] = [
            { wch: 24 },
            { wch: 15 },
            { wch: 14 },
            { wch: 12 },
            { wch: 38 },
            { wch: 14 },
            { wch: 12 },
            { wch: 14 },
            { wch: 14 },
            { wch: 14 },
        ];
        XLSX.utils.book_append_sheet(wb, wsDetail, "Detayli_Hareketler");

        const suffix = selectedCustomerIds.length > 0 ? "Secili_Musteriler" : "Tum_Musteriler";
        XLSX.writeFile(wb, `Veresiye_${suffix}.xlsx`);
    };

    const exportToCsv = async () => {
        const includePaidItems = await requestIncludePaidItemsInOutput();
        const sections = await buildCustomerExportSections(includePaidItems);
        if (sections.length === 0) return;

        const rows = sections.flatMap((section, index) => [
            [`SAYFA ${index + 1}: ${section.customer.name}`],
            ...exportRowsForCustomer(section),
            [],
            ["--- SAYFA SONU ---"],
            [],
        ]);

        const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\n")}`;
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const suffix = selectedCustomerIds.length > 0 ? "Secili_Musteriler" : "Tum_Musteriler";

        link.href = url;
        link.setAttribute("download", `Veresiye_${suffix}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    if (debtsLoading || accountsLoading || ratesLoading || collectedLoading || settingsLoading || shopLoading) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
                <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
                <p className="text-muted-foreground animate-pulse text-xs font-black uppercase tracking-widest">Veriler Yükleniyor...</p>
            </div>
        );
    }

    return (
        <div className="animate-in fade-in duration-700 space-y-4 sm:space-y-6">
            <PageHeader
                title="Veresiye Terminali"
                description="Dükkan alacak takibi, geciken ödemeler ve finansal risk analizi merkezi."
                icon={CreditCard}
                iconColor="text-indigo-500"
                iconBgColor="bg-indigo-500/10"
                badge={
                    <div className="flex items-center gap-2">
                        <Badge className="bg-indigo-500/10 text-indigo-400 border-none px-3 py-1 text-[9px] uppercase font-bold tracking-widest">FİNANSAL DENETİM</Badge>
                    </div>
                }
                actions={
                    <div className="flex items-center gap-2 sm:gap-2.5 flex-nowrap shrink-0">
                        {selectedCustomerIds.length > 0 && (
                            <>
                                <Button
                                    onClick={handleBulkWhatsAppReminders}
                                    className="h-9 shrink-0 px-3.5 sm:px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 shadow-sm gap-1.5 text-xs font-bold uppercase tracking-wider text-white transition-all animate-in zoom-in-95 whitespace-nowrap select-none active:scale-95"
                                >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                    <span>{selectedCustomerIds.length} Kişiye Hatırlat</span>
                                </Button>
                                <Button
                                    type="button"
                                    variant="destructive"
                                    onClick={() => {
                                        const selected = aggregatedData.filter((c) => selectedCustomerIds.includes(c.customerId));
                                        if (selected.length === 0) return;
                                        setDeleteModalCustomers(selected);
                                    }}
                                    className="h-9 shrink-0 px-3.5 sm:px-4 rounded-xl shadow-sm gap-1.5 text-xs font-bold uppercase tracking-wider transition-all animate-in zoom-in-95 whitespace-nowrap select-none active:scale-95"
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Seçilenleri Sil ({selectedCustomerIds.length})</span>
                                </Button>
                            </>
                        )}
                        <div className="shrink-0">
                            <AddDebtModal rates={rates}>
                                <Button className="h-9 px-3.5 sm:px-4 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs sm:text-sm gap-2 shadow-sm border-none transition-all active:scale-95 whitespace-nowrap select-none">
                                    <PlusCircle className="w-4 h-4 text-white shrink-0" />
                                    <span>Yeni Borç Ekle</span>
                                </Button>
                            </AddDebtModal>
                        </div>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="outline"
                                    className="h-9 shrink-0 px-3.5 rounded-xl bg-card/80 hover:bg-card border border-border/70 hover:border-border text-foreground shadow-2xs gap-2 text-xs font-bold transition-all active:scale-95 whitespace-nowrap select-none"
                                >
                                    <Download className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                    <span>Dışa Aktar</span>
                                    <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0 opacity-70" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52 rounded-xl shadow-xl border-border bg-card/95 backdrop-blur-md p-1.5 z-50">
                                <DropdownMenuItem
                                    onClick={exportToExcel}
                                    className="flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg cursor-pointer hover:bg-muted focus:bg-muted transition-colors text-foreground select-none"
                                >
                                    <Download className="w-4 h-4 text-emerald-500" />
                                    <span>Excel Olarak İndir (.xlsx)</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    onClick={exportToCsv}
                                    className="flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg cursor-pointer hover:bg-muted focus:bg-muted transition-colors text-foreground select-none"
                                >
                                    <FileText className="w-4 h-4 text-indigo-400" />
                                    <span>CSV Olarak İndir (.csv)</span>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                }
            />

            <LayoutCustomizer sectionKey="veresiye_stats" settings={settings} onUpdate={() => router.refresh()}>
                <VeresiyeStats
                    statsData={statsData}
                    onStatClick={(type) => {
                        setStatsModalType(type as any);
                        setStatsModalOpen(true);
                    }}
                />
            </LayoutCustomizer>

            {/* --- Main Section --- */}
            <div className={cn("grid grid-cols-1 gap-4 lg:gap-5", isAnalysisHidden ? "lg:grid-cols-1" : "lg:grid-cols-12")}>

                {/* Left Sidebar: Aging Analysis & Insights */}
                <div className={cn("lg:col-span-3", !showMobileAnalysis && "hidden lg:block")}>
                    <LayoutCustomizer sectionKey="veresiye_analysis" settings={settings} onUpdate={() => router.refresh()}>
                        <VeresiyeAnalysisSide aging={aging} defaultCurrency={defaultCurrency} />
                    </LayoutCustomizer>
                </div>

                {/* Right: Premium Customer Table */}
                <LayoutCustomizer sectionKey="veresiye_table" settings={settings} onUpdate={() => router.refresh()} className={cn(isAnalysisHidden ? "lg:col-span-12" : "lg:col-span-9")}>
                    <div className="space-y-3">
                        {/* Mobile toggle for Risk & Aging Analysis */}
                        <div className="flex lg:hidden justify-between items-center">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setShowMobileAnalysis((prev) => !prev)}
                                className="w-full h-9 rounded-xl bg-card border-border/80 text-xs font-bold gap-2 text-muted-foreground hover:text-foreground"
                            >
                                <BarChart3 className="w-4 h-4 text-indigo-500" />
                                <span>{showMobileAnalysis ? "Risk & Yaşlandırma Analizini Gizle" : "Risk & Yaşlandırma Analizini Göster"}</span>
                                <ChevronDown className={cn("w-4 h-4 transition-transform", showMobileAnalysis && "rotate-180")} />
                            </Button>
                        </div>

                        <VeresiyeToolbar
                            searchTerm={searchTerm}
                            onSearchChange={setSearchTerm}
                            debtFilter={debtFilter}
                            onDebtFilterChange={(val: any) => setDebtFilter(val)}
                            sortOrder={sortOrder}
                            onSortOrderChange={(val: any) => setSortOrder(val)}
                            filterStatus={filterStatus}
                            onFilterStatusChange={handleFilterChange}
                            viewMode={viewMode}
                            onViewModeChange={handleViewModeChange}
                        />

                        <Card className="bg-card/70 backdrop-blur-xl rounded-2xl shadow-2xs overflow-hidden border border-border/50 relative z-10 min-h-[300px]">
                            <div className={cn("transition-all duration-300 flex flex-col h-full", isPending ? "opacity-30 blur-md grayscale pointer-events-none scale-[0.99]" : "opacity-100 blur-0 grayscale-0 scale-100")}>
                                {aggregatedData.length > 0 && !isPending && (
                                    <div className={cn(
                                        "transition-all duration-300",
                                        viewMode === 'grid'
                                            ? "grid grid-cols-1 lg:grid-cols-2 gap-2.5 sm:gap-3 p-3 sm:p-4"
                                            : "flex flex-col p-1 sm:p-1.5 space-y-1.5"
                                    )}>
                                        <AnimatePresence mode="popLayout">
                                            {aggregatedData.map((item, idx) => (
                                                <VeresiyeCustomerCard
                                                    key={item.customerId}
                                                    item={item}
                                                    idx={idx}
                                                    viewMode={viewMode}
                                                    usdRate={usdRate}
                                                    rates={rates}
                                                    defaultCurrency={defaultCurrency}
                                                    isSelected={selectedCustomerIds.includes(item.customerId)}
                                                    onDelete={(customerItem) => {
                                                        setDeleteModalCustomers([customerItem]);
                                                    }}
                                                    onSelect={(id) => {
                                                        setSelectedCustomerIds(prev =>
                                                            prev.includes(id)
                                                                ? prev.filter(x => x !== id)
                                                                : [...prev, id]
                                                        );
                                                    }}
                                                    onWhatsApp={handleWhatsAppMessage}
                                                    onReceipt={async (item) => {
                                                        const includePaidItems = await requestIncludePaidItemsInOutput();
                                                        const toastId = toast.loading("Hesap dökümü hazırlanıyor...");
                                                        try {
                                                            const res = await getCustomerStatement(item.customerId);
                                                            if (res.success) {
                                                                const combined = buildReceiptStatementEntries(
                                                                    res.debts || [],
                                                                    res.activeReturns || [],
                                                                    res.transactions || []
                                                                );
                                                                setReceiptCustomer(item);
                                                                setReceiptDebts(combined);
                                                                setReceiptShowPaid(includePaidItems);
                                                                toast.success("Hesap dökümü yüklendi.", { id: toastId });
                                                            } else {
                                                                toast.error("Hata: " + res.error, { id: toastId });
                                                            }
                                                        } catch (err) {
                                                            toast.error("Bağlantı hatası.", { id: toastId });
                                                        }
                                                    }}
                                                    onDetail={openCustomerStatement}
                                                    onRefund={setRefundCustomer}
                                                    onPayment={(item) => {
                                                        setPaymentCustomer(item);
                                                        setPaymentCurrency("TRY");
                                                        setPaymentAmount((item.totalRemainingTRY + (item.totalRemainingUSD * (rates?.usd || 1))).toFixed(2));
                                                    }}
                                                />
                                            ))}
                                        </AnimatePresence>
                                    </div>
                                )}

                                {aggregatedData.length === 0 && !isPending && <VeresiyeEmptyState />}

                            </div>

                            {/* Bottom Decoration */}
                            <div className="absolute bottom-0 left-0 w-full h-1.5 bg-gradient-to-r from-transparent via-indigo-500/20 to-transparent" />
                        </Card>
                    </div>
                </LayoutCustomizer>
            </div>

            <AlertDialog
                open={outputPromptOpen}
                onOpenChange={(open) => {
                    if (!open && outputPromptResolverRef.current) {
                        resolveOutputPrompt(false);
                    }
                }}
            >
                <AlertDialogContent className="max-w-[420px] rounded-3xl bg-card border-border/60">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-base font-black tracking-tight">Ödenen ürünler görünsün mü?</AlertDialogTitle>
                        <AlertDialogDescription className="text-xs leading-relaxed">
                            Çıktıda ödemesi alınmış ürünleri göstermek için Evet, sadece açık kalan ürünleri listelemek için Hayır seçin.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2 sm:gap-2">
                        <AlertDialogCancel
                            onClick={() => resolveOutputPrompt(false)}
                            className="rounded-xl font-black uppercase tracking-widest text-[10px]"
                        >
                            Hayır
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => resolveOutputPrompt(true)}
                            className="rounded-xl font-black uppercase tracking-widest text-[10px] bg-indigo-600 hover:bg-indigo-700 text-white"
                        >
                            Evet
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* --- Payment Dialogs --- */}
            <VeresiyePaymentModal
                paymentCustomer={paymentCustomer}
                onClose={() => setPaymentCustomer(null)}
                paymentAmount={paymentAmount}
                onAmountChange={setPaymentAmount}
                paymentCurrency={paymentCurrency}
                onCurrencyChange={(curr) => handleCurrencySwitch(curr as "TRY" | "USD")}
                paymentMethod={paymentMethod}
                onMethodChange={(method) => {
                    setPaymentMethod(method);
                    const fa = accounts.filter((acc: any) =>
                        method === "CASH" ? acc.type === "CASH" :
                            method === "CARD" ? (acc.type === "POS" || acc.type === "BANK") :
                                (acc.type === "BANK")
                    );
                    if (fa.length > 0) setSelectedAccountId(fa[0].id);
                    else setSelectedAccountId("");
                }}
                paymentNotes={paymentNotes}
                onNotesChange={setPaymentNotes}
                selectedAccountId={selectedAccountId}
                onAccountChange={setSelectedAccountId}
                accounts={accounts}
                isPending={isPending}
                onConfirm={handleCollectPayment}
                rates={rates}
                ignoreBalance={ignoreBalance}
                setIgnoreBalance={setIgnoreBalance}
            />

            <AlertDialog open={!!historyCustomer} onOpenChange={(o) => { if (!o) { setHistoryCustomer(null); setSelectedDebtIds([]); setExpandedTxId(null); } }}>
                <AlertDialogContent
                    className="max-w-[800px] h-[85vh] bg-card rounded-2xl sm:rounded-3xl p-0 overflow-hidden flex flex-col shadow-2xl border border-border/50"
                >
                    <div className="p-3.5 sm:p-4 bg-muted/30 dark:bg-muted/10 border-b border-border/50 flex items-center justify-between gap-3 shrink-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-sm shrink-0">
                                <Users className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-bold text-foreground uppercase tracking-tight truncate">{historyCustomer?.name}</h3>
                                <div className="flex items-center gap-2">
                                    <p className="text-[10px] text-muted-foreground font-semibold">{historyCustomer?.phone || "Telefon Yok"}</p>
                                    {(Number(historyCustomer?.balance) > 0 || Number(historyCustomer?.balanceUsd) > 0) && (
                                        <span className="text-[10px] font-black text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full uppercase tracking-widest">
                                            Emanet: {defaultCurrency === "USD"
                                                ? `$${(Number(historyCustomer?.balanceUsd || 0) + (Number(historyCustomer?.balance || 0) / (rates?.usd || 1))).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                : `₺${Math.round(Number(historyCustomer?.balance || 0) + (Number(historyCustomer?.balanceUsd || 0) * (rates?.usd || 1))).toLocaleString('tr-TR')}`
                                            }
                                        </span>
                                    )}
                                </div>
                            </div>
                            <div className="mx-4 flex-1 max-w-xs relative group hidden sm:block">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground group-focus-within:text-indigo-500 transition-colors" />
                                <Input
                                    value={historySearchTerm}
                                    onChange={(e) => setHistorySearchTerm(e.target.value)}
                                    placeholder="İşlem veya ürün ara..."
                                    className="pl-9 h-9 bg-muted/20 border-border/50 rounded-xl text-[11px] focus:bg-background transition-all"
                                />
                            </div>
                        </div>
                        {/* Icon-only action buttons with tooltips */}
                        <div className="flex items-center gap-1.5 shrink-0">
                            {(() => {
                                const selectedCount = selectedDebtIds.length + selectedSaleItemIds.length;
                                const isSelectedMode = selectedCount > 0;

                                return (
                                    <>
                                        {/* Yeni Borç Ekle */}
                                        {historyCustomer && (
                                            <AddDebtModal rates={rates as any} initialData={{ name: historyCustomer.name, phone: historyCustomer.phone || "" }}>
                                                <button
                                                    title="Yeni Alacak Ekle"
                                                    className="group relative flex items-center justify-center w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 hover:bg-indigo-500 hover:text-white border border-indigo-500/10 transition-all"
                                                >
                                                    <PlusCircle className="w-4 h-4" />
                                                    <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">Yeni Alacak Ekle</span>
                                                </button>
                                            </AddDebtModal>
                                        )}
                                        {/* Excel */}
                                        <button
                                            title={isSelectedMode ? `Seçili ${selectedCount} Kalemi Excel Olarak İndir` : "Ekstre (Excel)"}
                                            onClick={async () => {
                                                if (!statementData) { toast.error("Veriler yükleniyor, lütfen bekleyin..."); return; }
                                                const includePaidItems = isSelectedMode ? true : await requestIncludePaidItemsInOutput();
                                                const allPrintable = getPrintableDebts(statementData.debts || [], statementData.activeReturns || []);
                                                const targetPrintable = isSelectedMode
                                                    ? allPrintable.filter((d: any) => selectedDebtIds.includes(d.id) || d.sale?.items?.some((si: any) => selectedSaleItemIds.includes(si.id)))
                                                    : allPrintable;
                                                const printableDebts = filterPaidForOutput(targetPrintable, includePaidItems);
                                                const data = [
                                                    ...printableDebts.map((d: any) => {
                                                        const date = new Date(d.createdAt);
                                                        const dateStr = !isNaN(date.getTime()) ? format(date, "dd.MM.yyyy") : "-";
                                                        return { Tarih: dateStr, İşlem: d.notes || "Borç", Tip: "BORÇ", Tutar: d.amount, ParaBirim: d.currency, Durum: d.isPaid ? "Ödendi" : "Açık" };
                                                    }),
                                                    ...(isSelectedMode ? [] : (statementData.transactions || []).map((t: any) => {
                                                        const date = new Date(t.createdAt);
                                                        const dateStr = !isNaN(date.getTime()) ? format(date, "dd.MM.yyyy") : "-";
                                                        return { Tarih: dateStr, İşlem: t.description || "Tahsilat", Tip: "TAHSİLAT", Tutar: t.amount, ParaBirim: t.currency || "TRY", Durum: "-" };
                                                    }))
                                                ].sort((a, b) => {
                                                    if (a.Tarih === "-" || b.Tarih === "-") return 0;
                                                    return b.Tarih.localeCompare(a.Tarih);
                                                });
                                                const statementExcelRows = buildDebtStatementEntries([
                                                    ...printableDebts.map((d: any) => ({ ...d, type: 'DEBT' })),
                                                    ...(isSelectedMode ? [] : (statementData.transactions || [])
                                                        .filter((t: any) => t.paymentMethod !== 'DEBT' && t.type !== 'EXPENSE' && Number(t.amount || 0) > 0)
                                                        .map((t: any) => ({
                                                            ...t,
                                                            type: 'PAYMENT',
                                                            originalType: t.type,
                                                            notes: t.description || t.notes || '',
                                                            amount: t.amount,
                                                            currency: t.currency || "TRY",
                                                        }))),
                                                ], parseUsdRate(rates)).map((entry: any) => ({
                                                    Tarih: safeExportDate(entry.item.createdAt),
                                                    Tip: entry.type === 'PAYMENT' ? "TAHSILAT" : "BORC",
                                                    Islem: getStatementItemTitle(entry.item, historyCustomer?.name),
                                                    Tutar: entry.amount,
                                                    ParaBirim: entry.currency,
                                                    "USD Karsiligi": entry.type === 'PAYMENT' && entry.currency === 'TRY' ? entry.amountUSD : "",
                                                    "TL'ye Uygulanan": entry.appliedTRY,
                                                    "USD'ye Uygulanan": entry.appliedUSD,
                                                    "Kalan TL": entry.runningTRY,
                                                    "Kalan USD": entry.runningUSD,
                                                }));
                                                const XLSX = await import("xlsx");
                                                const ws = XLSX.utils.json_to_sheet(statementExcelRows);
                                                const wb = XLSX.utils.book_new();
                                                XLSX.utils.book_append_sheet(wb, ws, "Ekstre");
                                                XLSX.writeFile(wb, `${historyCustomer?.name}_${isSelectedMode ? "Secili_" : ""}Ekstre.xlsx`);
                                            }}
                                            className="group relative flex items-center justify-center w-9 h-9 rounded-xl bg-muted/60 text-foreground hover:bg-muted border border-border/50 transition-all"
                                        >
                                            <Download className="w-4 h-4" />
                                            {selectedCount > 0 && (
                                                <span className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-black flex items-center justify-center shadow-md border border-background animate-in zoom-in pointer-events-none">
                                                    {selectedCount}
                                                </span>
                                            )}
                                            <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">
                                                {isSelectedMode ? `Seçili Excel (${selectedCount})` : "Ekstre (Excel)"}
                                            </span>
                                        </button>
                                        {/* WhatsApp */}
                                        <button
                                            title={isSelectedMode ? `Seçili ${selectedCount} Kalemi WhatsApp ile Gönder` : "WhatsApp Ekstre"}
                                            onClick={async () => {
                                                if (!statementData) { toast.error("Veriler yükleniyor, lütfen bekleyin..."); return; }
                                                const targetDebts = isSelectedMode
                                                    ? (statementData.debts || []).filter((d: any) => selectedDebtIds.includes(d.id) || d.sale?.items?.some((si: any) => selectedSaleItemIds.includes(si.id)))
                                                    : (statementData.debts || []);

                                                const stmt = {
                                                    customerName: historyCustomer?.name || "Müşteri",
                                                    debts: getPrintableDebts(targetDebts, statementData.activeReturns || []),
                                                    transactions: isSelectedMode
                                                        ? []
                                                        : (statementData.transactions || []).filter((t: any) => t.paymentMethod !== "DEBT" && t.type !== "EXPENSE"),
                                                    usdRate,
                                                    defaultCurrency,
                                                    balanceTRY: isSelectedMode ? 0 : Number(historyCustomer?.balance || 0),
                                                    balanceUSD: isSelectedMode ? 0 : Number(historyCustomer?.balanceUsd || 0),
                                                    shopName: shop?.name || "Başar Teknik"
                                                };
                                                const message = buildUnifiedWhatsAppStatement({
                                                    ...stmt,
                                                    includePaid: false,
                                                    includePayments: !isSelectedMode
                                                });
                                                setWhatsappStatementData(stmt);
                                                setWhatsappMessageContent(message);
                                                setWhatsappCustomer(historyCustomer);
                                                setWhatsappModalOpen(true);
                                            }}
                                            className="group relative flex items-center justify-center w-9 h-9 rounded-xl bg-[#25D366]/10 text-[#25D366] hover:bg-[#25D366] hover:text-white border border-[#25D366]/20 transition-all"
                                        >
                                            <MessageCircle className="w-4 h-4" />
                                            {selectedCount > 0 && (
                                                <span className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-black flex items-center justify-center shadow-md border border-background animate-in zoom-in pointer-events-none">
                                                    {selectedCount}
                                                </span>
                                            )}
                                            <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">
                                                {isSelectedMode ? `Seçili WhatsApp (${selectedCount})` : "WhatsApp Ekstre"}
                                            </span>
                                        </button>
                                        {/* PDF */}
                                        <button
                                            title={isSelectedMode ? `Seçili ${selectedCount} Kalem için PDF Ekstre` : "PDF Ekstre"}
                                            onClick={async () => {
                                                if (!statementData) { toast.error("Veriler yükleniyor..."); return; }
                                                const includePaidItems = isSelectedMode ? true : await requestIncludePaidItemsInOutput();
                                                const rawDebtsForOutput = isSelectedMode
                                                    ? (statementData.debts || []).filter((d: any) => selectedDebtIds.includes(d.id) || d.sale?.items?.some((si: any) => selectedSaleItemIds.includes(si.id)))
                                                    : (statementData.debts || []);
                                                const combined = buildReceiptStatementEntries(
                                                    rawDebtsForOutput,
                                                    statementData.activeReturns || [],
                                                    isSelectedMode ? [] : (statementData.transactions || [])
                                                );
                                                setReceiptCustomer({ id: historyCustomer.customerId || historyCustomer.id, customerId: historyCustomer.customerId || historyCustomer.id, name: historyCustomer.name, phone: historyCustomer.phone });
                                                setReceiptDebts(combined);
                                                setReceiptShowPaid(includePaidItems);
                                                setReceiptAutoPDF(false);
                                            }}
                                            className="group relative flex items-center justify-center w-9 h-9 rounded-xl bg-rose-500/10 text-rose-600 hover:bg-rose-500 hover:text-white border border-rose-500/10 transition-all"
                                        >
                                            <FileText className="w-4 h-4" />
                                            {selectedCount > 0 && (
                                                <span className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-black flex items-center justify-center shadow-md border border-background animate-in zoom-in pointer-events-none">
                                                    {selectedCount}
                                                </span>
                                            )}
                                            <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">
                                                {isSelectedMode ? `Seçili PDF (${selectedCount})` : "PDF Ekstre"}
                                            </span>
                                        </button>
                                        {/* Mutabakat Ekle */}
                                        <button
                                            title="Mutabakat Ekle"
                                            onClick={() => setReconciliationCustomer(historyCustomer)}
                                            className="group relative flex items-center justify-center w-9 h-9 rounded-xl bg-orange-500/10 text-orange-600 hover:bg-orange-500 hover:text-white border border-orange-500/10 transition-all"
                                        >
                                            <CheckCircle2 className="w-4 h-4" />
                                            <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">Mutabakat Ekle</span>
                                        </button>
                                        {/* Fiş Yazdır */}
                                        <button
                                            title={isSelectedMode ? `Seçili ${selectedCount} Kalem için Fiş Yazdır` : "Fiş Yazdır"}
                                            onClick={async () => {
                                                if (!statementData) { toast.error("Veriler yükleniyor..."); return; }
                                                const includePaidItems = isSelectedMode ? true : await requestIncludePaidItemsInOutput();
                                                const rawDebtsForOutput = isSelectedMode
                                                    ? (statementData.debts || []).filter((d: any) => selectedDebtIds.includes(d.id) || d.sale?.items?.some((si: any) => selectedSaleItemIds.includes(si.id)))
                                                    : (statementData.debts || []);
                                                const combined = buildReceiptStatementEntries(
                                                    rawDebtsForOutput,
                                                    statementData.activeReturns || [],
                                                    isSelectedMode ? [] : (statementData.transactions || [])
                                                );
                                                setReceiptCustomer({ id: historyCustomer.customerId || historyCustomer.id, customerId: historyCustomer.customerId || historyCustomer.id, name: historyCustomer.name, phone: historyCustomer.phone });
                                                setReceiptDebts(combined);
                                                setReceiptShowPaid(includePaidItems);
                                                setReceiptAutoPDF(false);
                                            }}
                                            className="group relative flex items-center justify-center w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 hover:bg-indigo-500 hover:text-white border border-indigo-500/10 transition-all"
                                        >
                                            <Printer className="w-4 h-4" />
                                            {selectedCount > 0 && (
                                                <span className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-black flex items-center justify-center shadow-md border border-background animate-in zoom-in pointer-events-none">
                                                    {selectedCount}
                                                </span>
                                            )}
                                            <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">
                                                {isSelectedMode ? `Seçili Fiş (${selectedCount})` : "Fiş Yazdır"}
                                            </span>
                                        </button>
                                    </>
                                );
                            })()}
                            {/* Tümünü Seç */}
                            <button
                                title="Tümünü Seç"
                                onClick={() => {
                                    const selectableDebts = getPrintableDebts(statementData?.debts || [], statementData?.activeReturns || []).filter((d: any) => !d.isPaid);
                                    const allSelectableIds = selectableDebts.map((d: any) => d.id);
                                    const allItemIds: string[] = [];
                                    selectableDebts.forEach((d: any) => {
                                        if (d.sale?.items) {
                                            d.sale.items
                                                .filter((si: any) => getReturnedSaleItemAmount(d, si, statementData?.activeReturns || []) <= 0)
                                                .forEach((si: any) => allItemIds.push(si.id));
                                        }
                                    });

                                    if (selectedDebtIds.length === allSelectableIds.length && selectedSaleItemIds.length === allItemIds.length) {
                                        setSelectedDebtIds([]);
                                        setSelectedSaleItemIds([]);
                                    } else {
                                        setSelectedDebtIds(allSelectableIds);
                                        setSelectedSaleItemIds(allItemIds);
                                    }
                                }}
                                className={cn(
                                    "group relative flex items-center justify-center w-9 h-9 rounded-xl transition-all border",
                                    selectedDebtIds.length > 0 && selectedDebtIds.length === (getPrintableDebts(statementData?.debts || [], statementData?.activeReturns || []).filter((d: any) => !d.isPaid).length || 0)
                                        ? "bg-indigo-500 text-white border-indigo-500 shadow-lg shadow-indigo-500/20"
                                        : "bg-muted/60 text-foreground hover:bg-muted border-border/50"
                                )}
                            >
                                <CheckCircle2 className="w-4 h-4" />
                                <span className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-popover border border-border px-2 py-1 text-[10px] font-bold text-popover-foreground shadow-md opacity-0 group-hover:opacity-100 transition-opacity z-50">Tümünü Seç</span>
                            </button>
                            {/* Kapat */}
                            <button
                                title="Kapat"
                                onClick={() => { setHistoryCustomer(null); setSelectedDebtIds([]); setSelectedSaleItemIds([]); setExpandedTxId(null); }}
                                className="flex items-center justify-center w-9 h-9 rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground border border-border/50 transition-all ml-1"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                            </button>
                        </div>
                    </div>
                    <div className="px-6 md:px-8 py-4 overflow-y-auto flex-1 space-y-2 scrollbar-hide">
                        {(() => {
                            const debtsToDisplay = statementData?.debts || (historyCustomer as any)?.debtItems || [];
                            let items = [
                                ...debtsToDisplay.map((d: any) => ({ ...d, listType: 'DEBT' })),
                                ...((statementData?.transactions || []) as any[]).filter((t: any) => t.paymentMethod !== 'DEBT').map((t: any) => ({ ...t, listType: 'PAYMENT' }))
                            ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

                            if (historySearchTerm) {
                                const lowQuery = normalizeSearchText(historySearchTerm);
                                items = items.filter((item: any) => {
                                    const notesMatch = normalizeSearchText(item.notes || item.description || "").includes(lowQuery);
                                    const dateMatch = format(new Date(item.createdAt), "dd.MM.yyyy", { locale: tr }).includes(historySearchTerm);
                                    let productsMatch = false;
                                    if (item.sale?.items) {
                                        productsMatch = item.sale.items.some((si: any) =>
                                            normalizeSearchText(si.product?.name || si.productName || "").includes(lowQuery) ||
                                            normalizeSearchText(si.product?.barcode || "").includes(lowQuery) ||
                                            normalizeSearchText(si.product?.sku || "").includes(lowQuery) ||
                                            (si.product?.deviceInfo?.imei && normalizeSearchText(si.product.deviceInfo.imei).includes(lowQuery))
                                        );
                                    }
                                    return notesMatch || productsMatch || dateMatch;
                                });
                            }

                            const isDataLoading = !statementData;

                            if (items.length === 0 && !isDataLoading) return <div className="text-center py-12 text-muted-foreground font-bold uppercase text-[10px]">Veri Bulunamadı</div>;

                            return (
                                <>
                                    {isDataLoading && (
                                        <div className="flex items-center justify-center py-8 gap-3 bg-muted/30 rounded-2xl border border-dashed border-border">
                                            <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
                                            <span className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Tahsilat Verileri Yükleniyor...</span>
                                        </div>
                                    )}
                                    {items.map((item: any) => (
                                        item.listType === 'DEBT' ? (
                                            <div
                                                key={`debt-${item.id}`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (item.isPaid || getReturnedDebtAmount(item, statementData?.activeReturns || []) >= Number(item.amount || 0) - 0.01) return;
                                                    setSelectedDebtIds(prev =>
                                                        prev.includes(item.id)
                                                            ? prev.filter(id => id !== item.id)
                                                            : [...prev, item.id]
                                                    );
                                                }}
                                                className={cn(
                                                    "flex items-center justify-between p-3 rounded-2xl border transition-all cursor-pointer group",
                                                    (item.isPaid || getReturnedDebtAmount(item, statementData?.activeReturns || []) >= Number(item.amount || 0) - 0.01) ? "bg-muted/50 opacity-60 grayscale cursor-default" :
                                                        selectedDebtIds.includes(item.id)
                                                            ? "bg-indigo-500/5 dark:bg-indigo-500/10 border-indigo-500/30"
                                                            : "bg-muted/20 border-border/50 hover:border-indigo-500/20"
                                                )}
                                            >
                                                <div className="flex items-center gap-4">
                                                    {!item.isPaid && getReturnedDebtAmount(item, statementData?.activeReturns || []) < Number(item.amount || 0) - 0.01 ? (
                                                        <div className={cn(
                                                            "w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all",
                                                            selectedDebtIds.includes(item.id)
                                                                ? "bg-indigo-500 border-indigo-500 shadow-lg shadow-indigo-500/30"
                                                                : "border-border bg-card"
                                                        )}>
                                                            {selectedDebtIds.includes(item.id) && <CheckCircle2 className="w-3 h-3 text-white" />}
                                                        </div>
                                                    ) : (
                                                        <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                                                    )}
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-xs font-black text-foreground uppercase tracking-tight">{item.notes || "İsimsiz Borç"}</span>
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="text-[9px] font-bold text-muted-foreground uppercase opacity-60">
                                                                {(() => {
                                                                    const d = new Date(item.createdAt);
                                                                    return !isNaN(d.getTime()) ? format(d, "dd MMM yyyy, HH:mm", { locale: tr }) : "-";
                                                                })()}
                                                            </span>
                                                            {item.sale && (
                                                                <span className="text-[9px] px-2 py-0.5 bg-indigo-500/10 text-indigo-600 rounded-full font-black border border-indigo-500/10">POS SATIŞI</span>
                                                            )}
                                                            {getReturnedDebtAmount(item, statementData?.activeReturns || []) > 0 && (
                                                                <span className="text-[9px] px-2 py-0.5 bg-orange-500/10 text-orange-600 rounded-full font-black border border-orange-500/10">iade edildi</span>
                                                            )}
                                                            {Number(item.amount) !== getSafeDebtRemaining(item) && (
                                                                <span className="text-[9px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded italic">
                                                                    Orijinal: {item.currency === 'USD' ? '$' : '₺'}{Number(item.amount).toLocaleString('tr-TR')}
                                                                </span>
                                                            )}
                                                        </div>
                                                        {item.sale?.items && item.sale.items.length > 0 && (
                                                            <div className="mt-2 pl-4 border-l-2 border-indigo-500/20 flex flex-col gap-1">
                                                                {item.sale.items.map((si: any, sidx: number) => {
                                                                    const itemCurrency = item.currency || "TRY";
                                                                    const returnAlreadyActive = hasActiveReturn(item.id, item.saleId || item.sale?.id, si.productId);
                                                                    const isItemUSD = itemCurrency === "USD";
                                                                    const unitPrice = Number(si.unitPrice);
                                                                    const altPrice = isItemUSD ? (unitPrice * usdRate) : (unitPrice / usdRate);
                                                                    const isDefaultUSD = defaultCurrency === "USD";
                                                                    const returnedItemAmount = getReturnedSaleItemAmount(item, si, statementData?.activeReturns || []);

                                                                    return (
                                                                        <div
                                                                            key={sidx}
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                if (item.isPaid || returnedItemAmount > 0) return;
                                                                                setSelectedSaleItemIds(prev =>
                                                                                    prev.includes(si.id) ? prev.filter(id => id !== si.id) : [...prev, si.id]
                                                                                );
                                                                            }}
                                                                            className={cn(
                                                                                "text-[10px] text-muted-foreground flex items-center justify-between gap-2 group/item pr-1 p-1 rounded-lg transition-all",
                                                                                selectedSaleItemIds.includes(si.id) ? "bg-indigo-500/10" : "hover:bg-muted/50"
                                                                            )}
                                                                        >
                                                                            <div className="flex items-center gap-2 min-w-0">
                                                                                {!item.isPaid && returnedItemAmount <= 0 && (
                                                                                    <div className={cn(
                                                                                        "w-3 h-3 rounded border flex items-center justify-center transition-all shrink-0",
                                                                                        selectedSaleItemIds.includes(si.id) ? "bg-indigo-500 border-indigo-500" : "border-border bg-card"
                                                                                    )}>
                                                                                        {selectedSaleItemIds.includes(si.id) && <Check className="w-2 h-2 text-white" />}
                                                                                    </div>
                                                                                )}
                                                                                <span className="w-1 h-1 rounded-full bg-indigo-500/40 shrink-0" />
                                                                                <span className="font-bold text-foreground/80">{si.quantity}x</span>
                                                                                <span className="truncate max-w-[160px]">{si.product?.name}</span>
                                                                                {returnedItemAmount > 0 && (
                                                                                    <span className="px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-600 border border-orange-500/10 text-[8px] font-black uppercase shrink-0">iade edildi</span>
                                                                                )}
                                                                                <div className="flex items-center gap-1.5 shrink-0">
                                                                                    <span className="font-black text-foreground">
                                                                                        {isDefaultUSD
                                                                                            ? `$${(isItemUSD ? unitPrice : (unitPrice / usdRate)).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                                                            : `₺${Math.round(!isItemUSD ? unitPrice : (unitPrice * usdRate)).toLocaleString("tr-TR")}`}
                                                                                    </span>
                                                                                    <span className="text-[9px] font-bold text-muted-foreground/60">
                                                                                        ({isDefaultUSD
                                                                                            ? `₺${Math.round(!isItemUSD ? unitPrice : (unitPrice * usdRate)).toLocaleString("tr-TR")}`
                                                                                            : `$${(isItemUSD ? unitPrice : (unitPrice / usdRate)).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`})
                                                                                    </span>
                                                                                </div>
                                                                            </div>
                                                                            {si.product && (
                                                                                <Button
                                                                                    variant="ghost"
                                                                                    size="sm"
                                                                                    disabled={returnAlreadyActive || returnedItemAmount > 0}
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        if (returnAlreadyActive) {
                                                                                            toast.error("Bu ürün için tamamlanmamış bir iade kaydı var.");
                                                                                            return;
                                                                                        }
                                                                                        openInlineReturnModal([{
                                                                                            productId: si.productId,
                                                                                            name: si.product?.name || si.productName || item.notes || "Urun Iadesi",
                                                                                            quantity: si.quantity,
                                                                                            maxQuantity: si.quantity,
                                                                                            refundAmount: Number(si.unitPrice) * si.quantity,
                                                                                            refundCurrency: itemCurrency,
                                                                                            unitPrice: Number(si.unitPrice),
                                                                                            saleNumber: item.sale?.saleNumber || "",
                                                                                            soldAt: item.sale?.createdAt || item.createdAt || "",
                                                                                            saleId: item.saleId || item.sale?.id || "",
                                                                                            debtId: item.id,
                                                                                            processImmediately: true,
                                                                                        }]);
                                                                                    }}
                                                                                    className="h-5 px-2 text-[9px] font-bold rounded-lg bg-orange-500/10 text-orange-600 hover:bg-orange-500 hover:text-white opacity-0 group-hover/item:opacity-100 transition-all shrink-0 uppercase tracking-widest disabled:opacity-60 disabled:hover:bg-muted disabled:hover:text-muted-foreground"
                                                                                >
                                                                                    {returnAlreadyActive ? <CheckCircle2 className="w-2.5 h-2.5 mr-1" /> : <ArrowLeftRight className="w-2.5 h-2.5 mr-1" />}
                                                                                    {returnAlreadyActive ? "İadede" : "İadeye"}
                                                                                </Button>
                                                                            )}
                                                                        </div>
                                                                    )
                                                                })}
                                                            </div>
                                                        )}

                                                    </div>
                                                </div>
                                                <div className="text-right flex items-center gap-4">
                                                    <div className="flex flex-col items-end">
                                                        <div className="flex items-center gap-2">
                                                            <span className={cn("text-[9px] font-bold uppercase tracking-tighter", getReturnedDebtAmount(item, statementData?.activeReturns || []) > 0 ? "text-rose-500" : "text-muted-foreground")}>{getReturnedDebtAmount(item, statementData?.activeReturns || []) > 0 ? "\u0130ADE ED\u0130LD\u0130" : item.isPaid ? "\u00D6DEND\u0130" : "KALAN"}:</span>
                                                            <div className="flex flex-col items-end">
                                                                <span className={cn("text-2xl font-black tabular-nums leading-none tracking-tight", item.currency === 'USD' ? "text-blue-600" : "text-emerald-600")}>
                                                                    {defaultCurrency === "USD"
                                                                        ? `$${(item.currency === 'USD' ? (item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) : ((item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) / usdRate)).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                                        : `₺${Math.round(item.currency !== 'USD' ? (item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) : ((item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) * usdRate)).toLocaleString('tr-TR')}`}
                                                                </span>
                                                                <span className="text-xs font-bold text-muted-foreground/50 mt-1.5 leading-none">
                                                                    ({defaultCurrency === "USD"
                                                                        ? `₺${Math.round(item.currency !== 'USD' ? (item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) : ((item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) * usdRate)).toLocaleString('tr-TR')}`
                                                                        : `$${(item.currency === 'USD' ? (item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) : ((item.isPaid ? Number(item.amount) : getSafeDebtRemaining(item)) / usdRate)).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`})
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                    {!item.isPaid && getReturnedDebtAmount(item, statementData?.activeReturns || []) < Number(item.amount || 0) - 0.01 && (
                                                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                            {(() => {
                                                                const returnAlreadyActive = hasActiveReturn(item.id);
                                                                return (
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        disabled={returnAlreadyActive}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            if (returnAlreadyActive) {
                                                                                toast.error("Bu borç için tamamlanmamış bir iade kaydı var.");
                                                                                return;
                                                                            }
                                                                            openInlineReturnModal([{
                                                                                productId: item.productId || undefined,
                                                                                name: item.product?.name || item.productName || item.notes || item.description || "Borc/Urun Iadesi",
                                                                                quantity: 1,
                                                                                maxQuantity: 1,
                                                                                refundAmount: getSafeDebtRemaining(item),
                                                                                refundCurrency: item.currency || "TRY",
                                                                                debtId: item.id,
                                                                                processImmediately: true,
                                                                            }]);
                                                                        }}
                                                                        className="h-6 w-6 p-0 text-muted-foreground hover:text-orange-600 bg-muted hover:bg-muted/80 rounded-lg disabled:opacity-60"
                                                                        title={returnAlreadyActive ? "İade işlemi tamamlanmadan tekrar gönderilemez" : "İadeye Gönder"}
                                                                    >
                                                                        {returnAlreadyActive ? <CheckCircle2 className="w-3 h-3" /> : <ArrowLeftRight className="w-3 h-3" />}
                                                                    </Button>
                                                                );
                                                            })()}
                                                            <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); setEditingDebt(item); setEditAmount(String(item.amount)); setEditNotes(item.notes || ""); setEditDescription(item.description || ""); setEditCurrency(item.currency || "TRY"); }} className="h-6 w-6 p-0 text-muted-foreground hover:text-indigo-600 bg-muted hover:bg-muted/80 rounded-lg"><Pencil className="w-3 h-3" /></Button>
                                                            <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); handleDeleteDebt(item.id); }} className="h-6 w-6 p-0 text-muted-foreground hover:text-rose-600 bg-muted hover:bg-muted/80 rounded-lg"><Trash2 className="w-3 h-3" /></Button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        ) : (() => {
                                            const isExpanded = expandedTxId === item.id;
                                            const allDebts = statementData?.debts || [];
                                            const allTxs = statementData?.transactions || [];
                                            const txAllocations = calculatePaymentAllocations(item.id, allDebts, allTxs, usdRate);
                                            const isUSD = item.currency === 'USD';
                                            const totalAllocated = txAllocations.reduce(
                                                (sum, a) => sum + (isUSD ? a.allocatedAmountUSD : a.allocatedAmountTRY),
                                                0
                                            );
                                            const excessAmount = Math.max(0, Number(item.amount || 0) - totalAllocated);
                                            const d = new Date(item.createdAt);
                                            const formattedDate = !isNaN(d.getTime()) ? format(d, "dd MMM yyyy, HH:mm", { locale: tr }) : "-";

                                            return (
                                                <div
                                                    key={`tx-${item.id}`}
                                                    className={cn(
                                                        "rounded-2xl border transition-all duration-200 overflow-hidden",
                                                        isExpanded
                                                            ? "bg-emerald-500/[0.08] dark:bg-emerald-500/[0.12] border-emerald-500/40 shadow-md shadow-emerald-500/5 ring-1 ring-emerald-500/20"
                                                            : "bg-emerald-500/[0.03] dark:bg-emerald-500/[0.06] border-emerald-500/20 hover:border-emerald-500/35 hover:bg-emerald-500/[0.06]"
                                                    )}
                                                >
                                                    {/* Concise Summary Row (Default View, Click to expand) */}
                                                    <div
                                                        onClick={() => setExpandedTxId(prev => prev === item.id ? null : item.id)}
                                                        className="flex items-center justify-between p-3.5 cursor-pointer select-none transition-colors"
                                                    >
                                                        <div className="flex items-center gap-3 min-w-0">
                                                            <div className="w-8 h-8 rounded-xl bg-emerald-500 flex items-center justify-center text-white shrink-0 shadow-sm shadow-emerald-500/20">
                                                                <TrendingUp className="w-4 h-4" />
                                                            </div>
                                                            <div className="flex flex-col min-w-0">
                                                                <div className="flex items-center gap-2 flex-wrap">
                                                                    <span className="text-xs font-black text-emerald-800 dark:text-emerald-300 truncate">
                                                                        {item.description || "Tahsilat İşlemi"}
                                                                    </span>
                                                                    {item.paymentMethod && (
                                                                        <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 font-bold border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10">
                                                                            {item.paymentMethod === 'CASH' ? 'Nakit' : item.paymentMethod === 'CREDIT_CARD' ? 'Kredi Kartı' : item.paymentMethod === 'BANK' ? 'Havale/EFT' : item.paymentMethod}
                                                                        </Badge>
                                                                    )}
                                                                </div>
                                                                <div className="flex items-center gap-1.5 mt-0.5">
                                                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 px-1.5 py-0.5 rounded border border-emerald-500/30">
                                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                                                        {formattedDate} • Tahsilat Günü
                                                                    </span>
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className="flex items-center gap-2.5 shrink-0 ml-2">
                                                            <div className="text-right flex flex-col items-end">
                                                                <span className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                                                                    + {isUSD ? '$' : '₺'}{Number(item.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </span>
                                                                <span className="text-[9px] font-bold text-muted-foreground/80">
                                                                    {txAllocations.length > 0 ? `${txAllocations.length} Borç Kapandı` : excessAmount > 0 ? 'Cari Avans' : 'Detay'}
                                                                </span>
                                                            </div>
                                                            <div className={cn(
                                                                "w-7 h-7 rounded-lg flex items-center justify-center transition-transform duration-200 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
                                                                isExpanded && "rotate-180 bg-emerald-500 text-white"
                                                            )}>
                                                                <ChevronDown className="w-4 h-4" />
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Smoothly Collapsible Detail Accordion */}
                                                    <AnimatePresence initial={false}>
                                                        {isExpanded && (
                                                            <motion.div
                                                                initial={{ height: 0, opacity: 0 }}
                                                                animate={{ height: "auto", opacity: 1 }}
                                                                exit={{ height: 0, opacity: 0 }}
                                                                transition={{ duration: 0.22, ease: "easeInOut" }}
                                                                className="overflow-hidden"
                                                            >
                                                                <div className="p-3.5 pt-0 space-y-3">
                                                                    <div className="pt-3 border-t border-emerald-500/15 grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                                        <div className="p-2.5 rounded-xl bg-background/80 dark:bg-zinc-900/60 border border-emerald-500/15">
                                                                            <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground block">Tahsil Edilen</span>
                                                                            <span className="text-sm font-black text-emerald-600 tabular-nums block">
                                                                                {isUSD ? '$' : '₺'}{Number(item.amount).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
                                                                            </span>
                                                                            <span className="text-[9px] text-muted-foreground block mt-0.5">
                                                                                ≈ {isUSD ? `₺${(Number(item.amount) * usdRate).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}` : `$${(Number(item.amount) / usdRate).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`}
                                                                            </span>
                                                                        </div>

                                                                        <div className="p-2.5 rounded-xl bg-background/80 dark:bg-zinc-900/60 border border-emerald-500/15">
                                                                            <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground block">Ödeme Yöntemi</span>
                                                                            <span className="text-xs font-black text-foreground block truncate">
                                                                                {item.paymentMethod === 'CASH' ? 'Nakit Kasa' : item.paymentMethod === 'CREDIT_CARD' ? 'Kredi Kartı / POS' : item.paymentMethod === 'BANK' ? 'Banka Havale/EFT' : (item.paymentMethod || 'Kasa / Tahsilat')}
                                                                            </span>
                                                                            <span className="text-[9px] text-muted-foreground block mt-0.5 truncate">
                                                                                {formattedDate}
                                                                            </span>
                                                                        </div>

                                                                        <div className="p-2.5 rounded-xl bg-background/80 dark:bg-zinc-900/60 border border-emerald-500/15">
                                                                            <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground block">Borç Kapatma Durumu</span>
                                                                            <span className="text-xs font-black text-foreground block">
                                                                                {isUSD ? '$' : '₺'}{totalAllocated.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} Mahsup
                                                                            </span>
                                                                            {excessAmount > 0.01 ? (
                                                                                <span className="text-[9px] font-bold text-blue-600 dark:text-blue-400 block mt-0.5">
                                                                                    + {isUSD ? '$' : '₺'}{excessAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} Cari Avans
                                                                                </span>
                                                                            ) : (
                                                                                <span className="text-[9px] font-bold text-emerald-600 block mt-0.5">
                                                                                    Tüm Tutar Eşleşti
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    </div>

                                                                    {/* FIFO Breakdowns */}
                                                                    <div className="space-y-1.5">
                                                                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                                                                            <span>Kapatılan Borçlar (FIFO)</span>
                                                                            <span>{txAllocations.length} Kayıt</span>
                                                                        </div>

                                                                        {txAllocations.length === 0 ? (
                                                                            <div className="text-xs text-muted-foreground p-3 rounded-xl bg-background/60 border border-dashed border-border/80 text-center">
                                                                                Bu tahsilat açık bir borçla eşleşmedi (Cari hesaba avans/emanet bakiye olarak işlendi).
                                                                            </div>
                                                                        ) : (
                                                                            <div className="space-y-1.5 max-h-48 overflow-y-auto no-scrollbar">
                                                                                {txAllocations.map((alloc, aidx) => (
                                                                                    <div key={aidx} className="flex items-center justify-between p-2.5 rounded-xl bg-background/70 dark:bg-zinc-900/50 border border-border/60 text-xs">
                                                                                        <div className="flex items-center gap-2 min-w-0">
                                                                                            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                                                                            <div className="flex flex-col min-w-0">
                                                                                                <span className="font-bold text-foreground truncate">{alloc.debtDescription}</span>
                                                                                                <span className="text-[9px] text-muted-foreground">
                                                                                                    {format(new Date(alloc.debtCreatedAt), "dd MMM yyyy", { locale: tr })} tarihli borç
                                                                                                </span>
                                                                                            </div>
                                                                                        </div>
                                                                                        <div className="text-right shrink-0 ml-2">
                                                                                            <span className="font-black text-emerald-600 tabular-nums">
                                                                                                {isUSD
                                                                                                    ? `$${alloc.allocatedAmountUSD.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                                                                    : `₺${alloc.allocatedAmountTRY.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                                                                }
                                                                                            </span>
                                                                                        </div>
                                                                                    </div>
                                                                                ))}
                                                                            </div>
                                                                        )}
                                                                    </div>

                                                                    {/* Mobile-friendly Action Buttons */}
                                                                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-emerald-500/15">
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setAllocations(txAllocations);
                                                                                setAllocationModalTx(item);
                                                                            }}
                                                                            className="h-8 px-3 rounded-xl text-xs font-bold text-emerald-600 hover:text-emerald-700 bg-emerald-500/10 hover:bg-emerald-500/20 gap-1.5"
                                                                        >
                                                                            <Eye className="w-3.5 h-3.5" />
                                                                            <span>Detay Penceresi</span>
                                                                        </Button>

                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setEditingTransaction(item);
                                                                                setEditTxAmount(String(item.amount));
                                                                                setEditTxNotes(item.description || "");
                                                                            }}
                                                                            className="h-8 px-3 rounded-xl text-xs font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-500/10 hover:bg-indigo-500/20 gap-1.5"
                                                                        >
                                                                            <Pencil className="w-3.5 h-3.5" />
                                                                            <span>Düzenle</span>
                                                                        </Button>

                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleDeleteTransaction(item.id);
                                                                            }}
                                                                            className="h-8 px-3 rounded-xl text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-500/10 hover:bg-rose-500/20 gap-1.5"
                                                                        >
                                                                            <RotateCcw className="w-3.5 h-3.5" />
                                                                            <span>İptal Et</span>
                                                                        </Button>
                                                                    </div>
                                                                </div>
                                                            </motion.div>
                                                        )}
                                                    </AnimatePresence>
                                                </div>
                                            );
                                        })()
                                    ))}
                                </>
                            );
                        })()}
                    </div>
                    <div className="p-4 md:p-5 bg-muted/10 border-t border-border/40 flex flex-wrap gap-2 items-center justify-between shrink-0">
                        {/* Sol: seçili kalem + ödeme butonu */}
                        <div className="flex items-center gap-3">
                            <div className="flex flex-col gap-0.5">
                                <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest opacity-60">İŞLEM MERKEZİ</span>
                                <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">{selectedDebtIds.length + selectedSaleItemIds.length} Kalem Seçili</span>
                            </div>
                            {(selectedDebtIds.length > 0 || selectedSaleItemIds.length > 0) && (
                                <Button
                                    onClick={() => {
                                        setPaymentCustomer(historyCustomer);
                                        const isDefaultUSD = defaultCurrency === "USD";
                                        setPaymentCurrency(isDefaultUSD ? "USD" : "TRY");

                                        if (isDefaultUSD) {
                                            const totalInUSD = selectedTotals.usd + (selectedTotals.try / (rates?.usd || 1));
                                            setPaymentAmount(totalInUSD.toFixed(2));
                                        } else {
                                            const totalInTRY = Math.round(selectedTotals.try + (selectedTotals.usd * (rates?.usd || 1)));
                                            setPaymentAmount(String(totalInTRY));
                                        }
                                        setHistoryCustomer(null);
                                    }}
                                    className="h-9 px-4 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 shadow-lg shadow-indigo-600/20 text-[10px] font-black uppercase tracking-widest transition-all hover:scale-105 active:scale-95"
                                >
                                    Seçilenleri Öde
                                </Button>
                            )}
                            {(selectedDebtIds.length > 0 || selectedSaleItemIds.length > 0) && (
                                <Button
                                    variant="outline"
                                    onClick={handleBulkReturn}
                                    className="h-9 px-4 rounded-xl border-orange-500/30 text-orange-600 hover:bg-orange-500 hover:text-white text-[10px] font-black uppercase tracking-widest transition-all hover:scale-105 active:scale-95 flex items-center gap-2"
                                >
                                    <ArrowLeftRight className="w-3 h-3" />
                                    Seçilenleri İade Et
                                </Button>
                            )}
                        </div>

                        {/* Sağ: Borç / Seçilen Ürünler Özeti */}
                        <div className={cn(
                            "flex items-center gap-4 px-4 py-2.5 rounded-2xl border transition-all duration-300",
                            selectedTotals.hasSelection
                                ? "bg-indigo-500/10 dark:bg-indigo-500/15 border-indigo-500/35 shadow-sm shadow-indigo-500/5 ring-1 ring-indigo-500/20"
                                : "bg-muted/30 border-border/40"
                        )}>
                            <div className="flex flex-col items-end">
                                <span className={cn(
                                    "text-[8px] font-black uppercase tracking-widest leading-none mb-1",
                                    selectedTotals.hasSelection ? "text-indigo-600 dark:text-indigo-400 font-extrabold" : "text-muted-foreground"
                                )}>
                                    {selectedTotals.hasSelection ? "SEÇİLEN TL" : "TL BORCU"}
                                </span>
                                <span className="text-lg font-black text-emerald-600 leading-none">
                                    ₺{(selectedTotals.hasSelection ? selectedTotals.try : historyTotals.try).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                </span>
                                <span className="text-[10px] font-bold text-muted-foreground/50 uppercase mt-0.5">
                                    ~${Math.round((selectedTotals.hasSelection ? selectedTotals.try : historyTotals.try) / usdRate).toLocaleString('tr-TR')}
                                </span>
                            </div>
                            <div className="flex flex-col items-end border-l border-border/40 pl-4">
                                <span className={cn(
                                    "text-[8px] font-black uppercase tracking-widest leading-none mb-1",
                                    selectedTotals.hasSelection ? "text-indigo-600 dark:text-indigo-400 font-extrabold" : "text-muted-foreground"
                                )}>
                                    {selectedTotals.hasSelection ? "SEÇİLEN USD" : "USD BORCU"}
                                </span>
                                <span className="text-lg font-black text-blue-600 leading-none">
                                    ${(selectedTotals.hasSelection ? selectedTotals.usd : historyTotals.usd).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                <span className="text-[10px] font-bold text-muted-foreground/50 uppercase mt-0.5">
                                    ~₺{Math.round((selectedTotals.hasSelection ? selectedTotals.usd : historyTotals.usd) * usdRate).toLocaleString('tr-TR')}
                                </span>
                            </div>
                            <div className="h-8 w-px bg-border/40" />
                            <div className="flex flex-col items-end">
                                <span className={cn(
                                    "text-[10px] font-black uppercase tracking-widest leading-none mb-1",
                                    selectedTotals.hasSelection ? "text-indigo-600 dark:text-indigo-400 font-extrabold" : "text-indigo-600"
                                )}>
                                    {selectedTotals.hasSelection ? "SEÇİLEN TOPLAM" : "GENEL TOPLAM"}
                                </span>
                                <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400 tracking-tighter leading-none">
                                    ₺{(
                                        (selectedTotals.hasSelection ? selectedTotals.try : historyTotals.try) +
                                        ((selectedTotals.hasSelection ? selectedTotals.usd : historyTotals.usd) * usdRate)
                                    ).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                {selectedTotals.hasSelection && (
                                    <span className="text-[9px] font-bold text-muted-foreground/60 uppercase mt-0.5">
                                        (Genel Borç: ₺{(historyTotals.try + (historyTotals.usd * usdRate)).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            {/* --- Edit Debt Modal --- */}
            <AlertDialog open={!!editingDebt} onOpenChange={(o) => { if (!o) setEditingDebt(null); }}>
                <AlertDialogContent className="w-full max-w-[400px] h-auto rounded-2xl p-5 bg-card border border-border/50">
                    <AlertDialogHeader>
                        <AlertDialogTitle>Borç Kaydını Düzenle</AlertDialogTitle>
                    </AlertDialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label className="text-xs uppercase font-bold tracking-wider text-muted-foreground">TOPLAM TUTAR</Label>
                            <Input type="number" value={editAmount} onChange={(e) => setEditAmount(e.target.value)} className="h-12 bg-muted/30 border-border/50 font-mono text-lg text-foreground" />
                            <p className="text-[10px] text-amber-500 italic">Not: Tutarı düşürürken dikkatli olun. Kalan borç, aradaki farka göre otomatik güncellenecektir.</p>
                        </div>
                        <div className="space-y-2">
                            <Label className="text-xs uppercase font-bold tracking-wider text-muted-foreground">ÜRÜN ADI</Label>
                            <Input value={editNotes} readOnly className="h-12 bg-muted/50 border-border/50 text-muted-foreground cursor-not-allowed" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-xs uppercase font-bold tracking-wider text-muted-foreground">AÇIKLAMA</Label>
                            <Input
                                value={editDescription}
                                onChange={(e) => setEditDescription(e.target.value)}
                                placeholder="Opsiyonel açıklama..."
                                className="h-12 bg-muted/30 border-border/50 font-medium text-foreground"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-xs uppercase font-bold tracking-wider text-muted-foreground">PARA BİRİMİ</Label>
                            <div className="flex bg-muted/50 p-1 rounded-xl h-12 border border-border/50">
                                <button type="button" onClick={() => setEditCurrency("TRY")} className={cn("flex-1 text-xs font-bold rounded-lg transition-all", editCurrency === "TRY" ? "bg-card text-emerald-600 dark:text-emerald-400 shadow-sm border border-border/50" : "text-muted-foreground")}>TÜRK LİRASI (₺)</button>
                                <button type="button" onClick={() => setEditCurrency("USD")} className={cn("flex-1 text-xs font-bold rounded-lg transition-all", editCurrency === "USD" ? "bg-card text-blue-600 dark:text-blue-400 shadow-sm border border-border/50" : "text-muted-foreground")}>DOLAR ($)</button>
                            </div>
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2 border-t border-border/50 mt-2">
                        <Button variant="cancel" onClick={() => setEditingDebt(null)}>İptal</Button>
                        <Button onClick={submitDebtUpdate} className="bg-indigo-500 hover:bg-indigo-600 text-white rounded-xl">Kaydet</Button>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            {/* --- Edit Transaction Modal --- */}
            <AlertDialog open={!!editingTransaction} onOpenChange={(o) => { if (!o) setEditingTransaction(null); }}>
                <AlertDialogContent className="w-full max-w-[400px] h-auto rounded-2xl p-5 bg-card border border-border/50">
                    <AlertDialogHeader>
                        <AlertDialogTitle>Tahsilatı Düzenle</AlertDialogTitle>
                        <AlertDialogDescription className="text-[11px] text-muted-foreground uppercase font-bold">
                            Tahsilat miktarını ve açıklamasını buradan güncelleyebilirsiniz.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label className="text-xs uppercase font-bold tracking-wider text-muted-foreground">
                                TAHSİLAT TUTARI ({editingTransaction?.currency === 'USD' ? 'USD' : 'TL'})
                            </Label>
                            <Input
                                type="number"
                                value={editTxAmount}
                                onChange={(e) => setEditTxAmount(e.target.value)}
                                className={cn(
                                    "h-12 bg-muted/30 border-border/50 font-mono text-lg",
                                    editingTransaction?.currency === 'USD' ? "text-blue-500" : "text-emerald-600"
                                )}
                            />
                            <p className="text-[10px] text-amber-500 italic">Dikkat: Tutar değişikliği borç bakiyesini otomatik olarak ayarlayacaktır.</p>
                        </div>
                        <div className="space-y-2">
                            <Label className="text-xs uppercase font-bold tracking-wider text-muted-foreground">AÇIKLAMA</Label>
                            <Input value={editTxNotes} onChange={(e) => setEditTxNotes(e.target.value)} className="h-12 bg-muted/30 border-border/50 text-foreground" />
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2 border-t border-border/50 mt-2">
                        <Button variant="cancel" onClick={() => setEditingTransaction(null)}>İptal</Button>
                        <Button onClick={handleUpdateTransaction} disabled={isPending} className="bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl min-w-[100px]">
                            {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Güncelle"}
                        </Button>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={!!portfolioCustomer} onOpenChange={(o) => { if (!o) setPortfolioCustomer(null); }}>
                <AlertDialogContent className="max-w-[850px] h-[85vh] bg-background dark:bg-[#0f172a] rounded-2xl sm:rounded-3xl p-0 overflow-hidden flex flex-col shadow-2xl border border-border/50">
                    <div className="px-5 py-5 sm:px-6 sm:py-6 bg-slate-900 border-b border-white/10 relative overflow-hidden shrink-0">
                        <div className="absolute top-0 right-0 p-6 opacity-10"><User className="w-24 h-24 rotate-12 text-white" /></div>
                        <div className="relative z-10 flex items-center justify-between gap-4">
                            <div className="flex items-center gap-3.5 min-w-0">
                                <div className="w-12 h-12 rounded-xl bg-white/10 flex items-center justify-center text-white border border-white/15 text-2xl font-black shrink-0">
                                    {portfolioCustomer?.name[0].toUpperCase()}
                                </div>
                                <div className="space-y-1 min-w-0">
                                    <AlertDialogTitle className="text-xl sm:text-2xl font-black text-white uppercase tracking-tight truncate">{portfolioCustomer?.name}</AlertDialogTitle>
                                    <div className="flex flex-wrap items-center gap-3 text-white/60 text-xs">
                                        <span className="flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" /> {portfolioCustomer?.phone || "Telefon Yok"}</span>
                                        <span className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> Katılım: {new Date(portfolioCustomer?.lastActivity).toLocaleDateString()}</span>
                                    </div>
                                </div>
                            </div>
                            <Button
                                onClick={async () => {
                                    const includePaidItems = await requestIncludePaidItemsInOutput();
                                    const toastId = toast.loading("Fiş hazırlanıyor...");
                                    try {
                                        const res = await getCustomerStatement(portfolioCustomer.customerId || portfolioCustomer.id);
                                        if (res.success) {
                                            const combined = buildReceiptStatementEntries(
                                                res.debts || [],
                                                res.activeReturns || [],
                                                res.transactions || []
                                            );
                                            setReceiptCustomer({
                                                id: portfolioCustomer.customerId || portfolioCustomer.id,
                                                name: portfolioCustomer.name,
                                                phone: portfolioCustomer.phone
                                            });
                                            setReceiptDebts(combined);
                                            setReceiptShowPaid(includePaidItems);
                                            toast.success("Fiş dökümü hazır.", { id: toastId });
                                        } else {
                                            toast.error("Hata: " + res.error, { id: toastId });
                                        }
                                    } catch (err) {
                                        toast.error("Bağlantı hatası.", { id: toastId });
                                    }
                                }}
                                className="h-9.5 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 flex items-center gap-2 transition-all active:scale-95 shadow-sm shrink-0"
                            >
                                <Printer className="w-4 h-4" />
                                <span className="text-xs font-bold uppercase tracking-wider">FİŞ YAZDIR</span>
                            </Button>
                        </div>
                    </div>

                    <div className="p-4 sm:p-5 overflow-y-auto flex-1 scrollbar-hide bg-slate-50 dark:bg-zinc-900/50">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
                            {/* Stats Column */}
                            <div className="space-y-4">
                                <div className="p-4 sm:p-5 rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-500/20">
                                    <div className="flex items-center justify-between mb-2">
                                        <span className="text-[10px] font-bold opacity-80 uppercase tracking-wider">TOPLAM ALACAK (₺)</span>
                                    </div>
                                    <span className="text-2xl sm:text-3xl font-black tabular-nums tracking-tight">
                                        ₺{((portfolioCustomer?.totalRemainingTRY || 0) + ((portfolioCustomer?.totalRemainingUSD || 0) * parseUsdRate(rates))).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    <div className="flex items-center gap-3 mt-4 pt-3 border-t border-white/20 text-xs">
                                        <div className="flex flex-col">
                                            <span className="text-[9px] font-bold opacity-80 uppercase">TL Bakiye</span>
                                            <span className="font-bold">₺{(portfolioCustomer?.totalRemainingTRY || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                        <div className="flex flex-col border-l border-white/20 pl-3">
                                            <span className="text-[9px] font-bold opacity-80 uppercase">USD Bakiye</span>
                                            <span className="font-bold">${(portfolioCustomer?.totalRemainingUSD || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                    </div>
                                </div>
                                <div className="p-4 sm:p-5 rounded-2xl bg-card border border-border/60">
                                    <span className="block text-[10px] font-bold text-muted-foreground uppercase mb-1.5 tracking-wider">SİSTEM HAREKETİ</span>
                                    <div className="space-y-2.5 pt-1">
                                        <div className="flex justify-between items-center"><span className="text-xs font-semibold text-muted-foreground">Satış</span><span className="text-xs font-bold text-foreground">{portfolioData?.sales?.length ?? '-'}</span></div>
                                        <div className="flex justify-between items-center"><span className="text-xs font-semibold text-muted-foreground">Teknik Servis</span><span className="text-xs font-bold text-foreground">{portfolioData?.tickets?.length ?? '-'}</span></div>
                                        <div className="flex justify-between items-center"><span className="text-xs font-semibold text-muted-foreground">Alacak Kaydı</span><span className="text-xs font-bold text-foreground">{portfolioData?.debts?.length ?? '-'}</span></div>
                                    </div>
                                </div>
                            </div>

                            {/* Feed Column */}
                            <div className="md:col-span-2 space-y-3">
                                <h4 className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider pl-1">SON İŞLEMLER</h4>
                                <div className="space-y-2.5">
                                    {!portfolioData ? (
                                        <div className="flex items-center justify-center h-32">
                                            <RefreshCcw className="w-6 h-6 text-muted-foreground animate-spin" />
                                        </div>
                                    ) : [
                                        ...(portfolioData.sales || []).map((s: any) => ({ ...s, type: 'SALE', label: 'Satış İşlemi', amount: s.finalAmount || 0, formattedDate: new Date(s.createdAt) })),
                                        ...(portfolioData.tickets || []).map((t: any) => ({ ...t, type: 'TICKET', label: 'Teknik Servis', amount: t.actualCost || 0, formattedDate: new Date(t.createdAt) })),
                                        ...(portfolioData.debts || []).map((d: any) => ({ ...d, type: 'DEBT', label: 'Alacak Kaydı', amount: d.amount || 0, formattedDate: new Date(d.createdAt) })),
                                        ...(portfolioData.transactions || []).filter((tx: any) => tx.type === 'INCOME').map((tx: any) => ({ ...tx, type: 'COLLECTION', label: 'Tahsilat', amount: tx.amount || 0, formattedDate: new Date(tx.createdAt) }))
                                    ]
                                        .sort((a: any, b: any) => b.formattedDate.getTime() - a.formattedDate.getTime())
                                        .slice(0, 9)
                                        .map((item: any, i) => (
                                            <div key={i} className={cn("flex items-center gap-3 p-2.5 sm:p-3 bg-card rounded-xl border border-border/60 shadow-2xs transition-all cursor-default", item.type === 'DEBT' && item.isPaid && "opacity-60")}>
                                                <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                                                    item.type === 'SALE' ? "bg-indigo-100 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-400" :
                                                        item.type === 'TICKET' ? "bg-amber-100 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400" :
                                                            item.type === 'COLLECTION' ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400" :
                                                                "bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400"
                                                )}>
                                                    {item.type === 'SALE' ? <CreditCard className="w-4 h-4" /> :
                                                        item.type === 'TICKET' ? <Phone className="w-4 h-4" /> :
                                                            item.type === 'COLLECTION' ? <Wallet className="w-4 h-4" /> :
                                                                <FileText className="w-4 h-4" />}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center gap-2 mb-0.5">
                                                        <span className="block text-[9px] font-bold text-muted-foreground uppercase">{item.label}</span>
                                                        {item.type === 'DEBT' && (
                                                            <span className={cn("px-1.5 py-0.5 rounded text-[8px] font-bold uppercase", item.isPaid ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400" : "bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400")}>
                                                                {item.isPaid ? "ÖDENDİ" : "BEKLİYOR"}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span className="block text-xs font-bold text-foreground truncate">{item.saleNumber || item.ticketNumber || item.deviceModel || item.notes || "Belirtilmemiş İşlem"}</span>
                                                    <span className="block text-[10px] text-muted-foreground">
                                                        {!isNaN(item.formattedDate.getTime()) ? item.formattedDate.toLocaleDateString('tr-TR') : "-"}
                                                    </span>
                                                </div>
                                                <div className="text-right shrink-0 flex flex-col items-end">
                                                    <span className={cn("text-sm sm:text-base font-black tabular-nums", item.type === 'COLLECTION' ? "text-emerald-600 dark:text-emerald-400" : "text-foreground")}>
                                                        {item.type === 'COLLECTION' ? '+' : ''}{item.currency === 'USD' ? '$' : '₺'}{Number(item.amount).toLocaleString('tr-TR')}
                                                    </span>
                                                    {item.currency === 'USD' && (
                                                        <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                                                            ~₺{Math.round(Number(item.amount) * (rates?.usd || 1)).toLocaleString('tr-TR')}
                                                        </span>
                                                    )}
                                                    {item.type === 'COLLECTION' && (
                                                        <div className="flex gap-1 mt-1">
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="h-6 w-6 text-blue-500 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                                                onClick={() => {
                                                                    setEditingTransaction(item);
                                                                    setEditTxAmount(item.amount.toString());
                                                                    setEditTxNotes(item.description || "");
                                                                }}
                                                            >
                                                                <Pencil className="h-3 w-3" />
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="h-6 w-6 text-rose-500 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                                                onClick={() => handleDeleteTransaction(item.id)}
                                                            >
                                                                <RotateCcw className="h-3 w-3" />
                                                            </Button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                </div>
                            </div>
                        </div>
                    </div>
                    <div className="p-3 sm:p-4 border-t border-border/50 shrink-0 flex justify-end">
                        <Button variant="ghost" onClick={() => setPortfolioCustomer(null)} className="h-9 px-4 rounded-xl text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground">PENCEREYİ KAPAT</Button>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            <VeresiyePaymentSummaryModal
                paymentSummary={paymentSummary}
                onClose={() => setPaymentSummary(null)}
                isPending={isPending}
                onPrintReceipt={async () => {
                    if (paymentSummary) {
                        const includePaidItems = await requestIncludePaidItemsInOutput();
                        startTransition(async () => {
                            const res = await getCustomerStatement(paymentSummary.customerId);
                            if (res.success) {
                                setNeedsRefresh(true);
                                const cust = (aggregatedData as any).find((d: any) => d.customerId === paymentSummary.customerId);
                                if (cust) {
                                    setReceiptCustomer({
                                        id: cust.customerId || cust.id,
                                        name: cust.name,
                                        phone: cust.phone || ""
                                    });
                                    const mergedDebts = buildReceiptStatementEntries(
                                        res.debts || [],
                                        res.activeReturns || [],
                                        res.transactions || []
                                    );
                                    setReceiptDebts(mergedDebts);
                                    setReceiptShowPaid(includePaidItems);
                                }
                            }
                            setPaymentSummary(null);
                        });
                    }
                }}
            />

            {/* --- WhatsApp Confirm Modal --- */}
            {
                whatsappCustomer && (
                    <WhatsAppConfirmModal
                        isOpen={whatsappModalOpen}
                        onClose={() => {
                            setWhatsappModalOpen(false);
                            setWhatsappCustomer(null);
                            setWhatsappStatementData(null);
                        }}
                        phone={whatsappCustomer.phone || ""}
                        customerName={whatsappCustomer.name}
                        initialMessage={whatsappMessageContent}
                        onTogglePaidItems={whatsappStatementData ? (includePaid) => {
                            return buildUnifiedWhatsAppStatement({
                                ...whatsappStatementData,
                                includePaid,
                                includePayments: true
                            });
                        } : undefined}
                    />
                )
            }
            {/* --- Stats Detail Modal --- */}
            <AlertDialog open={statsModalOpen} onOpenChange={(o) => {
                setStatsModalOpen(o);
                if (!o) {
                    setStatsSearchQuery("");
                    setStatsDates({});
                    setStatsCustomerDetail(null);
                    setStatsPage(1);
                }
            }}>
                <AlertDialogContent className="max-w-[960px] w-[95vw] bg-card rounded-2xl sm:rounded-3xl p-0 overflow-hidden shadow-2xl border border-border/50 flex flex-col h-[88vh]">
                    {/* Header Section */}
                    <div className="bg-indigo-600 dark:bg-indigo-700 p-4 sm:p-5 text-white relative overflow-hidden shrink-0">
                        <div className="absolute top-0 right-0 p-6 opacity-10 pointer-events-none">
                            <History className="w-36 h-36 rotate-12" />
                        </div>

                        <div className="flex justify-between items-start relative z-10 mb-4">
                            <div className="space-y-0.5">
                                <AlertDialogTitle className="text-lg sm:text-xl font-black uppercase tracking-tight flex items-center gap-2.5">
                                    <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center backdrop-blur-md">
                                        {statsModalType === 'COLLECTED' ? <Wallet className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
                                    </div>
                                    {statsModalType === 'RECEIVABLE_TRY' && "TL Alacakları"}
                                    {statsModalType === 'RECEIVABLE_USD' && "USD Alacakları"}
                                    {statsModalType === 'GENERAL_TOTAL' && "Toplam Portföy"}
                                    {statsModalType === 'OVERDUE' && "Vadesi Geçenler"}
                                    {statsModalType === 'COLLECTED' && "Tahsilat Detayları"}
                                </AlertDialogTitle>
                                <p className="text-indigo-100/80 text-xs font-medium tracking-wide">
                                    {statsDisplayData.length} Kayıt Listeleniyor • Detaylı Döküm ve Analiz
                                </p>
                            </div>
                            <Button variant="ghost" onClick={() => setStatsModalOpen(false)} className="text-white hover:bg-white/10 rounded-xl h-8 w-8 p-0 flex items-center justify-center font-bold text-xl transition-all active:scale-90">
                                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                            </Button>
                        </div>

                        {/* Controls Bar */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end relative z-10">
                            {/* Search */}
                            <div className="md:col-span-4 space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-indigo-100/70 ml-0.5">Kayıtlarda Ara</Label>
                                <div className="relative group">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/50 group-focus-within:text-white transition-colors" />
                                    <Input
                                        placeholder="Müşteri adı veya açıklama ile ara..."
                                        value={statsSearchQuery}
                                        onChange={(e) => setStatsSearchQuery(e.target.value)}
                                        className="h-9 pl-9 pr-3 bg-white/10 border-white/15 text-white placeholder:text-white/40 rounded-xl text-xs focus:ring-1 focus:ring-white/30 transition-all"
                                    />
                                </div>
                            </div>

                            {/* Date Picker Range */}
                            <div className="md:col-span-2 space-y-1">
                                <Label className="text-[10px] font-bold uppercase tracking-wider text-indigo-100/70 ml-0.5">Sıralama</Label>
                                <Select value={statsSortMode} onValueChange={(value) => setStatsSortMode(value as any)}>
                                    <SelectTrigger className="bg-white/10 border-white/15 text-white h-9 rounded-xl text-xs focus:ring-1 focus:ring-white/30">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="amount_desc" className="text-xs">Yüksekten küçüğe</SelectItem>
                                        <SelectItem value="amount_asc" className="text-xs">Küçükten yükseğe</SelectItem>
                                        <SelectItem value="date_asc" className="text-xs">Eskiden yeniye</SelectItem>
                                        <SelectItem value="date_desc" className="text-xs">Yeniden eskiye</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="md:col-span-4 grid grid-cols-2 gap-2">
                                <div className="space-y-1">
                                    <Label className="text-[10px] font-bold uppercase tracking-wider text-indigo-100/70 ml-0.5">Başlangıç</Label>
                                    <Input
                                        type="date"
                                        value={statsDates.start || ''}
                                        onChange={(e) => setStatsDates(d => ({ ...d, start: e.target.value }))}
                                        className="bg-white/10 border-white/15 text-white h-9 rounded-xl text-xs focus:ring-1 focus:ring-white/30"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-[10px] font-bold uppercase tracking-wider text-indigo-100/70 ml-0.5">Bitiş</Label>
                                    <Input
                                        type="date"
                                        value={statsDates.end || ''}
                                        onChange={(e) => setStatsDates(d => ({ ...d, end: e.target.value }))}
                                        className="bg-white/10 border-white/15 text-white h-9 rounded-xl text-xs focus:ring-1 focus:ring-white/30"
                                    />
                                </div>
                            </div>

                            {/* View Toggle */}
                            <div className="md:col-span-2 flex items-center justify-end gap-2 pb-1">
                                <div className="bg-white/10 p-1.5 rounded-2xl flex gap-1 backdrop-blur-md">
                                    <button
                                        onClick={() => setStatsViewMode('list')}
                                        className={cn(
                                            "w-9 h-9 rounded-xl flex items-center justify-center transition-all",
                                            statsViewMode === 'list' ? "bg-white text-indigo-600 shadow-xl" : "text-white/60 hover:text-white"
                                        )}
                                    >
                                        <List className="w-4 h-4" />
                                    </button>
                                    <button
                                        onClick={() => setStatsViewMode('grid')}
                                        className={cn(
                                            "w-9 h-9 rounded-xl flex items-center justify-center transition-all",
                                            statsViewMode === 'grid' ? "bg-white text-indigo-600 shadow-xl" : "text-white/60 hover:text-white"
                                        )}
                                    >
                                        <LayoutGrid className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Content Scroll Area */}
                    <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 bg-muted/20 scrollbar-hide">
                        {statsIsLoading ? (
                            <div className="flex flex-col items-center justify-center h-full gap-3">
                                <div className="w-12 h-12 rounded-xl bg-indigo-500/10 flex items-center justify-center border border-indigo-500/20">
                                    <RefreshCcw className="w-6 h-6 text-indigo-500 animate-spin" />
                                </div>
                                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Veriler İşleniyor...</span>
                            </div>
                        ) : statsDisplayData.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full gap-3 opacity-40">
                                <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
                                    <Search className="w-6 h-6 text-muted-foreground" />
                                </div>
                                <div className="text-center">
                                    <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Kayıt Bulunamadı</h4>
                                    <p className="text-[11px] text-muted-foreground mt-0.5">Farklı bir tarih veya arama terimi deneyin.</p>
                                </div>
                            </div>
                        ) : (
                            <div className={cn(
                                "gap-2.5 sm:gap-3",
                                statsViewMode === 'grid' ? "grid grid-cols-1 md:grid-cols-2" : "flex flex-col"
                            )}>
                                {statsPagedData.map((item: any, idx: number) => {
                                    const isIncome = statsModalType === 'COLLECTED' || item.type === 'INCOME';
                                    const amount = getStatsDisplayAmount(item);
                                    const displayCurrency = statsModalType === 'GENERAL_TOTAL'
                                        ? defaultCurrency
                                        : (item.currency === 'USD' ? 'USD' : 'TRY');
                                    const isGroupedReceivable = Array.isArray(item.items);

                                    return (
                                        <div
                                            key={idx}
                                            onClick={() => {
                                                if (isGroupedReceivable) setStatsCustomerDetail(item);
                                            }}
                                            className={cn(
                                                "group flex items-center gap-3 p-2.5 sm:p-3 bg-card border border-border/50 shadow-2xs hover:shadow-xs rounded-xl transition-all relative overflow-hidden",
                                                isGroupedReceivable ? "cursor-pointer" : "cursor-default",
                                                statsViewMode === 'grid' ? "w-full" : ""
                                            )}>
                                            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 flex items-center justify-center shrink-0 border border-indigo-100/50 dark:border-indigo-500/20">
                                                <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
                                                    {item.customer?.name?.[0].toUpperCase()}
                                                </span>
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center gap-2 mb-0.5">
                                                    <span className="text-xs sm:text-sm font-bold text-foreground truncate uppercase tracking-tight">{item.customer?.name}</span>
                                                    {item.paymentMethod && (
                                                        <Badge variant="secondary" className="text-[6px] h-3 px-1 font-black uppercase tracking-tighter bg-indigo-500/10 text-indigo-500 border-none">
                                                            {item.paymentMethod}
                                                        </Badge>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[10px] font-semibold text-muted-foreground/70 flex items-center gap-1 shrink-0">
                                                        {(() => {
                                                            const d = new Date(item.createdAt);
                                                            return !isNaN(d.getTime()) ? format(d, "dd.MM.yy", { locale: tr }) : "-";
                                                        })()}
                                                    </span>
                                                    <div className="w-0.5 h-0.5 rounded-full bg-border" />
                                                    <span className="text-[10px] font-medium text-muted-foreground/70 truncate max-w-[260px] italic">
                                                        {isGroupedReceivable ? `${item.itemCount} işlem • detay için tıklayın` : (item.description || item.notes || "İşlem")}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2 shrink-0 pr-1">
                                                {/* Action Buttons - Now side by side with amount in a flex container */}
                                                {statsModalType === 'COLLECTED' && (
                                                    <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all scale-95 sm:scale-90 sm:group-hover:scale-100">
                                                        <Button
                                                            variant="ghost" size="icon" className="h-6 w-6 rounded-lg text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10"
                                                            onClick={(e) => { e.stopPropagation(); setEditingTransaction(item); setEditTxAmount(item.amount.toString()); setEditTxNotes(item.description || ""); }}
                                                        >
                                                            <Pencil className="w-3 h-3" />
                                                        </Button>
                                                        <Button
                                                            variant="ghost" size="icon" className="h-6 w-6 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                                                            onClick={(e) => { e.stopPropagation(); handleDeleteTransaction(item.id); }}
                                                        >
                                                            <RotateCcw className="w-3 h-3" />
                                                        </Button>
                                                    </div>
                                                )}

                                                <div className="text-right">
                                                    <span className={cn(
                                                        "text-sm sm:text-base font-black tabular-nums tracking-tight",
                                                        isIncome ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                                    )}>
                                                        {displayCurrency === 'USD' ? '$' : '₺'}{amount.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Footer / Summary Info */}
                    <div className="p-3.5 sm:p-4 border-t border-border/50 bg-card flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <div className="flex items-center gap-6">
                            <div className="flex flex-col">
                                <span className="text-[9px] font-black text-muted-foreground uppercase tracking-widest mb-1 opacity-60">Toplam Kayıt</span>
                                <span className="text-xl font-black text-foreground">{statsDisplayData.length} Adet</span>
                            </div>
                            <div className="w-px h-10 bg-border/50" />
                            <div className="flex flex-col">
                                <span className="text-[9px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest mb-1">Dönem Toplamı ({statsModalType === 'GENERAL_TOTAL' ? defaultCurrency : statsModalType === 'RECEIVABLE_USD' ? 'USD' : 'TRY'})</span>
                                <span className="text-xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                                    {statsModalType === 'GENERAL_TOTAL' && defaultCurrency === 'USD' ? '$' : statsModalType === 'RECEIVABLE_USD' ? '$' : '₺'}{statsDisplayData.reduce((acc: number, curr: any) => acc + getStatsDisplayAmount(curr), 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>

                        <div className="flex items-center gap-3">
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="outline"
                                    disabled={statsPage <= 1}
                                    onClick={() => setStatsPage((page) => Math.max(1, page - 1))}
                                    className="h-10 px-3 rounded-xl text-[10px] font-black uppercase tracking-widest"
                                >
                                    Önceki
                                </Button>
                                <span className="min-w-16 text-center text-[10px] font-black text-muted-foreground tabular-nums">
                                    {Math.min(statsPage, statsTotalPages)} / {statsTotalPages}
                                </span>
                                <Button
                                    variant="outline"
                                    disabled={statsPage >= statsTotalPages}
                                    onClick={() => setStatsPage((page) => Math.min(statsTotalPages, page + 1))}
                                    className="h-10 px-3 rounded-xl text-[10px] font-black uppercase tracking-widest"
                                >
                                    Sonraki
                                </Button>
                            </div>
                            <Button
                                variant="outline"
                                onClick={async () => {
                                    // Excel Export for stats
                                    const XLSX = await import("xlsx");
                                    const data = statsDisplayData.map((item: any) => {
                                        const date = new Date(item.createdAt);
                                        const dateStr = !isNaN(date.getTime()) ? format(date, "dd.MM.yyyy HH:mm") : "-";
                                        return {
                                            Müşteri: item.customer?.name,
                                            Tarih: dateStr,
                                            İşlem: item.description || item.notes || "-",
                                            ÖdemeYöntemi: item.paymentMethod || "-",
                                            Tutar: item.remainingAmount !== undefined ? getSafeDebtRemaining(item) : (item.amount || 0),
                                            Detay: item.itemCount ? `${item.itemCount} işlem toplamı` : (item.description || item.notes || "-"),
                                            Döviz: item.currency || "TRY"
                                        };
                                    });
                                    const ws = XLSX.utils.json_to_sheet(data);
                                    const wb = XLSX.utils.book_new();
                                    XLSX.utils.book_append_sheet(wb, ws, "Detayli_Liste");
                                    XLSX.writeFile(wb, `Filtrelenmiş_Döküm_${format(new Date(), "dd_MM_yyyy")}.xlsx`);
                                }}
                                className="h-12 px-6 rounded-2xl border-border text-[10px] font-black uppercase tracking-widest gap-2 hover:bg-muted"
                            >
                                <Download className="w-4 h-4" /> Excel
                            </Button>
                            <Button
                                onClick={() => setStatsModalOpen(false)}
                                className="h-12 px-10 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-xl shadow-indigo-600/20 text-[10px] font-black uppercase tracking-widest transition-all active:scale-95"
                            >
                                Kapat
                            </Button>
                        </div>
                    </div>
                </AlertDialogContent >
            </AlertDialog >

            {/* Borç Fişi Modal */}
            <AlertDialog open={!!statsCustomerDetail} onOpenChange={(o) => { if (!o) setStatsCustomerDetail(null); }}>
                <AlertDialogContent className="max-w-[720px] w-[94vw] bg-card rounded-2xl sm:rounded-3xl p-0 overflow-hidden border border-border/60 shadow-2xl">
                    <div className="p-6 bg-muted/30 border-b border-border/50 flex items-start justify-between gap-4">
                        <AlertDialogHeader className="space-y-1">
                            <AlertDialogTitle className="text-xl font-black uppercase tracking-tight">
                                {statsCustomerDetail?.customer?.name || "Müşteri Detayı"}
                            </AlertDialogTitle>
                            <AlertDialogDescription className="text-xs font-medium text-muted-foreground">
                                {statsCustomerDetail?.itemCount || 0} alacak işlemi müşteri altında toplandı.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <Button variant="ghost" size="icon" onClick={() => setStatsCustomerDetail(null)} className="rounded-xl shrink-0">
                            <span className="text-xl leading-none">×</span>
                        </Button>
                    </div>

                    <div className="max-h-[58vh] overflow-y-auto p-5 space-y-3 bg-slate-50/50 dark:bg-[#111827]/40">
                        {[...(statsCustomerDetail?.items || [])]
                            .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                            .map((item: any, index: number) => {
                                const date = new Date(item.createdAt);
                                const amount = getSafeDebtRemaining(item);

                                return (
                                    <div key={item.id || index} className="flex items-center gap-3 rounded-2xl border border-border/50 bg-background/80 p-3">
                                        <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center text-[10px] font-black border border-emerald-500/20">
                                            {index + 1}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="text-[11px] font-black uppercase text-foreground truncate">
                                                {item.description || item.notes || "Borç işlemi"}
                                            </div>
                                            <div className="text-[9px] font-bold text-muted-foreground">
                                                {!isNaN(date.getTime()) ? format(date, "dd.MM.yyyy HH:mm", { locale: tr }) : "-"}
                                            </div>
                                        </div>
                                        <div className="text-right">
                                            <div className="text-sm font-black text-rose-600 tabular-nums">
                                                {item.currency === 'USD' ? '$' : '₺'}{amount.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                            </div>
                                            {Number(item.amount || 0) !== amount && (
                                                <div className="text-[9px] font-bold text-muted-foreground">
                                                    Orijinal: {item.currency === 'USD' ? '$' : '₺'}{Number(item.amount || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                    </div>

                    <div className="p-5 border-t border-border/50 bg-background flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <div className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">Müşteri Toplamı</div>
                            <div className="text-2xl font-black text-emerald-600 tabular-nums">
                                {statsModalType === 'GENERAL_TOTAL' && defaultCurrency === 'USD' ? '$' : statsModalType === 'RECEIVABLE_USD' ? '$' : '₺'}
                                {getStatsDisplayAmount(statsCustomerDetail || {}).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}
                            </div>
                        </div>
                        <Button onClick={() => setStatsCustomerDetail(null)} className="h-11 px-8 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-black uppercase tracking-widest">
                            Kapat
                        </Button>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            {
                receiptCustomer && (
                    <DebtReceiptModal
                        open={!!receiptCustomer}
                        onClose={() => { setReceiptCustomer(null); setReceiptDebts([]); setReceiptShowPaid(false); setReceiptAutoPDF(false); }}
                        customer={{ name: receiptCustomer.name, phone: receiptCustomer.phone, id: receiptCustomer.customerId || receiptCustomer.id }}
                        debts={receiptDebts}
                        shopName={receiptSettings?.title || shop?.name}
                        shopPhone={receiptSettings?.phone || shop?.phone}
                        rates={rates as any}
                        initialShowPaid={receiptShowPaid}
                        shopLogo={receiptSettings?.logoUrl}
                        defaultCurrency={defaultCurrency}
                        autoPDF={receiptAutoPDF}
                        onAutoPDFComplete={() => setReceiptAutoPDF(false)}
                    />
                )
            }
            <AlertDialog open={bulkWhatsAppModalOpen} onOpenChange={setBulkWhatsAppModalOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Toplu WhatsApp Mesajı</AlertDialogTitle>
                        <AlertDialogDescription>
                            Aşağıdaki {bulkCustomersToSend.length} müşteriye ayrı ayrı güncel hesap ekstremeleri oluşturulacak ve WhatsApp pencereleri açılacaktır. Onaylıyor musunuz?
                            <div className="mt-4 max-h-40 overflow-y-auto w-full p-2 bg-slate-50 border rounded-md text-slate-800 text-sm">
                                <ul className="list-disc list-inside">
                                    {bulkCustomersToSend.map(c => (
                                        <li key={c.customerId}>{c.name} ({c.phone})</li>
                                    ))}
                                </ul>
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>İptal</AlertDialogCancel>
                        <Button
                            className="bg-emerald-600 hover:bg-emerald-700 text-white"
                            onClick={handleConfirmBulkWhatsApp}
                        >
                            <MessageCircle className="w-4 h-4 mr-2" />
                            Mesajları Aç
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AddReturnModal
                open={bulkReturnModalOpen}
                onOpenChange={setBulkReturnModalOpen}
                initialData={bulkReturnInitialData}
                onSuccess={(tickets) => {
                    invalidateReceivables();
                    setSelectedDebtIds([]);
                    setSelectedSaleItemIds([]);
                    handleReturnWhatsAppMessage(tickets || []);
                }}
            />
            <RefundBalanceModal
                open={!!refundCustomer}
                onClose={() => setRefundCustomer(null)}
                customer={refundCustomer}
            />

            <ReconciliationModal
                open={!!reconciliationCustomer}
                onClose={() => setReconciliationCustomer(null)}
                customer={reconciliationCustomer}
            />

            <Dialog open={!!allocationModalTx} onOpenChange={(o) => { if (!o) setAllocationModalTx(null); }}>
                <DialogContent className="sm:max-w-[400px]">
                    <DialogHeader>
                        <DialogTitle>Tahsilat Detayı (FIFO)</DialogTitle>
                        <DialogDescription>
                            Sistem ödemeleri her zaman en eski borçtan başlayarak kapatır. Bu tahsilatın kapattığı borçlar aşağıdadır:
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3 py-4 max-h-[60vh] overflow-y-auto">
                        {allocations.length === 0 ? (
                            <div className="text-sm text-muted-foreground text-center py-4 border-2 border-dashed rounded-lg">
                                Bu tahsilat henüz bir borçla eşleşmedi veya fazla ödeme (emanet).
                            </div>
                        ) : (
                            allocations.map((alloc, idx) => (
                                <div key={idx} className="flex justify-between items-center p-3 rounded-xl border bg-muted/30">
                                    <div className="flex flex-col gap-1">
                                        <span className="text-[11px] font-bold text-foreground">{alloc.debtDescription}</span>
                                        <span className="text-[9px] text-muted-foreground">
                                            {format(alloc.debtCreatedAt, "dd MMM yyyy", { locale: tr })} tarihli borç
                                        </span>
                                    </div>
                                    <div className="flex flex-col items-end">
                                        <span className="text-xs font-black text-emerald-600">
                                            {allocationModalTx?.currency === 'USD'
                                                ? `$${alloc.allocatedAmountUSD.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                : `₺${alloc.allocatedAmountTRY.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                            }
                                        </span>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            <VeresiyeDeleteModal
                open={deleteModalCustomers.length > 0}
                onOpenChange={(open) => {
                    if (!open && !isDeletingCustomers) setDeleteModalCustomers([]);
                }}
                customers={deleteModalCustomers}
                accounts={accounts}
                usdRate={usdRate}
                isPending={isDeletingCustomers}
                onConfirm={async (payload) => {
                    setIsDeletingCustomers(true);
                    try {
                        const res = await deleteVeresiyeCustomers({
                            ...payload,
                            usdRate,
                        });
                        if (res.success) {
                            const credited = "creditAmountTRY" in res ? Number(res.creditAmountTRY || 0) : 0;
                            toast.success(
                                `${payload.customerIds.length} müşteri veresiyeden silindi` +
                                (credited > 0
                                    ? ` (₺${credited.toLocaleString("tr-TR")} kasaya aktarıldı).`
                                    : ".")
                            );
                            setSelectedCustomerIds((prev) =>
                                prev.filter((id) => !payload.customerIds.includes(id))
                            );
                            setDeleteModalCustomers([]);
                            queryClient.invalidateQueries({ queryKey: ["debts"] });
                            queryClient.invalidateQueries({ queryKey: ["accounts"] });
                            queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
                            queryClient.invalidateQueries({ queryKey: ["finance-transactions"] });
                            queryClient.invalidateQueries({ queryKey: ["thisMonthCollected"] });
                            queryClient.invalidateQueries({ queryKey: ["todayCollected"] });
                            router.refresh();
                        } else {
                            toast.error(res.error || "Silme işlemi başarısız oldu.");
                        }
                    } catch {
                        toast.error("Silme işlemi sırasında hata oluştu.");
                    } finally {
                        setIsDeletingCustomers(false);
                    }
                }}
            />

        </div>
    );
}
