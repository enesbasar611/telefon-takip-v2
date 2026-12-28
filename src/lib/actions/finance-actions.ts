"use server";
import prisma from "@/lib/prisma";
import { serializePrisma } from "@/lib/utils";
import { revalidatePath, revalidateTag } from "next/cache";
import { format, isAfter, startOfDay } from "date-fns";
import { tr } from "date-fns/locale";
import { getShopId, getUserId } from "@/lib/auth";
import { transactionSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/rate-limit";
import { buildTransactionSearchWhere } from "@/lib/finance/transaction-search";
import { z } from "zod";
import { getExchangeRates } from "@/lib/actions/currency-actions";
import { recordAuditLog } from "./audit-actions";
import { convertTransactionAmount, type TransactionCurrency } from "@/lib/finance/transaction-currency";

function toSupportedCurrency(value?: string | null): TransactionCurrency {
  return value === "USD" || value === "EUR" ? value : "TRY";
}

function getFinanceProductCostTRY(productName?: string | null, categoryName?: string | null, rawBuyPrice?: any): number {
  const numBuyPrice = rawBuyPrice ? Number(rawBuyPrice) : 0;
  if (numBuyPrice <= 0) return 0;
  const lowerName = (productName || "").trim().toLowerCase();
  const lowerCat = (categoryName || "").trim().toLowerCase();
  if (
    lowerName.includes("yazılım") ||
    lowerName.includes("yazilim") ||
    lowerName.includes("repair") ||
    lowerName.includes("cihaz kârı") ||
    lowerName.includes("cihaz kari") ||
    lowerName.includes("işçilik") ||
    lowerName.includes("iscilik") ||
    lowerName.includes("servis") ||
    lowerName.includes("hizmet") ||
    lowerCat.includes("hizmet") ||
    lowerCat.includes("servis")
  ) {
    return 0;
  }
  return numBuyPrice;
}

function computeSaleRevenueAndProfitTRY(
  sale: {
    finalAmount?: any;
    transaction?: { amount?: any; currency?: string | null } | null;
    items?: {
      quantity?: any;
      unitPrice?: any;
      product?: {
        name?: string | null;
        buyPrice?: any;
        category?: { name?: string | null } | null;
      } | null;
    }[];
  },
  rates: { usd: number; eur: number }
): { revenueTRY: number; profitTRY: number } {
  const saleCurrency = toSupportedCurrency(sale.transaction?.currency);
  const revenueTRY = convertTransactionAmount(
    Number(sale.transaction?.amount ?? sale.finalAmount ?? 0),
    saleCurrency,
    rates
  ).TRY;
  if (revenueTRY <= 0 || !sale.items || sale.items.length === 0) {
    return { revenueTRY: Math.max(0, revenueTRY), profitTRY: 0 };
  }

  const rawItemsSum = sale.items.reduce((sum, item) => {
    const up = convertTransactionAmount(Number(item.unitPrice || 0), saleCurrency, rates).TRY;
    return sum + up * Number(item.quantity || 1);
  }, 0);

  const isPlaceholderPricing = rawItemsSum > 0 && revenueTRY > 0 && rawItemsSum < revenueTRY * 0.5;
  let profitTRY = 0;

  for (const item of sale.items) {
    const productName = item.product?.name || "Bilinmeyen Ürün";
    const categoryName = item.product?.category?.name || "Kategorisiz";
    const quantity = Number(item.quantity || 1);

    let itemRevenue = 0;
    if (isPlaceholderPricing) {
      const itemShare = rawItemsSum > 0 ? ((Number(item.unitPrice || 0) * quantity) / rawItemsSum) : (1 / sale.items.length);
      itemRevenue = revenueTRY * itemShare;
    } else if (rawItemsSum > 0 && Math.abs(rawItemsSum - revenueTRY) > 0.01) {
      const rawItemTotal = convertTransactionAmount(Number(item.unitPrice || 0), saleCurrency, rates).TRY * quantity;
      itemRevenue = (rawItemTotal / rawItemsSum) * revenueTRY;
    } else {
      itemRevenue = convertTransactionAmount(Number(item.unitPrice || 0), saleCurrency, rates).TRY * quantity;
    }

    const unitCost = getFinanceProductCostTRY(productName, categoryName, item.product?.buyPrice);
    const itemCost = unitCost * quantity;
    profitTRY += Math.max(0, itemRevenue - itemCost);
  }

  return { revenueTRY, profitTRY };
}

async function convertToTry(amount: number, currency: string | undefined | null, shopId: string) {
  const rates = await getExchangeRates(shopId);
  return convertTransactionAmount(Number(amount) || 0, toSupportedCurrency(currency), rates).TRY;
}

export async function getTransactions(options: {
  accountId?: string;
  dailySessionId?: string;
  monthKey?: string;
  page?: number;
  pageSize?: number;
  search?: string;
} = {}) {
  const { accountId, dailySessionId, monthKey, page = 1, pageSize = 50, search } = options;
  const skip = (page - 1) * pageSize;

  let createdAtFilter: { gte: Date; lte: Date } | undefined;
  const hasSearch = Boolean(search && search.trim().length > 0);
  if (!hasSearch && monthKey && /^\d{4}-\d{2}$/.test(monthKey)) {
    const [y, m] = monthKey.split("-").map(Number);
    createdAtFilter = {
      gte: new Date(y, m - 1, 1, 0, 0, 0, 0),
      lte: new Date(y, m, 0, 23, 59, 59, 999),
    };
  }

  try {
    const shopId = await getShopId();
    const transactions = await prisma.transaction.findMany({
      where: {
        shopId,
        ...(accountId ? { financeAccountId: accountId } : {}),
        ...(dailySessionId ? { dailySessionId } : {}),
        ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
        ...buildTransactionSearchWhere(search),
      },
      include: {
        user: true,
        sale: true,
        financeAccount: true,
        dailySession: true,
        customer: true,
        supplier: true
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize
    });

    // If runningBalance is null for any transaction, compute it from account balances.
    const hasNulls = transactions.some(t => t.runningBalance === null);
    if (hasNulls) {
      // Collect current account balances (after all transactions)
      const accountBalances: Record<string, number> = {};
      for (const t of transactions) {
        if (t.financeAccountId && !(t.financeAccountId in accountBalances)) {
          accountBalances[t.financeAccountId] = Number(t.financeAccount?.balance ?? 0);
        }
      }

      // Undo all shown transactions to find balance BEFORE oldest shown transaction
      const perAccountRunning: Record<string, number> = {};
      for (const accId in accountBalances) {
        let balance = accountBalances[accId];
        for (const t of transactions) {
          if (t.financeAccountId === accId) {
            if (t.type === 'INCOME') balance -= Number(t.amount);
            else balance += Number(t.amount);
          }
        }
        perAccountRunning[accId] = balance;
      }

      // Walk oldest-first, apply each transaction and record post-balance
      const withBalance: (typeof transactions[0] & { runningBalance: number })[] = [];
      for (const t of [...transactions].reverse()) {
        const accId = t.financeAccountId ?? '__none__';
        const prev = perAccountRunning[accId] ?? 0;
        const amount = Number(t.amount);
        const after = t.type === 'INCOME' ? prev + amount : prev - amount;
        perAccountRunning[accId] = after;
        withBalance.push({ ...t, runningBalance: after } as any);
      }
      // Re-reverse to newest-first
      return serializePrisma(withBalance.reverse());
    }

    return serializePrisma(transactions);
  } catch (error) {
    console.error("Error fetching transactions:", error);
    return [];
  }
}

export async function getComputedAccounts(shopId: string, options?: { includeInactive?: boolean }) {
  const [accounts, accountTransactions, resetAccounts, rates] = await Promise.all([
    prisma.financeAccount.findMany({
      where: { shopId, ...(options?.includeInactive ? {} : { isActive: true }) },
      orderBy: { createdAt: "asc" }
    }),
    prisma.transaction.findMany({
      where: { shopId, financeAccountId: { not: null } },
      select: { amount: true, currency: true, type: true, createdAt: true, financeAccountId: true },
      orderBy: { createdAt: "asc" }
    }),
    prisma.cashRegisterResetAccount.findMany({
      where: { shopId },
      select: { accountId: true, createdAt: true },
      orderBy: { createdAt: "desc" }
    }),
    getExchangeRates(shopId)
  ]);

  const latestResetByAccount = new Map<string, Date>();
  for (const resetAccount of resetAccounts) {
    if (!latestResetByAccount.has(resetAccount.accountId)) {
      latestResetByAccount.set(resetAccount.accountId, resetAccount.createdAt);
    }
  }

  const computedBalanceByAccount = new Map<string, number>();
  const transactionCountByAccount = new Map<string, number>();
  for (const tx of accountTransactions) {
    if (!tx.financeAccountId) continue;
    const resetAt = latestResetByAccount.get(tx.financeAccountId);
    if (resetAt && tx.createdAt <= resetAt) continue;
    const account = accounts.find((a) => a.id === tx.financeAccountId);
    if (!account) continue;

    const accountCurrency = toSupportedCurrency(account.currency || "TRY");
    const txCurrency = toSupportedCurrency(tx.currency || "TRY");
    let impactAmount = Number(tx.amount || 0);

    // İşlem para birimi hesap para biriminden farklıysa doğru para birimine dönüştür
    if (txCurrency !== accountCurrency) {
      const converted = convertTransactionAmount(impactAmount, txCurrency, rates);
      impactAmount = accountCurrency === "USD" ? converted.USD : accountCurrency === "EUR" ? converted.EUR : converted.TRY;
    }

    const impact = account.type === "CREDIT_CARD"
      ? (tx.type === "INCOME" ? -impactAmount : impactAmount)
      : (tx.type === "INCOME" ? impactAmount : -impactAmount);
    computedBalanceByAccount.set(tx.financeAccountId, (computedBalanceByAccount.get(tx.financeAccountId) || 0) + impact);
    transactionCountByAccount.set(tx.financeAccountId, (transactionCountByAccount.get(tx.financeAccountId) || 0) + 1);
  }

  return accounts.map((account) => {
    const hasComputedBalance = transactionCountByAccount.has(account.id) || latestResetByAccount.has(account.id);
    const balance = hasComputedBalance ? (computedBalanceByAccount.get(account.id) || 0) : Number(account.balance || 0);
    const limit = Number(account.limit || 0);
    return {
      ...account,
      balance,
      availableBalance: account.type === "CREDIT_CARD" ? limit - balance : balance,
    };
  });
}

export async function getAccounts() {
  try {
    const shopId = await getShopId();
    if (!shopId) {
      console.error("[getAccounts] No shopId found for current session");
      return [];
    }

    const computedAccounts = await getComputedAccounts(shopId, { includeInactive: false });

    return serializePrisma(computedAccounts);
  } catch (error) {
    console.error("[getAccounts] Error:", error);
    return [];
  }
}

export async function createAccount(data: {
  name: string;
  type: "CASH" | "BANK" | "POS" | "CREDIT_CARD";
  currency?: "TRY" | "USD" | "EUR";
  initialBalance?: number;
  limit?: number;
  billingDay?: number;
}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };
    const currency = toSupportedCurrency(data.currency);
    const initialBalanceTry = await convertToTry(data.initialBalance || 0, currency, shopId);
    const limitTry = data.limit !== undefined ? await convertToTry(data.limit, currency, shopId) : undefined;

    const account = await prisma.financeAccount.create({
      data: {
        name: data.name,
        type: data.type,
        currency,
        balance: initialBalanceTry,
        initialBalance: initialBalanceTry,
        availableBalance: data.type === "CREDIT_CARD" ? (limitTry || 0) - initialBalanceTry : initialBalanceTry,
        limit: limitTry,
        billingDay: data.billingDay,
        isDefault: false,
        shopId
      }
    });

    if (data.initialBalance && data.initialBalance > 0) {
      await prisma.transaction.create({
        data: {
          type: "INCOME",
          amount: data.initialBalance,
          currency,
          description: "Açılış Bakiyesi",
          paymentMethod: data.type === 'CASH' ? 'CASH' : 'TRANSFER',
          financeAccountId: account.id,
          userId,
          shopId,
          category: "AÇILIŞ",
          runningBalance: initialBalanceTry
        }
      });
    }

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true, account: serializePrisma(account) };
  } catch (error) {
    console.error("Account creation error:", error);
    return { success: false, error: "Hesap oluşturulamadı." };
  }
}


