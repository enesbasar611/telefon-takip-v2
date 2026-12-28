"use server";

import prisma from "@/lib/prisma";
import { serializePrisma } from "@/lib/utils";
import { startOfDay, endOfDay, startOfMonth, endOfMonth, format } from "date-fns";
import { tr } from "date-fns/locale";
import { getShopId } from "@/lib/auth";
import { getComputedAccounts } from "@/lib/actions/finance-actions";
import { getExchangeRates } from "@/lib/actions/currency-actions";
import { convertTransactionAmount, isTransactionCurrency } from "@/lib/finance/transaction-currency";
import { calculateServiceProfitAnalytics } from "@/lib/service/service-profit-analytics";

const NON_COST_SALE_KEYWORDS = [
    "servis",
    "tamir",
    "yazılım",
    "yazilim",
    "işçilik",
    "iscilik",
    "hizmet",
    "service",
    "repair",
    "software",
    "cihaz kârı",
    "cihaz kari",
];

function resolveSaleProductCost(product?: {
    name?: string | null;
    buyPrice?: unknown;
    category?: { name?: string | null } | null;
} | null): number {
    if (!product) return 0;
    const catName = (product.category?.name || "").toLocaleLowerCase("tr-TR");
    const prodName = (product.name || "").toLocaleLowerCase("tr-TR");
    const isNonInventoryCost = NON_COST_SALE_KEYWORDS.some(
        (kw) => catName.includes(kw) || prodName.includes(kw)
    );
    if (isNonInventoryCost) return 0;
    return Number(product.buyPrice || 0);
}

function calculateMonthSalesProfit(
    sales: Array<{
        finalAmount: unknown;
        transaction?: { amount: unknown; currency: string | null } | null;
        items: Array<{
            quantity: number;
            unitPrice: unknown;
            product?: {
                name?: string | null;
                buyPrice?: unknown;
                category?: { name?: string | null } | null;
            } | null;
        }>;
    }>,
    rates: Awaited<ReturnType<typeof getExchangeRates>>
): number {
    let totalProfit = 0;

    for (const sale of sales) {
        const tx = sale.transaction;
        const txCurrency = tx && isTransactionCurrency(tx.currency) ? tx.currency : "TRY";
        const realizedRevenue = tx
            ? convertTransactionAmount(Number(tx.amount || 0), txCurrency, rates).TRY
            : Number(sale.finalAmount || 0);

        if (realizedRevenue <= 0) continue;

        if (sale.items.length === 0) {
            totalProfit += Math.max(0, realizedRevenue);
            continue;
        }

        const grossItemsTotal = sale.items.reduce(
            (sum, item) => sum + Number(item.unitPrice || 0) * item.quantity,
            0
        );

        for (const item of sale.items) {
            const itemGross = Number(item.unitPrice || 0) * item.quantity;
            const itemRevenue =
                grossItemsTotal > 0
                    ? realizedRevenue * (itemGross / grossItemsTotal)
                    : realizedRevenue / sale.items.length;
            const unitCost = resolveSaleProductCost(item.product);
            const itemCost = unitCost * item.quantity;
            totalProfit += Math.max(0, itemRevenue - itemCost);
        }
    }

    return Math.round(totalProfit * 100) / 100;
}