function parseTransactionDate(dateStr?: string | null): Date {
  if (!dateStr || !dateStr.trim()) return new Date();

  const cleanStr = dateStr.trim();

  // If datetime string with T or space (e.g. 2026-11-16T14:30 or 2026-11-16 14:30)
  if (cleanStr.includes("T") || cleanStr.includes(" ")) {
    const parsed = new Date(cleanStr);
    if (!isNaN(parsed.getTime())) return parsed;
  }

  // If YYYY-MM-DD only
  const parts = cleanStr.split("-").map(Number);
  if (parts.length === 3 && !parts.some(isNaN)) {
    const [year, month, day] = parts;
    const now = new Date();
    const isToday = now.getFullYear() === year && now.getMonth() === month - 1 && now.getDate() === day;
    if (isToday) return now;
    // For past date without time: preserve current local hour/min/sec instead of UTC 00:00 (which turns to 03:00 in Turkey)
    return new Date(year, month - 1, day, now.getHours(), now.getMinutes(), now.getSeconds());
  }

  const fallback = new Date(cleanStr);
  return isNaN(fallback.getTime()) ? new Date() : fallback;
}

export async function createManualTransaction(rawData: z.infer<typeof transactionSchema>) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    // Rate limit: 50 transactions per minute
    await checkRateLimit(`createManualTransaction:${userId}`, 50);

    const data = transactionSchema.parse(rawData);

    // Title case formatting for description and category
    const toTitleCase = (str: string) => {
      return str.split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
    };

    if (data.description) data.description = toTitleCase(data.description);
    if (data.category) data.category = toTitleCase(data.category);

    // Get active session if any
    const activeSession = await prisma.dailySession.findFirst({
      where: { status: "OPEN", shopId }
    });

    // Route for payment method if no accountId specified
    let targetAccountId = data.accountId;
    if (!targetAccountId) {
      const type = data.paymentMethod === "CASH" ? "CASH" : data.paymentMethod === "CARD" ? "POS" : "BANK";
      const account = await getOrCreateAccountByType(type as any);
      targetAccountId = account.id;
    }

    const targetCreatedAt = parseTransactionDate(data.date);
    const txDate = startOfDay(targetCreatedAt);
    const today = startOfDay(new Date());

    if (isAfter(txDate, today)) {
      // Future date detected! Forward to agenda instead.
      const agendaType = data.type === "INCOME" ? "COLLECTION" : "PAYMENT";
      await prisma.agendaEvent.create({
        data: {
          title: data.description,
          type: agendaType,
          date: txDate,
          amount: data.amount,
          category: data.category || "Finans Planlaması",
          shopId
        }
      });
      revalidatePath("/ajanda");
      return { success: true, isFuture: true, message: "İleri tarihli işlem, Randevu Merkezi'ne eklendi." };
    }

    const transaction = await prisma.$transaction(async (tx) => {
      // 1. Get the account to update its balance and calculate running balance
      const account = await tx.financeAccount.findUnique({
        where: { id: targetAccountId! }
      });

      if (!account) throw new Error("Hesap bulunamadı.");

      const oldBalance = Number(account.balance);
      const rates = await getExchangeRates(shopId);
      const tryAmount = convertTransactionAmount(data.amount, data.currency as any, rates).TRY;

      let newBalance: number;

      if (account.type === "CREDIT_CARD") {
        // For credit cards, 'balance' in DB represents the used amount (debt)
        // INCOME means paying the card (decreasing debt)
        // EXPENSE means spending (increasing debt)
        newBalance = data.type === 'INCOME' ? oldBalance - tryAmount : oldBalance + tryAmount;

        // VALIDATION: Prevent exceeding limit
        const limit = account.limit ? Number(account.limit) : 0;
        if (data.type === 'EXPENSE' && newBalance > limit) {
          throw new Error("Kart limiti yetersiz! Bu islem yapilamaz.");
        }
      } else {
        // For CASH, BANK, POS, 'balance' represents available money (negative values represent expense deficit paid first by future income)
        newBalance = data.type === 'INCOME' ? oldBalance + tryAmount : oldBalance - tryAmount;
      }

      // 2. Calculate New Available Balance
      let newAvailableBalance = account.availableBalance ? Number(account.availableBalance) : null;
      if (account.type === "CREDIT_CARD") {
        const limit = account.limit ? Number(account.limit) : 0;
        newAvailableBalance = limit - newBalance;
      } else {
        newAvailableBalance = newBalance;
      }


      const t = await tx.transaction.create({
        data: {
          type: data.type,
          amount: data.amount,
          currency: data.currency || "TRY",
          description: data.description,
          paymentMethod: data.paymentMethod,
          financeAccountId: targetAccountId,
          category: data.category,
          dailySessionId: activeSession?.id,
          userId,
          shopId,
          createdAt: targetCreatedAt,
          runningBalance: newBalance,
          attachments: {
            create: data.attachments?.map(att => ({
              url: att.url,
              filename: att.filename,
              fileType: att.fileType,
              fileSize: att.fileSize,
              shopId
            }))
          }
        }
      });

      // Update account balance
      await tx.financeAccount.update({
        where: { id: targetAccountId! },
        data: {
          balance: newBalance,
          availableBalance: newAvailableBalance
        }
      });

      // IMPORTANT: If this is a historical transaction (past date), 
      // we MUST update the runningBalance of ALL subsequent transactions for this account.
      const balanceImpact = account.type === "CREDIT_CARD"
        ? (data.type === 'INCOME' ? -tryAmount : tryAmount)
        : (data.type === 'INCOME' ? tryAmount : -tryAmount);

      await tx.transaction.updateMany({
        where: {
          financeAccountId: targetAccountId,
          createdAt: { gt: t.createdAt },
          shopId,
          id: { not: t.id }
        },
        data: {
          runningBalance: { increment: balanceImpact }
        }
      });

      // Tedarikçi entegrasyonu (Tedarikçiye Ödeme veya Borç Girişi)
      if (data.supplierId) {
        const supplier = await tx.supplier.findUnique({
          where: { id: data.supplierId, shopId },
          include: {
            purchases: {
              where: { paymentStatus: { in: ["UNPAID", "PARTIAL"] } },
              orderBy: { createdAt: "asc" }
            }
          }
        });

        if (supplier) {
          const supplierAction = data.supplierAction || (data.type === "EXPENSE" ? "PAYMENT" : "ADD_DEBT");

          if (supplierAction === "PAYMENT") {
            // Borç Ödeme: Tedarikçi bakiyesinden düşülür
            const unpaidOrdersSum = (supplier.purchases || []).reduce(
              (sum: number, p: any) => sum + Math.max(0, Number(p.remainingAmount || 0)),
              0
            );
            const currentBal = (supplier.purchases && supplier.purchases.length > 0) ? unpaidOrdersSum : Number(supplier.balance || 0);
            const newSupplierBal = Math.max(0, Math.round((currentBal - tryAmount) * 100) / 100);

            await tx.supplier.update({
              where: { id: supplier.id },
              data: { balance: newSupplierBal }
            });

            await tx.supplierTransaction.create({
              data: {
                supplierId: supplier.id,
                amount: tryAmount,
                type: "EXPENSE",
                description: `[Kasa Ödemesi] ${data.description || "Tedarikçiye Kasa Borç Ödemesi"}`,
                date: targetCreatedAt,
                shopId
              }
            });

            // FIFO ile bekleyen siparişlerin kalan borcunu kapat
            let remainingToApply = tryAmount;
            for (const order of supplier.purchases) {
              if (remainingToApply <= 0) break;
              const orderRemaining = Number(order.remainingAmount || 0);
              const applyAmount = Math.min(remainingToApply, orderRemaining);
              const newRemaining = Math.max(0, Math.round((orderRemaining - applyAmount) * 100) / 100);

              await tx.purchaseOrder.update({
                where: { id: order.id },
                data: {
                  remainingAmount: newRemaining,
                  paymentStatus: newRemaining === 0 ? "PAID" : "PARTIAL"
                }
              });
              remainingToApply -= applyAmount;
            }
          } else if (supplierAction === "ADD_DEBT") {
            // Tedarikçiye Borç Ekleme (Borç Tahakkuku / Alım Borcu)
            const unpaidOrdersSum = (supplier.purchases || []).reduce(
              (sum: number, p: any) => sum + Math.max(0, Number(p.remainingAmount || 0)),
              0
            );
            const currentBal = (supplier.purchases && supplier.purchases.length > 0) ? unpaidOrdersSum : Number(supplier.balance || 0);
            const newSupplierBal = Math.round((currentBal + tryAmount) * 100) / 100;

            await tx.supplier.update({
              where: { id: supplier.id },
              data: {
                balance: newSupplierBal,
                totalShopping: { increment: tryAmount }
              }
            });

            // FIFO ve borç takibi için PurchaseOrder kaydı oluştur
            const orderNo = `BORC-${format(targetCreatedAt, "yyyyMMdd")}-${Math.floor(1000 + Math.random() * 9000)}`;
            const po = await tx.purchaseOrder.create({
              data: {
                orderNo,
                supplierId: supplier.id,
                totalAmount: tryAmount,
                netAmount: tryAmount,
                remainingAmount: tryAmount,
                paymentStatus: "UNPAID",
                status: "COMPLETED",
                description: data.description || "Kasa Ekstra Borç Girişi",
                shopId,
                createdAt: targetCreatedAt,
              }
            });

            await tx.supplierTransaction.create({
              data: {
                supplierId: supplier.id,
                purchaseOrderId: po.id,
                amount: tryAmount,
                type: "INCOME",
                description: `[Kasa Borç Girişi] ${data.description || "Tedarikçiye Ekstra Borç Kaydı"}`,
                date: targetCreatedAt,
                shopId
              }
            });
          }
        }
      }

      return t;
    });

    revalidatePath("/tedarikciler");
    revalidatePath("/satis/kasa");
    revalidatePath("/");
    revalidatePath("/dashboard");
    revalidatePath("/satis");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true, transaction: serializePrisma(transaction) };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { success: false, error: error.errors[0].message };
    }
    console.error("Manual transaction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "İşlem kaydedilemedi." };
  }
}

export async function updateManualTransaction(
  id: string,
  rawData: Partial<z.infer<typeof transactionSchema>> & {
    newAttachments?: any[];
    removedAttachmentIds?: string[];
  }
) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    // Rate limit: 50 updates per minute
    await checkRateLimit(`updateManualTransaction:${userId}`, 50);

    const { newAttachments, removedAttachmentIds, ...otherData } = rawData;
    const data = transactionSchema.partial().parse(otherData);

    const oldTx = await prisma.transaction.findUnique({
      where: { id, shopId },
      select: {
        id: true,
        amount: true,
        type: true,
        financeAccountId: true,
        createdAt: true,
        attachments: { select: { id: true, url: true, filename: true } }
      }
    });

    if (!oldTx) return { success: false, error: "İşlem bulunamadı." };

    const transaction = await prisma.$transaction(async (tx) => {
      // 1. Delete removed attachments if IDs provided
      if (removedAttachmentIds && removedAttachmentIds.length > 0) {
        await tx.attachment.deleteMany({
          where: {
            id: { in: removedAttachmentIds },
            shopId
          }
        });
      }

      // 2. Create new attachments if provided
      const attachmentData = newAttachments?.map(att => ({
        url: att.url,
        filename: att.filename,
        fileType: att.fileType,
        fileSize: att.fileSize,
        shopId
      })) || [];

      // 3. Update the transaction
      const t = await tx.transaction.update({
        where: { id },
        data: {
          type: data.type,
          amount: data.amount,
          currency: data.currency,
          description: data.description,
          paymentMethod: data.paymentMethod,
          financeAccountId: data.accountId,
          category: data.category,
          createdAt: data.date ? parseTransactionDate(data.date) : oldTx.createdAt,
          attachments: attachmentData.length > 0 ? {
            create: attachmentData
          } : undefined
        }
      });

      // 4. Adjust account balances and running balances
      if (oldTx.financeAccountId !== data.accountId || Number(oldTx.amount) !== data.amount || oldTx.type !== data.type) {
        // Reverse old transaction
        if (oldTx.financeAccountId) {
          const oldAccount = await tx.financeAccount.findUnique({ where: { id: oldTx.financeAccountId } });
          if (oldAccount) {
            const reversedBalance = oldTx.type === 'INCOME' ? Number(oldAccount.balance) - Number(oldTx.amount) : Number(oldAccount.balance) + Number(oldTx.amount);
            await tx.financeAccount.update({
              where: { id: oldTx.financeAccountId },
              data: {
                balance: reversedBalance,
                availableBalance: oldAccount.type === 'CREDIT_CARD' ? reversedBalance : oldAccount.availableBalance
              }
            });
          }
        }

        // Apply new transaction
        const targetAccountId = data.accountId || oldTx.financeAccountId;
        if (targetAccountId) {
          const targetAccount = await tx.financeAccount.findUnique({ where: { id: targetAccountId } });
          if (targetAccount) {
            const newBalance = (data.type || oldTx.type) === 'INCOME'
              ? Number(targetAccount.balance) + (data.amount || Number(oldTx.amount))
              : Number(targetAccount.balance) - (data.amount || Number(oldTx.amount));

            await tx.financeAccount.update({
              where: { id: targetAccountId },
              data: {
                balance: newBalance,
                availableBalance: targetAccount.type === 'CREDIT_CARD' ? newBalance : targetAccount.availableBalance
              }
            });

            // Update transaction with new running balance
            await tx.transaction.update({
              where: { id: t.id },
              data: { runningBalance: newBalance }
            });

            // IMPORTANT: Since balance changed, we MUST recalculate ALL subsequent transactions' running balances
            // A simple way is to find the net change and updateMany.
            // But if it was moved between accounts, it's more complex.
            // For now, let's just trigger a full account-level re-sync for all transactions after the edited one if we are serious.
            // Or simple: If account stayed the same, just apply the delta.
            if (oldTx.financeAccountId === targetAccountId) {
              const oldImpact = oldTx.type === 'INCOME' ? Number(oldTx.amount) : -Number(oldTx.amount);
              const newImpact = (data.type || oldTx.type) === 'INCOME' ? (data.amount || Number(oldTx.amount)) : -(data.amount || Number(oldTx.amount));
              const delta = newImpact - oldImpact;

              if (delta !== 0) {
                await tx.transaction.updateMany({
                  where: {
                    financeAccountId: targetAccountId,
                    createdAt: { gt: t.createdAt },
                    shopId,
                    id: { not: t.id }
                  },
                  data: { runningBalance: { increment: delta } }
                });
              }
            } else {
              // Account changed. This is trickier. 
              // We'd need to update subseq rows in OLD account (subtract old impact)
              // and subseq rows in NEW account (add new impact).
              const oldImpact = oldTx.type === 'INCOME' ? Number(oldTx.amount) : -Number(oldTx.amount);
              if (oldTx.financeAccountId) {
                await tx.transaction.updateMany({
                  where: { financeAccountId: oldTx.financeAccountId, createdAt: { gt: oldTx.createdAt }, shopId },
                  data: { runningBalance: { decrement: oldImpact } }
                });
              }
              const newImpact = (data.type || oldTx.type) === 'INCOME' ? (data.amount || Number(oldTx.amount)) : -(data.amount || Number(oldTx.amount));
              await tx.transaction.updateMany({
                where: { financeAccountId: targetAccountId, createdAt: { gt: t.createdAt }, shopId, id: { not: t.id } },
                data: { runningBalance: { increment: newImpact } }
              });
            }
          }
        }
      }

      return t;
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true, transaction: serializePrisma(transaction) };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { success: false, error: error.errors[0].message };
    }
    console.error("Update transaction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "İşlem güncellenemedi." };
  }
}