export async function getDebtDetails() {
    try {
        const shopId = await getShopId();
        const debts = await prisma.debt.findMany({
            where: {
                shopId,
                isPaid: false,
                remainingAmount: { gt: 0 }
            },
            include: {
                customer: {
                    select: {
                        id: true,
                        name: true,
                        phone: true,
                        photo: true,
                        balance: true,
                        balanceUsd: true,
                    }
                },
                sale: {
                    select: {
                        saleNumber: true,
                        items: {
                            select: {
                                quantity: true,
                                unitPrice: true,
                                product: { select: { name: true } }
                            }
                        }
                    }
                }
            },
            orderBy: { createdAt: 'desc' }
        });

        // Group debts by customer
        const customerMap: Record<string, any> = {};

        debts.forEach((debt) => {
            const cust = debt.customer;
            if (!cust) return;

            if (!customerMap[cust.id]) {
                customerMap[cust.id] = {
                    id: cust.id,
                    name: cust.name,
                    phone: cust.phone || "",
                    photo: cust.photo || null,
                    balance: Number(cust.balance || 0),
                    balanceUsd: Number(cust.balanceUsd || 0),
                    totalRemainingTRY: 0,
                    totalRemainingUSD: 0,
                    lastDebtDate: debt.createdAt,
                    debtCount: 0,
                    debts: []
                };
            }

            const remaining = Number(debt.remainingAmount || debt.amount || 0);
            if (debt.currency === "USD") {
                customerMap[cust.id].totalRemainingUSD += remaining;
            } else {
                customerMap[cust.id].totalRemainingTRY += remaining;
            }

            customerMap[cust.id].debtCount += 1;
            customerMap[cust.id].debts.push({
                id: debt.id,
                amount: Number(debt.amount),
                remainingAmount: remaining,
                currency: debt.currency || "TRY",
                notes: debt.notes || debt.description || "",
                createdAt: debt.createdAt,
                dueDate: debt.dueDate,
                saleNumber: debt.sale?.saleNumber,
                items: debt.sale?.items?.map((item: any) => ({
                    productName: item.product?.name || "Ürün",
                    quantity: item.quantity,
                    price: Number(item.unitPrice)
                })) || []
            });

            if (new Date(debt.createdAt) > new Date(customerMap[cust.id].lastDebtDate)) {
                customerMap[cust.id].lastDebtDate = debt.createdAt;
            }
        });

        const list = Object.values(customerMap).sort((a, b) => b.totalRemainingTRY - a.totalRemainingTRY);
        return serializePrisma(list);
    } catch (error) {
        console.error("Error fetching customer debt details:", error);
        return [];
    }
}

export async function getCollectionDetails() {
    try {
        const shopId = await getShopId();
        const today = new Date();
        const transactions = await prisma.transaction.findMany({
            where: {
                shopId,
                type: "INCOME",
                paymentMethod: { not: "DEBT" },
                createdAt: {
                    gte: startOfDay(today),
                    lte: endOfDay(today)
                }
            },
            include: {
                customer: true,
                supplier: true,
                sale: {
                    include: { customer: true }
                },
                financeAccount: true
            },
            orderBy: { createdAt: "desc" }
        });

        return serializePrisma(transactions);
    } catch (error) {
        console.error("Error fetching collection details:", error);
        return [];
    }
}

export async function getDailySalesDetails() {
    try {
        const shopId = await getShopId();
        const today = new Date();
        const transactions = await prisma.transaction.findMany({
            where: {
                shopId,
                type: "INCOME",
                paymentMethod: { not: "DEBT" },
                createdAt: {
                    gte: startOfDay(today),
                    lte: endOfDay(today)
                }
            },
            include: {
                customer: true,
                sale: {
                    include: {
                        items: {
                            include: { product: true }
                        }
                    }
                }
            },
            orderBy: { createdAt: "desc" }
        });

        return serializePrisma(transactions);
    } catch (error) {
        console.error("Error fetching daily sales details:", error);
        return [];
    }
}

export async function getRepairIncomeDetails() {
    try {
        const shopId = await getShopId();
        const today = new Date();
        const tickets = await prisma.serviceTicket.findMany({
            where: {
                shopId,
                status: "DELIVERED",
                deliveredAt: {
                    gte: startOfDay(today),
                    lte: endOfDay(today)
                }
            },
            include: {
                customer: true,
                technician: true
            },
            orderBy: { deliveredAt: "desc" }
        });

        return serializePrisma(tickets);
    } catch (error) {
        console.error("Error fetching repair income details:", error);
        return [];
    }
}

export async function getPendingServicesDetails() {
    try {
        const shopId = await getShopId();
        const tickets = await prisma.serviceTicket.findMany({
            where: {
                shopId,
                status: {
                    in: ["PENDING", "APPROVED", "REPAIRING", "WAITING_PART"]
                }
            },
            include: {
                customer: true,
                technician: true
            },
            orderBy: { createdAt: "asc" }
        });

        return serializePrisma(tickets);
    } catch (error) {
        console.error("Error fetching pending services details:", error);
        return [];
    }
}

export async function getReadyDevicesDetails() {
    try {
        const shopId = await getShopId();
        const tickets = await prisma.serviceTicket.findMany({
            where: {
                shopId,
                status: "READY"
            },
            include: {
                customer: true,
                technician: true
            },
            orderBy: { updatedAt: "desc" }
        });

        return serializePrisma(tickets);
    } catch (error) {
        console.error("Error fetching ready devices details:", error);
        return [];
    }
}

export async function getCriticalStockDetails() {
    try {
        const shopId = await getShopId();
        const products = await prisma.product.findMany({
            where: { shopId },
            include: {
                category: true
            }
        });

        // Filter in JS to ensure cross-table compatibility
        const critical = products.filter(p => p.stock <= p.criticalStock);
        return serializePrisma(critical);
    } catch (error) {
        console.error("Error fetching critical stock details:", error);
        return [];
    }
}

export async function getAccountBalanceDetails() {
    try {
        const shopId = await getShopId();
        const accounts = await prisma.financeAccount.findMany({
            where: { shopId, isActive: true },
            orderBy: { name: 'asc' }
        });
        return serializePrisma(accounts);
    } catch (error) {
        console.error("Error fetching account balance details:", error);
        return [];
    }
}

export async function getCashBalanceMonthlyDetails(params?: { year?: number; month?: number }) {
    try {
        const shopId = await getShopId();
        if (!shopId) return null;

        const now = new Date();
        const year = typeof params?.year === "number" ? params.year : now.getFullYear();
        const month = typeof params?.month === "number" ? params.month : now.getMonth(); // 0-indexed

        const monthStart = startOfMonth(new Date(year, month, 1));
        const monthEnd = endOfMonth(new Date(year, month, 1));
        const isCurrentMonth = year === now.getFullYear() && month === now.getMonth();

        // 1. CASH Accounts (post-reset live balance) & latest reset timestamp
        const [computedAccounts, latestCashReset] = await Promise.all([
            getComputedAccounts(shopId),
            prisma.cashRegisterResetAccount.findFirst({
                where: { shopId, accountType: "CASH" },
                orderBy: { createdAt: "desc" },
                select: { createdAt: true }
            })
        ]);

        const cashAccounts = computedAccounts.filter((a: any) => a.type === "CASH");
        const cashAccountIds = cashAccounts.map((a: any) => a.id);
        const currentCashBalance = cashAccounts.reduce((sum: number, acc: any) => sum + Number(acc.balance || 0), 0);
        const latestResetAt = latestCashReset?.createdAt ? new Date(latestCashReset.createdAt) : null;

        // Kasa işlem filtresi:
        // financeAccountId bu hesaplardan biri olan veya type: "CASH" olan hesaplara bağlı veya paymentMethod === "CASH"
        const cashCondition: any = {
            shopId,
            OR: [
                ...(cashAccountIds.length > 0 ? [{ financeAccountId: { in: cashAccountIds } }] : []),
                { financeAccount: { type: "CASH" } },
                { AND: [{ financeAccountId: null }, { paymentMethod: "CASH" }] }
            ]
        };

        // 2. Son 20 Kasa Kaydı (Güncel ayda sadece son kapanış sonrası aktif hareketler, geçmiş ayda o ayın hareketleri)
        const txDateFilter = isCurrentMonth
            ? (latestResetAt ? { gt: latestResetAt } : { gte: monthStart })
            : { gte: monthStart, lte: monthEnd };

        const last20Transactions = await prisma.transaction.findMany({
            where: {
                ...cashCondition,
                createdAt: txDateFilter,
            },
            include: {
                customer: { select: { id: true, name: true, phone: true } },
                supplier: { select: { id: true, name: true, phone: true } },
                user: { select: { id: true, name: true } },
                financeAccount: { select: { id: true, name: true, type: true } },
                sale: {
                    select: {
                        id: true,
                        saleNumber: true,
                        totalAmount: true,
                        finalAmount: true,
                        items: {
                            select: {
                                id: true,
                                quantity: true,
                                unitPrice: true,
                                totalPrice: true,
                                product: { select: { id: true, name: true, sku: true } }
                            }
                        }
                    }
                }
            },
            orderBy: { createdAt: "desc" },
            take: 20
        });

        // 3. Seçili Ayın Başından Beri Kasaya Giren ve Çıkan Para
        // Güncel ayda son kapanıştan sonraki hareketleri göster (kapanış öncesi arşivlenenler hariç)
        const inflowOutflowStart = isCurrentMonth && latestResetAt && latestResetAt > monthStart
            ? latestResetAt
            : monthStart;

        const [monthInflowAgg, monthOutflowAgg] = await Promise.all([
            prisma.transaction.aggregate({
                where: {
                    ...cashCondition,
                    type: "INCOME",
                    createdAt: isCurrentMonth && latestResetAt && latestResetAt >= monthStart
                        ? { gt: inflowOutflowStart, lte: monthEnd }
                        : { gte: monthStart, lte: monthEnd }
                },
                _sum: { amount: true },
                _count: { _all: true }
            }),
            prisma.transaction.aggregate({
                where: {
                    ...cashCondition,
                    type: "EXPENSE",
                    createdAt: isCurrentMonth && latestResetAt && latestResetAt >= monthStart
                        ? { gt: inflowOutflowStart, lte: monthEnd }
                        : { gte: monthStart, lte: monthEnd }
                },
                _sum: { amount: true },
                _count: { _all: true }
            })
        ]);

        const monthInflow = Number(monthInflowAgg._sum.amount || 0);
        const monthOutflow = Number(monthOutflowAgg._sum.amount || 0);
        const monthInflowCount = monthInflowAgg._count._all;
        const monthOutflowCount = monthOutflowAgg._count._all;

        // 4. Ay Başındaki Kasa Bakiyesi Hesabı (Kapanış sonrası 0'dan başlar):
        const effectivePostStart = latestResetAt && latestResetAt > monthStart ? latestResetAt : monthStart;
        const [postStartInflowAgg, postStartOutflowAgg] = await Promise.all([
            prisma.transaction.aggregate({
                where: {
                    ...cashCondition,
                    type: "INCOME",
                    createdAt: latestResetAt && latestResetAt >= monthStart ? { gt: effectivePostStart } : { gte: effectivePostStart }
                },
                _sum: { amount: true }
            }),
            prisma.transaction.aggregate({
                where: {
                    ...cashCondition,
                    type: "EXPENSE",
                    createdAt: latestResetAt && latestResetAt >= monthStart ? { gt: effectivePostStart } : { gte: effectivePostStart }
                },
                _sum: { amount: true }
            })
        ]);

        const postInflows = Number(postStartInflowAgg._sum.amount || 0);
        const postOutflows = Number(postStartOutflowAgg._sum.amount || 0);
        const openingBalance = Math.round((currentCashBalance - postInflows + postOutflows) * 100) / 100;

        // 5. Son 20 Kaydın Giriş ve Çıkış Ayrımları & Toplamları
        const last20Inflows = last20Transactions.filter(t => t.type === "INCOME");
        const last20Outflows = last20Transactions.filter(t => t.type === "EXPENSE");
        const last20InflowTotal = last20Inflows.reduce((sum, t) => sum + Number(t.amount || 0), 0);
        const last20OutflowTotal = last20Outflows.reduce((sum, t) => sum + Number(t.amount || 0), 0);

        // 6. Seçili Ayın Net Kârı (Satış Kârı + Teslim Edilen Servis Kârı)
        const [monthSalesForProfit, monthDeliveredServices, rates] = await Promise.all([
            prisma.sale.findMany({
                where: {
                    shopId,
                    createdAt: { gte: monthStart, lte: monthEnd },
                    finalAmount: { gt: 0 },
                },
                select: {
                    finalAmount: true,
                    transaction: { select: { amount: true, currency: true } },
                    items: {
                        select: {
                            quantity: true,
                            unitPrice: true,
                            product: {
                                select: {
                                    name: true,
                                    buyPrice: true,
                                    category: { select: { name: true } },
                                },
                            },
                        },
                    },
                },
            }),
            prisma.serviceTicket.findMany({
                where: {
                    shopId,
                    status: "DELIVERED",
                    deliveredAt: { gte: monthStart, lte: monthEnd },
                },
                select: {
                    estimatedCost: true,
                    actualCost: true,
                    overhead: true,
                    usedParts: { select: { quantity: true, unitPrice: true, costPrice: true } },
                },
            }),
            getExchangeRates(shopId),
        ]);

        const monthSalesProfit = calculateMonthSalesProfit(monthSalesForProfit, rates);
        const monthServiceProfit = calculateServiceProfitAnalytics(monthDeliveredServices).netProfit;
        const monthNetProfit = Math.round((monthSalesProfit + monthServiceProfit) * 100) / 100;

        return serializePrisma({
            year,
            month,
            monthLabel: format(monthStart, "MMMM yyyy", { locale: tr }),
            currentCashBalance,
            openingBalance,
            monthInflow,
            monthOutflow,
            monthInflowCount,
            monthOutflowCount,
            netMonthCashflow: monthInflow - monthOutflow,
            monthNetProfit,
            monthSalesProfit,
            monthServiceProfit,
            cashAccounts,
            last20Transactions,
            last20Inflows,
            last20Outflows,
            last20InflowTotal,
            last20OutflowTotal,
            last20Net: last20InflowTotal - last20OutflowTotal
        });
    } catch (error) {
        console.error("Error in getCashBalanceMonthlyDetails:", error);
        return null;
    }
}