export async function deleteAttachment(id: string) {
  try {
    const shopId = await getShopId();
    await prisma.attachment.delete({
      where: { id, shopId }
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: "Dosya silinemedi." };
  }
}

// getOrCreateDevUser removed - using auth() helpers instead.

/**
 * Returns the default "Kasa" (cash register) account.
 * Creates one automatically if it doesn't exist yet.
 */
export async function getOrCreateKasaAccount(providedShopId?: string) {
  return getOrCreateAccountByType("CASH", providedShopId);
}

export async function getOrCreateAccountByType(type: "CASH" | "BANK" | "POS" | "CREDIT_CARD", providedShopId?: string) {
  const shopId = providedShopId || await getShopId();
  const nameMap = {
    CASH: "Merkez Kasa",
    BANK: "Banka Hesabı",
    POS: "POS Hesabı",
    CREDIT_CARD: "Kredi Kartı"
  };

  // 1. Try to find the account by type
  let account = await prisma.financeAccount.findFirst({
    where: { type, shopId, isActive: true },
    orderBy: { isDefault: "desc" }
  });

  if (account) return account;

  // 2. Fallback: try by name if it exists but type is different (rare case)
  const fallbackName = nameMap[type];
  account = await prisma.financeAccount.findFirst({
    where: { name: { contains: fallbackName }, shopId }
  });

  if (account) {
    return await prisma.financeAccount.update({
      where: { id: account.id },
      data: { type, isDefault: type === "CASH" }
    });
  }

  // 3. Create it fresh
  return await prisma.financeAccount.create({
    data: {
      name: fallbackName,
      type,
      balance: 0,
      isDefault: type === "CASH",
      shopId
    }
  });
}

export async function updateAccount(id: string, data: {
  name: string;
  type: "CASH" | "BANK" | "POS" | "CREDIT_CARD";
  currency?: "TRY" | "USD" | "EUR";
  balance?: number;
  limit?: number;
  billingDay?: number;
}) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    // Get current account to calculate available balance if needed
    const current = await prisma.financeAccount.findUnique({
      where: { id, shopId }
    });
    if (!current) throw new Error("Hesap bulunamadı.");

    const currency = toSupportedCurrency(data.currency || (current as any).currency || "TRY");
    const newLimit = data.limit !== undefined ? await convertToTry(data.limit, currency, shopId) : Number(current.limit || 0);
    const newBalance = data.balance !== undefined ? await convertToTry(data.balance, currency, shopId) : Number(current.balance);
    const newType = data.type ?? current.type;

    const account = await prisma.financeAccount.update({
      where: { id, shopId },
      data: {
        name: data.name,
        type: newType,
        currency,
        balance: newBalance,
        limit: newLimit,
        billingDay: data.billingDay ?? current.billingDay,
        availableBalance: newType === "CREDIT_CARD" ? newLimit - newBalance : newBalance
      }
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true, account: serializePrisma(account) };
  } catch (error) {
    console.error("Account update error:", error);
    return { success: false, error: "Hesap güncellenemedi." };
  }
}

export async function resetCashRegisters(data: {
  title?: string;
  notes?: string;
  periodType?: "DAY" | "WEEK" | "MONTH" | "MANUAL";
  accountIds?: string[];
} = {}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    const rates = await getExchangeRates(shopId);
    const accounts = await prisma.financeAccount.findMany({
      where: {
        shopId,
        isActive: true,
        ...(data.accountIds?.length ? { id: { in: data.accountIds } } : {})
      },
      orderBy: { createdAt: "asc" }
    });

    if (accounts.length === 0) {
      return { success: false, error: "Sıfırlanacak aktif hesap bulunamadı." };
    }

    const totalBalance = accounts.reduce((sum, account) => sum + Number(account.balance || 0), 0);
    const totalBalanceUsd = convertTransactionAmount(totalBalance, "TRY", rates).USD;
    const title = data.title?.trim() || `${format(new Date(), "dd MMM yyyy", { locale: tr })} Kasa Sıfırlama`;

    const reset = await prisma.$transaction(async (tx) => {
      const created = await tx.cashRegisterReset.create({
        data: {
          title,
          notes: data.notes,
          periodType: data.periodType || "MANUAL",
          totalBalance,
          totalBalanceUsd,
          shopId,
          userId,
          accounts: {
            create: accounts.map((account) => ({
              accountId: account.id,
              accountName: account.name,
              accountType: account.type,
              accountCurrency: account.currency || "TRY",
              closingBalance: account.balance,
              closingBalanceUsd: convertTransactionAmount(Number(account.balance || 0), "TRY", rates).USD,
              shopId,
            }))
          }
        },
        include: { accounts: true }
      });

      await tx.financeAccount.updateMany({
        where: { shopId, isActive: true, id: { in: accounts.map((account) => account.id) } },
        data: { balance: 0, availableBalance: 0 }
      });

      return created;
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);

    await recordAuditLog({
      action: "UPDATE",
      entityType: "FINANCE",
      entityId: reset.id,
      entityName: title,
      message: `${accounts.length} finans hesabı sıfırlandı ve dönem bakiyesi arşivlendi.`,
      details: { accountCount: accounts.length, totalBalance, totalBalanceUsd }
    });

    return { success: true, reset: serializePrisma(reset) };
  } catch (error) {
    console.error("resetCashRegisters error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Kasalar sıfırlanamadı." };
  }
}

export async function autoCloseMonth(data: {
  year: number;
  month: number; // 1 - 12
  notes?: string;
  resetLiveAccounts?: boolean;
}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    const year = Number(data.year);
    const month = Number(data.month);
    if (!year || !month || month < 1 || month > 12) {
      return { success: false, error: "Geçersiz yıl veya ay seçildi." };
    }

    const monthNames = [
      "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
      "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"
    ];
    const monthName = monthNames[month - 1];
    const monthStart = new Date(year, month - 1, 1, 0, 0, 0, 0);
    const monthEnd = new Date(year, month, 0, 23, 59, 59, 999);

    const rates = await getExchangeRates(shopId);

    // 1. Fetch active accounts
    const accounts = await prisma.financeAccount.findMany({
      where: { shopId, isActive: true },
      orderBy: { createdAt: "asc" }
    });

    if (accounts.length === 0) {
      return { success: false, error: "Dükkana ait aktif hesap bulunamadı." };
    }

    // 2. Fetch sales and transactions in this month range
    const [monthSales, monthTransactions] = await Promise.all([
      prisma.sale.findMany({
        where: {
          shopId,
          createdAt: { gte: monthStart, lte: monthEnd },
          finalAmount: { gt: 0 }
        },
        select: {
          finalAmount: true,
          totalAmount: true,
          paymentMethod: true,
          transaction: { select: { amount: true, currency: true } },
          items: {
            select: {
              quantity: true,
              unitPrice: true,
              product: {
                select: {
                  name: true,
                  buyPrice: true,
                  category: { select: { name: true } }
                }
              }
            }
          }
        }
      }),
      prisma.transaction.findMany({
        where: {
          shopId,
          createdAt: { gte: monthStart, lte: monthEnd }
        },
        select: {
          amount: true,
          currency: true,
          type: true,
          financeAccountId: true,
          paymentMethod: true,
          description: true
        }
      })
    ]);

    // Calculate monthly statistics
    let totalSales = 0;
    let totalSalesProfit = 0;
    for (const s of monthSales) {
      const { revenueTRY, profitTRY } = computeSaleRevenueAndProfitTRY(s, rates);
      totalSales += revenueTRY;
      totalSalesProfit += profitTRY;
    }
    totalSales = Math.round(totalSales * 100) / 100;
    totalSalesProfit = Math.round(totalSalesProfit * 100) / 100;
    
    let totalIncome = 0;
    let totalExpense = 0;
    let totalReturns = 0;

    monthTransactions.forEach((t) => {
      const amt = Number(t.amount || 0);
      if (t.type === "INCOME") {
        totalIncome += amt;
      } else if (t.type === "EXPENSE") {
        totalExpense += amt;
        const desc = (t.description || "").toLowerCase();
        if (desc.includes("iade") || desc.includes("i̇ade")) {
          totalReturns += amt;
        }
      }
    });

    const netPeriodBalance = totalIncome - totalExpense;

    const now = new Date();
    const isCurrentMonth = now.getFullYear() === year && (now.getMonth() + 1) === month;

    const accountSnapshots = accounts.map((acc) => {
      const accTxs = monthTransactions.filter((t) => t.financeAccountId === acc.id);
      const accNet = accTxs.reduce((sum, t) => {
        const amt = Number(t.amount || 0);
        return t.type === "INCOME" ? sum + amt : sum - amt;
      }, 0);

      // If current month, closingBalance is live balance; if past month, use net transactions or live balance
      const closingVal = isCurrentMonth
        ? Number(acc.balance || 0)
        : (accNet !== 0 ? accNet : Number(acc.balance || 0));

      const closingValSafe = Number(closingVal.toFixed(2));
      const closingValUsd = convertTransactionAmount(closingValSafe, "TRY", rates).USD;

      return {
        accountId: acc.id,
        accountName: acc.name,
        accountType: acc.type,
        accountCurrency: acc.currency || "TRY",
        closingBalance: closingValSafe,
        closingBalanceUsd: closingValUsd
      };
    });

    const totalBalance = accountSnapshots.reduce((sum, a) => sum + a.closingBalance, 0);
    const totalBalanceUsd = convertTransactionAmount(totalBalance, "TRY", rates).USD;

    const title = `${monthName} ${year} Kasa Kapanışı`;

    const summaryNotes = [
      `📅 Dönem: 01 ${monthName} ${year} - ${monthEnd.getDate()} ${monthName} ${year}`,
      `💰 Net Satış (Ciro): ₺${totalSales.toLocaleString("tr-TR", { minimumFractionDigits: 2 })} (${monthSales.length} adet işlem)`,
      `💵 Net Satış Kârı: ₺${totalSalesProfit.toLocaleString("tr-TR", { minimumFractionDigits: 2 })}`,
      `📈 Toplam Gelir: ₺${totalIncome.toLocaleString("tr-TR", { minimumFractionDigits: 2 })}`,
      `📉 Toplam Gider: ₺${totalExpense.toLocaleString("tr-TR", { minimumFractionDigits: 2 })}${totalReturns > 0 ? ` (₺${totalReturns.toLocaleString("tr-TR")} İadeler dahil)` : ""}`,
      `⚖️ Kasa Net Hareketi: ₺${netPeriodBalance.toLocaleString("tr-TR", { minimumFractionDigits: 2 })}`,
      data.notes ? `\n📝 Not: ${data.notes}` : ""
    ].filter(Boolean).join("\n");

    // 4. Save into CashRegisterReset in transaction
    const reset = await prisma.$transaction(async (tx) => {
      const existing = await tx.cashRegisterReset.findFirst({
        where: {
          shopId,
          periodType: "MONTH",
          title: { contains: `${monthName} ${year}` }
        }
      });

      if (existing) {
        await tx.cashRegisterResetAccount.deleteMany({ where: { resetId: existing.id } });
        const updated = await tx.cashRegisterReset.update({
          where: { id: existing.id },
          data: {
            title,
            notes: summaryNotes,
            totalBalance,
            totalBalanceUsd,
            userId,
            createdAt: monthEnd,
            accounts: {
              create: accountSnapshots.map((a) => ({
                accountId: a.accountId,
                accountName: a.accountName,
                accountType: a.accountType,
                accountCurrency: a.accountCurrency,
                closingBalance: a.closingBalance,
                closingBalanceUsd: a.closingBalanceUsd,
                shopId
              }))
            }
          },
          include: { accounts: true }
        });

        if (data.resetLiveAccounts) {
          await tx.financeAccount.updateMany({
            where: { shopId, isActive: true },
            data: { balance: 0, availableBalance: 0 }
          });
        }

        return updated;
      }

      const created = await tx.cashRegisterReset.create({
        data: {
          title,
          notes: summaryNotes,
          periodType: "MONTH",
          totalBalance,
          totalBalanceUsd,
          shopId,
          userId,
          createdAt: monthEnd,
          accounts: {
            create: accountSnapshots.map((a) => ({
              accountId: a.accountId,
              accountName: a.accountName,
              accountType: a.accountType,
              accountCurrency: a.accountCurrency,
              closingBalance: a.closingBalance,
              closingBalanceUsd: a.closingBalanceUsd,
              shopId
            }))
          }
        },
        include: { accounts: true }
      });

      if (data.resetLiveAccounts) {
        await tx.financeAccount.updateMany({
          where: { shopId, isActive: true },
          data: { balance: 0, availableBalance: 0 }
        });
      }

      return created;
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidatePath("/dashboard");
    revalidateTag(`dashboard-${shopId}`);

    await recordAuditLog({
      action: "CREATE",
      entityType: "FINANCE",
      entityId: reset.id,
      entityName: title,
      message: `${title} otomatik olarak oluşturuldu ve arşivlendi.`,
      details: { totalSales, totalIncome, totalExpense, totalBalance, totalBalanceUsd }
    });

    return { success: true, reset: serializePrisma(reset) };
  } catch (error) {
    console.error("autoCloseMonth error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Ay kapanışı oluşturulamadı." };
  }
}

export async function getMonthClosurePreview(year: number, month: number) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    const monthNames = [
      "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
      "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"
    ];
    const monthName = monthNames[month - 1];
    const monthStart = new Date(year, month - 1, 1, 0, 0, 0, 0);
    const monthEnd = new Date(year, month, 0, 23, 59, 59, 999);

    const rates = await getExchangeRates(shopId);

    const [monthSales, monthTransactions, accounts] = await Promise.all([
      prisma.sale.findMany({
        where: {
          shopId,
          createdAt: { gte: monthStart, lte: monthEnd },
          finalAmount: { gt: 0 }
        },
        select: { finalAmount: true }
      }),
      prisma.transaction.findMany({
        where: {
          shopId,
          createdAt: { gte: monthStart, lte: monthEnd }
        },
        select: { amount: true, type: true, description: true }
      }),
      prisma.financeAccount.findMany({
        where: { shopId, isActive: true },
        select: { id: true, name: true, type: true, balance: true, currency: true }
      })
    ]);

    const totalSales = monthSales.reduce((sum, s) => sum + Number(s.finalAmount || 0), 0);
    let totalIncome = 0;
    let totalExpense = 0;
    let totalReturns = 0;

    monthTransactions.forEach((t) => {
      const amt = Number(t.amount || 0);
      if (t.type === "INCOME") totalIncome += amt;
      else if (t.type === "EXPENSE") {
        totalExpense += amt;
        const desc = (t.description || "").toLowerCase();
        if (desc.includes("iade") || desc.includes("i̇ade")) totalReturns += amt;
      }
    });

    const netProfit = totalIncome - totalExpense;
    const now = new Date();
    const isCurrentMonth = now.getFullYear() === year && (now.getMonth() + 1) === month;

    return {
      success: true,
      data: {
        year,
        month,
        monthName,
        startDate: format(monthStart, "dd.MM.yyyy"),
        endDate: format(monthEnd, "dd.MM.yyyy"),
        salesCount: monthSales.length,
        totalSales,
        totalIncome,
        totalExpense,
        totalReturns,
        netProfit,
        isCurrentMonth,
        usdRate: Number(rates.usd) || 34,
        accounts: serializePrisma(accounts)
      }
    };
  } catch (error) {
    console.error("getMonthClosurePreview error:", error);
    return { success: false, error: "Önizleme yüklenemedi." };
  }
}

export async function deleteCashRegisterReset(
  resetId: string,
  mode: "CARRY_OVER" | "DELETE_ONLY" = "CARRY_OVER"
) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    const existing = await prisma.cashRegisterReset.findFirst({
      where: { id: resetId, shopId },
      select: { id: true, title: true }
    });
    if (!existing) return { success: false, error: "Kasa kapanış kaydı bulunamadı." };

    if (mode === "DELETE_ONLY") {
      // Kapanışı arşiv listesinden tamamen kaldır ama kesim noktasını koru (bu aya bakiye aktarılmasın)
      await prisma.cashRegisterReset.update({
        where: { id: resetId, shopId },
        data: { periodType: "PURGED" }
      });
    } else {
      // Kapanışı iptal et / sil ve dönem bakiyesini bu aya aktar
      await prisma.cashRegisterReset.delete({
        where: { id: resetId, shopId }
      });

      const computedAccounts = await getComputedAccounts(shopId, { includeInactive: true });
      await Promise.all(
        computedAccounts.map((acc) =>
          prisma.financeAccount.update({
            where: { id: acc.id },
            data: {
              balance: acc.balance,
              availableBalance: acc.availableBalance
            }
          })
        )
      );
    }

    revalidatePath("/satis/kasa");
    revalidatePath("/");
    revalidatePath("/finans");
    return { success: true, mode };
  } catch (error) {
    console.error("deleteCashRegisterReset error:", error);
    return { success: false, error: "Kasa kapanış kaydı silinemedi." };
  }
}

export async function getCashRegisterResetReport(options: {
  period?: "DAY" | "WEEK" | "MONTH" | "ALL";
  accountId?: string;
  year?: number;
  month?: number;
} = {}) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { resets: [], accounts: [], cumulative: { totalArchivedBalance: 0, totalIncome: 0, totalExpense: 0, netPocket: 0, totalSalesVolume: 0, totalSalesProfit: 0 } };

    let createdAtFilter: any = undefined;

    if (options.year && options.month) {
      const start = new Date(options.year, options.month - 1, 1, 0, 0, 0, 0);
      const end = new Date(options.year, options.month, 0, 23, 59, 59, 999);
      createdAtFilter = { gte: start, lte: end };
    } else if (options.period === "DAY") {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      createdAtFilter = { gte: start };
    } else if (options.period === "WEEK") {
      const start = new Date();
      start.setDate(start.getDate() - 7);
      createdAtFilter = { gte: start };
    } else if (options.period === "MONTH") {
      const start = new Date();
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      createdAtFilter = { gte: start };
    }

    const [resets, accounts, rates] = await Promise.all([
      prisma.cashRegisterReset.findMany({
        where: {
          shopId,
          periodType: { not: "PURGED" },
          ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
          ...(options.accountId ? { accounts: { some: { accountId: options.accountId } } } : {})
        },
        orderBy: { createdAt: "desc" },
        include: {
          accounts: {
            where: options.accountId ? { accountId: options.accountId } : undefined,
            orderBy: { accountName: "asc" }
          },
          user: { select: { name: true } }
        },
        take: 120
      }),
      prisma.financeAccount.findMany({
        where: { shopId, isActive: true },
        select: { id: true, name: true, type: true, currency: true },
        orderBy: { createdAt: "asc" }
      }),
      getExchangeRates(shopId)
    ]);

    // Her kapanış dönemi için kesin gelir, gider ve net özetini hesapla
    const monthNames = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
    const enrichedResets = await Promise.all(
      resets.map(async (reset) => {
        const refDate = new Date(reset.createdAt);
        const year = refDate.getFullYear();
        const month = refDate.getMonth(); // 0-indexed
        const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
        const monthLabel = `${monthNames[month]} ${year}`;
        const periodStart = new Date(year, month, 1, 0, 0, 0, 0);
        const periodEnd = new Date(year, month + 1, 0, 23, 59, 59, 999);

        const [txs, monthSales] = await Promise.all([
          prisma.transaction.findMany({
            where: {
              shopId,
              createdAt: { gte: periodStart, lte: periodEnd },
              ...(options.accountId ? { financeAccountId: options.accountId } : {})
            },
            select: { type: true, amount: true, currency: true, paymentMethod: true }
          }),
          prisma.sale.findMany({
            where: {
              shopId,
              createdAt: { gte: periodStart, lte: periodEnd },
              finalAmount: { gt: 0 }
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
                      category: { select: { name: true } }
                    }
                  }
                }
              }
            }
          })
        ]);

        let totalIncome = 0;
        let totalExpense = 0;
        for (const t of txs) {
          if (t.paymentMethod === "DEBT") continue;
          const tryAmt = convertTransactionAmount(Number(t.amount || 0), toSupportedCurrency(t.currency), rates).TRY;
          if (t.type === "INCOME") totalIncome += tryAmt;
          else if (t.type === "EXPENSE") totalExpense += tryAmt;
        }

        let salesVolume = 0;
        let salesProfit = 0;
        for (const s of monthSales) {
          const { revenueTRY, profitTRY } = computeSaleRevenueAndProfitTRY(s, rates);
          salesVolume += revenueTRY;
          salesProfit += profitTRY;
        }

        totalIncome = Math.round(totalIncome * 100) / 100;
        totalExpense = Math.round(totalExpense * 100) / 100;
        salesVolume = Math.round(salesVolume * 100) / 100;
        salesProfit = Math.round(salesProfit * 100) / 100;

        return {
          ...reset,
          summary: {
            monthKey,
            monthLabel,
            totalIncome,
            totalExpense,
            netMovement: Math.round((totalIncome - totalExpense) * 100) / 100,
            salesVolume,
            salesProfit,
            salesCount: monthSales.length,
            txCount: txs.length
          }
        };
      })
    );

    const cumulative = enrichedResets.reduce(
      (acc, r) => ({
        totalArchivedBalance: acc.totalArchivedBalance + Number(r.totalBalance || 0),
        totalIncome: acc.totalIncome + Number(r.summary?.totalIncome || 0),
        totalExpense: acc.totalExpense + Number(r.summary?.totalExpense || 0),
        netPocket: acc.netPocket + Number(r.summary?.netMovement || 0),
        totalSalesVolume: acc.totalSalesVolume + Number(r.summary?.salesVolume || 0),
        totalSalesProfit: acc.totalSalesProfit + Number(r.summary?.salesProfit || 0),
      }),
      { totalArchivedBalance: 0, totalIncome: 0, totalExpense: 0, netPocket: 0, totalSalesVolume: 0, totalSalesProfit: 0 }
    );

    return {
      resets: serializePrisma(enrichedResets),
      accounts: serializePrisma(accounts),
      cumulative: {
        totalArchivedBalance: Math.round(cumulative.totalArchivedBalance * 100) / 100,
        totalIncome: Math.round(cumulative.totalIncome * 100) / 100,
        totalExpense: Math.round(cumulative.totalExpense * 100) / 100,
        netPocket: Math.round(cumulative.netPocket * 100) / 100,
        totalSalesVolume: Math.round(cumulative.totalSalesVolume * 100) / 100,
        totalSalesProfit: Math.round(cumulative.totalSalesProfit * 100) / 100,
      }
    };
  } catch (error) {
    console.error("getCashRegisterResetReport error:", error);
    return { resets: [], accounts: [], cumulative: { totalArchivedBalance: 0, totalIncome: 0, totalExpense: 0, netPocket: 0, totalSalesVolume: 0, totalSalesProfit: 0 } };
  }
}

export async function getDailySummary() {
  try {
    const shopId = await getShopId();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [computedAccounts, todaySales, todayExpenseTransactions, totalReceivablesAgg, totalPayablesAgg, rates, todayReturns] = await Promise.all([
      getComputedAccounts(shopId, { includeInactive: true }),
      prisma.sale.findMany({
        where: {
          shopId,
          createdAt: { gte: today },
          paymentMethod: { not: "DEBT" }
        },
        select: {
          finalAmount: true,
          transaction: {
            select: {
              amount: true,
              currency: true,
              financeAccountId: true,
            }
          },
          items: {
            select: {
              quantity: true,
              unitPrice: true,
              product: {
                select: {
                  buyPrice: true,
                }
              }
            }
          }
        }
      }),
      prisma.transaction.findMany({
        where: {
          shopId,
          type: 'EXPENSE',
          createdAt: { gte: today },
          paymentMethod: { not: "DEBT" },
          NOT: [
            { category: { equals: "İade", mode: "insensitive" } },
            { category: { equals: "Iade", mode: "insensitive" } },
            { description: { contains: "İade", mode: "insensitive" } },
            { description: { contains: "Iade", mode: "insensitive" } },
          ]
        },
        select: { amount: true, currency: true }
      }),
      prisma.debt.aggregate({
        where: { shopId, isPaid: false },
        _sum: { remainingAmount: true }
      }),
      prisma.supplier.aggregate({
        where: { shopId },
        _sum: { balance: true }
      }),
      getExchangeRates(shopId),
      prisma.returnTicket.findMany({
        where: {
          shopId,
          createdAt: { gte: today },
          saleId: { not: null },
          returnStatus: { not: "REJECTED" }
        },
        select: {
          refundAmount: true,
          refundCurrency: true,
          quantity: true,
          product: {
            select: { buyPrice: true }
          }
        }
      })
    ]);

    const cashBalance = computedAccounts.filter(a => a.type === 'CASH').reduce((sum, a) => {
      const cur = toSupportedCurrency(a.currency || "TRY");
      const bal = Number(a.balance || 0);
      return sum + convertTransactionAmount(bal, cur, rates).TRY;
    }, 0);

    const bankBalance = computedAccounts.filter(a => a.type !== 'CASH').reduce((sum, a) => {
      const cur = toSupportedCurrency(a.currency || "TRY");
      const bal = Number(a.balance || 0);
      return sum + convertTransactionAmount(bal, cur, rates).TRY;
    }, 0);
    
    // Satışların net cirosu (finalAmount zaten iade düşülmüş güncel tutardır)
    const todayIncome = todaySales.reduce((sum, sale) => {
      const currency = toSupportedCurrency(sale.transaction?.currency);
      const amount = Number(sale.finalAmount ?? sale.transaction?.amount ?? 0);
      return sum + convertTransactionAmount(amount, currency, rates).TRY;
    }, 0);

    // Satışların net kârı (sale.items zaten iade edilmiş ürünleri düşmüş net ürün listesidir)
    const todayProfit = todaySales.reduce((sum, sale) => {
      const currency = toSupportedCurrency(sale.transaction?.currency);
      const saleProfit = sale.items.reduce((itemSum, item) => {
        const unitPriceTry = convertTransactionAmount(Number(item.unitPrice || 0), currency, rates).TRY;
        const unitCostTry = Number(item.product?.buyPrice || 0);
        return itemSum + ((unitPriceTry - unitCostTry) * Number(item.quantity || 0));
      }, 0);
      return sum + saleProfit;
    }, 0);

    const todayExpense = todayExpenseTransactions.reduce((sum, tx) => {
      return sum + convertTransactionAmount(Number(tx.amount || 0), toSupportedCurrency(tx.currency), rates).TRY;
    }, 0);

    return {
      todayIncome,
      todayProfit,
      todayExpense,
      cashBalance,
      bankBalance,
      totalReceivables: Number(totalReceivablesAgg._sum.remainingAmount) || 0,
      totalPayables: Number(totalPayablesAgg._sum.balance) || 0,
      accounts: serializePrisma(computedAccounts)
    };
  } catch (error) {
    return { todayIncome: 0, todayProfit: 0, todayExpense: 0, cashBalance: 0, bankBalance: 0, totalReceivables: 0, totalPayables: 0, accounts: [] };
  }
}

async function getDailySummaryLegacy() {
  try {
    const shopId = await getShopId();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [accounts, todayIncomeAgg, todayExpenseAgg, totalReceivablesAgg, totalPayablesAgg] = await Promise.all([
      prisma.financeAccount.findMany({ where: { shopId } }),
      prisma.transaction.aggregate({
        where: {
          shopId,
          type: 'INCOME',
          createdAt: { gte: today },
          category: { not: "AÇILIŞ" },
          paymentMethod: { not: "DEBT" } // Veresiye işlemleri nakit gelir sayılmasın
        },
        _sum: { amount: true }
      }),
      prisma.transaction.aggregate({
        where: {
          shopId,
          type: 'EXPENSE',
          createdAt: { gte: today },
          paymentMethod: { not: "DEBT" }
        },
        _sum: { amount: true }
      }),
      prisma.debt.aggregate({
        where: { shopId, isPaid: false },
        _sum: { remainingAmount: true }
      }),
      prisma.supplier.aggregate({
        where: { shopId },
        _sum: { balance: true }
      })
    ]);

    const cashBalance = accounts.filter(a => a.type === 'CASH').reduce((sum, a) => sum + Number(a.balance), 0);
    const bankBalance = accounts.filter(a => a.type !== 'CASH').reduce((sum, a) => sum + Number(a.balance), 0);

    return {
      todayIncome: Number(todayIncomeAgg._sum.amount) || 0,
      todayExpense: Number(todayExpenseAgg._sum.amount) || 0,
      cashBalance,
      bankBalance,
      totalReceivables: Number(totalReceivablesAgg._sum.remainingAmount) || 0,
      totalPayables: Number(totalPayablesAgg._sum.balance) || 0,
      accounts: serializePrisma(accounts)
    };
  } catch (error) {
    return { todayIncome: 0, todayExpense: 0, cashBalance: 0, bankBalance: 0, totalReceivables: 0, totalPayables: 0, accounts: [] };
  }
}

export async function getDailySession() {
  try {
    const shopId = await getShopId();
    const session = await prisma.dailySession.findFirst({
      where: { status: "OPEN", shopId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        openingBalance: true,
        status: true,
        openedBy: { select: { id: true, name: true } },
        transactions: {
          select: {
            id: true,
            amount: true,
            type: true,
            description: true,
            financeAccount: { select: { name: true, type: true } }
          }
        }
      }
    });
    return serializePrisma(session);
  } catch (error) {
    return null;
  }
}

export async function openDailySession(openingBalance: number, notes?: string, metadata?: any) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    const existing = await prisma.dailySession.findFirst({
      where: { status: "OPEN", shopId }
    });

    if (existing) return { success: false, error: "Zaten açık bir kasa oturumu mevcut." };

    const session = await prisma.dailySession.create({
      data: {
        openingBalance,
        notes,
        metadata,
        status: "OPEN",
        openedById: userId,
        shopId
      }
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true, session: serializePrisma(session) };
  } catch (error) {
    return { success: false, error: "Kasa açılamadı." };
  }
}

export async function closeDailySession(id: string, actualBalance: number, notes?: string) {
  try {
    const userId = await getUserId();
    const shopId = await getShopId();

    const session = await prisma.dailySession.findUnique({
      where: { id },
      select: {
        id: true,
        openingBalance: true,
        notes: true,
        transactions: {
          select: { id: true, amount: true, type: true, financeAccountId: true, paymentMethod: true }
        }
      }
    });

    if (!session) return { success: false, error: "Oturum bulunamadı." };

    // Net change for THIS session (income - expense)
    const netChange = session.transactions.reduce((acc, t) => {
      const amount = Number(t.amount);
      return t.type === 'INCOME' ? acc + amount : acc - amount;
    }, 0);

    const expectedBalance = Number(session.openingBalance) + netChange;

    // Fetch / create the Kasa account
    const kasaAccount = await getOrCreateKasaAccount();

    await prisma.$transaction(async (tx) => {
      // 1. Close the session
      await tx.dailySession.update({
        where: { id },
        data: {
          closingBalance: expectedBalance,
          actualBalance,
          status: "CLOSED",
          closedById: userId,
          notes: notes ? `${session.notes || ''}\nKapanış Notu: ${notes}` : session.notes
        }
      });

      // 2. Apply the delta to Kasa
      const kasaLinkedTxIds = session.transactions
        .filter(t => t.financeAccountId === kasaAccount.id)
        .map(t => t.id);

      const nonKasaTxs = session.transactions.filter(
        t => !kasaLinkedTxIds.includes(t.id) && t.financeAccountId === null && t.paymentMethod !== "DEBT"
      );

      const unlinkedNet = nonKasaTxs.reduce((acc, t) => {
        const amount = Number(t.amount);
        return t.type === 'INCOME' ? acc + amount : acc - amount;
      }, 0);

      if (unlinkedNet !== 0) {
        await tx.financeAccount.update({
          where: { id: kasaAccount.id },
          data: {
            balance: {
              [unlinkedNet > 0 ? 'increment' : 'decrement']: Math.abs(unlinkedNet)
            }
          }
        });
      }
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/dashboard");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true };
  } catch (error) {
    console.error("closeDailySession error:", error);
    return { success: false, error: "Kasa kapatılamadı." };
  }
}


export async function transferFunds(data: {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  description: string;
}) {
  try {
    const shopId = await getShopId();
    // Check inside the try block below to get userId
    if (data.fromAccountId === data.toAccountId) {
      return { success: false, error: "Aynı hesaba transfer yapılamaz." };
    }

    await prisma.$transaction(async (tx) => {
      // 1. Decrease from source
      await tx.financeAccount.update({
        where: { id: data.fromAccountId },
        data: { balance: { decrement: data.amount } }
      });

      // 2. Increase to destination
      await tx.financeAccount.update({
        where: { id: data.toAccountId },
        data: { balance: { increment: data.amount } }
      });

      // 3. Create Transfer record (as two linked transactions)
      const shopId = await getShopId();
      const userId = await getUserId();

      await tx.transaction.create({
        data: {
          type: "EXPENSE",
          amount: data.amount,
          description: `Transfer: ${data.description} (Gönderen)`,
          paymentMethod: "TRANSFER",
          financeAccountId: data.fromAccountId,
          userId,
          shopId,
          category: "TRANSFER"
        }
      });

      await tx.transaction.create({
        data: {
          type: "INCOME",
          amount: data.amount,
          description: `Transfer: ${data.description} (Alan)`,
          paymentMethod: "TRANSFER",
          financeAccountId: data.toAccountId,
          userId,
          shopId,
          category: "TRANSFER"
        }
      });
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true };
  } catch (error) {
    console.error("Transfer error:", error);
    return { success: false, error: "Transfer işlemi başarısız oldu." };
  }
}

export async function getAccountAnalytics(accountId: string, period: "DAY" | "WEEK" | "MONTH" = "WEEK") {
  try {
    const now = new Date();
    let startDate = new Date();

    if (period === "DAY") startDate.setHours(0, 0, 0, 0);
    else if (period === "WEEK") startDate.setDate(now.getDate() - 7);
    else if (period === "MONTH") startDate.setMonth(now.getMonth() - 1);

    const shopId = await getShopId();
    const [transactions, rates] = await Promise.all([
      prisma.transaction.findMany({
        where: {
          ...(accountId !== "ALL" ? { financeAccountId: accountId } : {}),
          shopId,
          createdAt: { gte: startDate }
        },
        orderBy: { createdAt: "asc" }
      }),
      getExchangeRates(shopId)
    ]);
    const transactionsWithBaseAmount = transactions.map((t) => ({
      ...t,
      amountTry: convertTransactionAmount(Number(t.amount || 0), toSupportedCurrency(t.currency), rates).TRY,
    }));

    const grouped = transactionsWithBaseAmount.reduce((acc: any, t) => {
      const date = format(new Date(t.createdAt), period === "DAY" ? "HH:00" : "dd MMM", { locale: tr });
      if (!acc[date]) acc[date] = { date, income: 0, expense: 0, balance: 0 };
      if (t.type === "INCOME") acc[date].income += Number(t.amountTry);
      else acc[date].expense += Number(t.amountTry);
      return acc;
    }, {});

    const categories = transactionsWithBaseAmount.reduce((acc: any, t) => {
      const cat = t.category || "DİĞER";
      if (!acc[cat]) acc[cat] = 0;
      acc[cat] += Number(t.amountTry);
      return acc;
    }, {});

    return {
      chartData: Object.values(grouped),
      distributionData: Object.entries(categories).map(([name, value]) => ({ name, value })),
      transactions: serializePrisma(transactionsWithBaseAmount.slice(-10))
    };
  } catch (error) {
    console.error("Analytics error:", error);
    return { chartData: [], distributionData: [], transactions: [] };
  }
}

async function getAccountAnalyticsLegacy(accountId: string, period: "DAY" | "WEEK" | "MONTH" = "WEEK") {
  try {
    const now = new Date();
    let startDate = new Date();

    if (period === "DAY") startDate.setHours(0, 0, 0, 0);
    else if (period === "WEEK") startDate.setDate(now.getDate() - 7);
    else if (period === "MONTH") startDate.setMonth(now.getMonth() - 1);

    const shopId = await getShopId();
    const transactions = await prisma.transaction.findMany({
      where: {
        financeAccountId: accountId,
        shopId,
        createdAt: { gte: startDate }
      },
      orderBy: { createdAt: "asc" }
    });

    // Group by date for charts
    const grouped = transactions.reduce((acc: any, t) => {
      const date = format(new Date(t.createdAt), period === "DAY" ? "HH:00" : "dd MMM", { locale: tr });
      if (!acc[date]) acc[date] = { date, income: 0, expense: 0, balance: 0 };

      if (t.type === "INCOME") acc[date].income += Number(t.amount);
      else acc[date].expense += Number(t.amount);

      return acc;
    }, {});

    const chartData = Object.values(grouped);

    // Distribution by category
    const categories = transactions.reduce((acc: any, t) => {
      const cat = t.category || "DİĞER";
      if (!acc[cat]) acc[cat] = 0;
      acc[cat] += Number(t.amount);
      return acc;
    }, {});

    const distributionData = Object.entries(categories).map(([name, value]) => ({ name, value }));

    return {
      chartData,
      distributionData,
      transactions: serializePrisma(transactions.slice(-10)) // Last 10 for mini list
    };
  } catch (error) {
    console.error("Analytics error:", error);
    return { chartData: [], distributionData: [], transactions: [] };
  }
}

export async function paySupplierDebt(data: {
  supplierId: string;
  accountId: string;
  amount: number;
  description: string;
}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    const activeSession = await prisma.dailySession.findFirst({
      where: { status: "OPEN", shopId }
    });

    const result = await prisma.$transaction(async (tx) => {
      // 1. Update Account balance
      const account = await tx.financeAccount.update({
        where: { id: data.accountId },
        data: { balance: { decrement: data.amount } }
      });

      // 2. Update Supplier balance
      const supplier = await tx.supplier.update({
        where: { id: data.supplierId },
        data: { balance: { decrement: data.amount } }
      });

      // 3. Create General Transaction (linked to account)
      const transaction = await tx.transaction.create({
        data: {
          type: "EXPENSE",
          amount: data.amount,
          description: `Tedarikçi Ödemesi: ${supplier.name} - ${data.description}`,
          paymentMethod: account.type === 'CASH' ? 'CASH' : 'TRANSFER',
          financeAccountId: data.accountId,
          dailySessionId: activeSession?.id,
          userId,
          shopId,
          category: "TEDARİKÇİ ÖDEMESİ"
        }
      });

      // 4. Create Supplier Transaction
      await tx.supplierTransaction.create({
        data: {
          supplierId: data.supplierId,
          amount: data.amount,
          type: "EXPENSE",
          description: data.description,
          date: new Date(),
          shopId
        }
      });

      // 5. Allocate payment to PurchaseOrders (FIFO)
      let remainingToApply = data.amount;
      const unpaidOrders = await tx.purchaseOrder.findMany({
        where: {
          supplierId: data.supplierId,
          paymentStatus: { in: ["UNPAID", "PARTIAL"] },
          remainingAmount: { gt: 0 },
          shopId
        },
        orderBy: { createdAt: 'asc' }
      });

      for (const order of unpaidOrders) {
        if (remainingToApply <= 0) break;

        const orderRemaining = Number(order.remainingAmount);
        const applyAmount = Math.min(remainingToApply, orderRemaining);

        const newRemaining = orderRemaining - applyAmount;
        await tx.purchaseOrder.update({
          where: { id: order.id },
          data: {
            remainingAmount: newRemaining,
            paymentStatus: newRemaining === 0 ? "PAID" : "PARTIAL"
          }
        });

        remainingToApply -= applyAmount;
      }

      return { transaction };
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/tedarikciler");
    revalidatePath("/");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true, transaction: serializePrisma(result.transaction) };
  } catch (error) {
    console.error("Pay supplier debt error:", error);
    return { success: false, error: "Ödeme gerçekleştirilemedi." };
  }
}

export async function deleteAccount(id: string) {
  try {
    const shopId = await getShopId();

    const account = await prisma.financeAccount.findUnique({
      where: { id, shopId },
      include: {
        transactions: { take: 1 }
      }
    });

    if (!account) return { success: false, error: "Hesap bulunamadı." };

    // Prevent deleting Central Cashbox
    if (account.isDefault || account.name.toLowerCase().includes("merkez")) {
      return { success: false, error: "Merkezi Kasa silinemez." };
    }

    // Check for existing transactions
    if (account.transactions.length > 0) {
      return {
        success: false,
        error: "İşlem geçmişi olan hesaplar silinemez. Önce işlemleri başka bir hesaba taşımalı veya silmelisiniz."
      };
    }

    await prisma.financeAccount.delete({
      where: { id, shopId }
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);

    await recordAuditLog({
      action: "DELETE",
      entityType: "FINANCE",
      entityId: id,
      entityName: account.name,
      message: `${account.name} isimli kasa/hesap silindi.`,
      details: { type: account.type, finalBalance: account.balance }
    });

    return { success: true };
  } catch (error) {
    console.error("Account deletion error:", error);
    return { success: false, error: "Hesap silinemedi." };
  }
}

export async function deleteTransaction(id: string) {
  try {
    const shopId = await getShopId();
    let deletedTxDetails: any = null;

    await prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.findUnique({
        where: { id, shopId },
        select: {
          id: true,
          amount: true,
          currency: true,
          type: true,
          description: true,
          financeAccountId: true,
          createdAt: true,
          customerId: true,
          category: true,
          saleId: true,
          financeAccount: { select: { name: true, type: true } },
          user: { select: { name: true } }
        }
      });

      if (!transaction) throw new Error("İşlem bulunamadı.");

      if (transaction.category === "Tahsilat" || (transaction.description && transaction.description.includes("Tahsilat Detayı"))) {
        throw new Error("Müşteri tahsilatları bu ekrandan silinemez. Bakiye bütünlüğünü korumak için lütfen müşteri kartından 'Eksi Tahsilat' veya 'Borçlandır' ekleyerek işlemi manuel olarak düzeltin.");
      }

      deletedTxDetails = {
        amount: transaction.amount,
        type: transaction.type,
        description: transaction.description,
        accountName: transaction.financeAccount?.name,
        userName: transaction.user?.name,
        customerId: transaction.customerId,
        category: transaction.category
      };

      // Reverse balance
      if (transaction.financeAccountId) {
        const amount = Number(transaction.amount);
        const balanceChange = transaction.type === 'INCOME' ? -amount : amount;

        await tx.financeAccount.update({
          where: { id: transaction.financeAccountId },
          data: {
            balance: { increment: balanceChange },
            availableBalance: transaction.financeAccount?.type === 'CREDIT_CARD' ? { increment: balanceChange } : undefined
          }
        });
      }

      await tx.transaction.delete({
        where: { id, shopId }
      });

      // Eğer işleme bağlı bir satış fişi varsa, arşivde yetim kalmaması için satış kaydını da temizle
      if (transaction.saleId) {
        await tx.saleItem.deleteMany({ where: { saleId: transaction.saleId, shopId } });
        await tx.debt.deleteMany({ where: { saleId: transaction.saleId, shopId } });
        await tx.inventoryMovement.deleteMany({ where: { saleId: transaction.saleId, shopId } });
        await tx.returnTicket.updateMany({ where: { saleId: transaction.saleId, shopId }, data: { saleId: null } });
        await tx.sale.delete({ where: { id: transaction.saleId, shopId } }).catch(() => {});
      }

      // IMPORTANT: Update subsequent transactions' running balances
      if (transaction.financeAccountId) {
        const amount = Number(transaction.amount);
        const balanceChange = transaction.type === 'INCOME' ? -amount : amount;

        await tx.transaction.updateMany({
          where: {
            financeAccountId: transaction.financeAccountId,
            createdAt: { gt: transaction.createdAt },
            shopId
          },
          data: {
            runningBalance: { increment: balanceChange }
          }
        });
      }
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);

    if (deletedTxDetails) {
      await recordAuditLog({
        action: "DELETE",
        entityType: "FINANCE",
        entityId: id,
        entityName: deletedTxDetails.description || "Finansal İşlem",
        message: `${deletedTxDetails.accountName || 'Kasa'} hesabından ${deletedTxDetails.amount} TL tutarındaki işlem silindi. (${deletedTxDetails.description || ''})`,
        details: deletedTxDetails
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Delete transaction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "İşlem silinemedi." };
  }
}

export async function deleteTransactions(ids: string[]) {
  try {
    const shopId = await getShopId();

    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const transaction = await tx.transaction.findUnique({
          where: { id, shopId },
          include: { financeAccount: true }
        });

        if (!transaction) continue;

        if (transaction.category === "Tahsilat" || (transaction.description && transaction.description.includes("Tahsilat Detayı"))) {
          throw new Error("Müşteri tahsilatları bu ekrandan silinemez. Seçili işlemler arasında tahsilat bulunmaktadır. Bakiye bütünlüğünü korumak için tahsilatları atlayın ve ilgili müşteri kartından manuel düzeltin.");
        }

        // Reverse balance
        if (transaction.financeAccountId) {
          const amount = Number(transaction.amount);
          const balanceChange = transaction.type === 'INCOME' ? -amount : amount;

          await tx.financeAccount.update({
            where: { id: transaction.financeAccountId },
            data: {
              balance: { increment: balanceChange },
              availableBalance: transaction.financeAccount?.type === 'CREDIT_CARD' ? { increment: balanceChange } : undefined
            }
          });
        }

        await tx.transaction.delete({
          where: { id, shopId }
        });
      }
    });

    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidateTag(`dashboard-${shopId}`);
    return { success: true };
  } catch (error) {
    console.error("Bulk delete transactions error:", error);
    return { success: false, error: "İşlemler silinemedi." };
  }
}
