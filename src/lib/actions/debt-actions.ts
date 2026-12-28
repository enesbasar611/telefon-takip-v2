"use server";
import prisma from "@/lib/prisma";
import { serializePrisma } from "@/lib/utils";
import { revalidatePath, revalidateTag } from "next/cache";
import { getShopId, getUserId } from "@/lib/auth";
import { format } from "date-fns";
import { tr } from "date-fns/locale";
import { recordAuditLog } from "./audit-actions";
import { decrementProductStockSafely } from "@/lib/inventory/stock-guards";
import { getCurrentExchangeRates } from "@/lib/actions/currency-actions";
import { calculatePaymentAllocations } from "@/lib/finance/payment-allocator";
import { getPrintableDebts, RETURNED_STATUSES } from "@/lib/debt-statement-calculator";

const normalizeMoney = (value: unknown) => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return amount;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;

const clampRemainingAmount = (remaining: unknown, amount: unknown) => {
  const safeAmount = Math.max(0, normalizeMoney(amount));
  const safeRemaining = Math.max(0, normalizeMoney(remaining));
  return Math.min(safeRemaining, safeAmount);
};

const debtPaymentPriority = (debtCurrency: string | null | undefined, paymentCurrency: string) =>
  (debtCurrency || "TRY") === paymentCurrency ? 0 : 1;

const sortDebtsForPayment = <T extends { currency?: string | null; createdAt: Date }>(debts: T[], paymentCurrency: string) =>
  [...debts].sort((a, b) => {
    const priorityDiff = debtPaymentPriority(a.currency, paymentCurrency) - debtPaymentPriority(b.currency, paymentCurrency);
    if (priorityDiff !== 0) return priorityDiff;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });

const sortDebtsForPaymentRollback = <T extends { currency?: string | null; createdAt: Date }>(debts: T[], paymentCurrency: string) =>
  [...debts].sort((a, b) => {
    const priorityDiff = debtPaymentPriority(b.currency, paymentCurrency) - debtPaymentPriority(a.currency, paymentCurrency);
    if (priorityDiff !== 0) return priorityDiff;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

export async function getDebts() {
  try {
    const shopId = await getShopId(false);
    if (!shopId) return [];
    const [debts, activeReturns] = await Promise.all([
      prisma.debt.findMany({
        where: { shopId },
        include: {
          customer: true,
          sale: {
            include: {
              items: {
                include: {
                  product: true
                }
              }
            }
          }
        },
        orderBy: { createdAt: "desc" }
      }),
      prisma.returnTicket.findMany({
        where: {
          shopId,
          returnStatus: { in: RETURNED_STATUSES as any }
        },
        select: {
          id: true,
          customerId: true,
          debtId: true,
          saleId: true,
          productId: true,
          quantity: true,
          refundAmount: true,
          refundCurrency: true,
          returnStatus: true,
          ticketNumber: true
        }
      })
    ]);

    const adjustedDebts = getPrintableDebts(debts, activeReturns);
    return serializePrisma(adjustedDebts);
  } catch (error) {
    console.error("Error fetching debts:", error);
    return [];
  }
}

export async function getThisMonthCollected() {
  try {
    const shopId = await getShopId();
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const transactions = await prisma.transaction.findMany({
      where: {
        shopId,
        type: "INCOME",
        OR: [
          { description: { contains: "Borç Tahsilatı" } },
          { description: { startsWith: "Yapılan Ödeme" } },
          { category: "Tahsilat" }
        ],
        createdAt: { gte: startOfMonth }
      }
    });
    return transactions.reduce((sum, t) => sum + Number(t.amount), 0);
  } catch {
    return 0;
  }
}

export async function getTodayCollected() {
  try {
    const shopId = await getShopId();
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const transactions = await prisma.transaction.findMany({
      where: {
        shopId,
        type: "INCOME",
        OR: [
          { description: { contains: "Borç Tahsilatı" } },
          { description: { startsWith: "Yapılan Ödeme" } },
          { category: "Tahsilat" }
        ],
        createdAt: { gte: startOfDay }
      }
    });
    return transactions.reduce((sum, t) => sum + Number(t.amount), 0);
  } catch {
    return 0;
  }
}

export async function createDebt(data: {
  customerId: string;
  amount: number;
  currency?: string;
  exchangeRate?: number;
  dueDate?: Date;
  notes?: string;
  description?: string;
  items?: {
    title: string;
    amount: number;
    currency: string;
    productId?: string;
    quantity?: number;
  }[];
}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    // 1. Capture Balance BEFORE
    const beforeSummary = await getCustomerDebtSummary(data.customerId);

    const debt = await prisma.$transaction(async (tx) => {
      // 1. Check if customer has balance (prepayment) to apply
      const customer = await tx.customer.findUnique({
        where: { id: data.customerId },
        select: { balance: true, balanceUsd: true, name: true }
      });

      const debtAmount = normalizeMoney(data.amount);
      if (debtAmount <= 0) {
        throw new Error("Geçerli bir borç tutarı giriniz.");
      }

      let initialRemaining = debtAmount;
      const currency = data.currency || "TRY";
      const balanceField = currency === "USD" ? "balanceUsd" : "balance";
      const currentBalance = normalizeMoney(customer?.[balanceField] || 0);

      if (currentBalance > 0) {
        const amountFromBalance = Math.min(currentBalance, initialRemaining);
        initialRemaining -= amountFromBalance;

        // Update customer balance
        await tx.customer.update({
          where: { id: data.customerId },
          data: { [balanceField]: { decrement: amountFromBalance } }
        });

        // Create a transaction for internal payment from balance
        if (amountFromBalance > 0.01) {
          await tx.transaction.create({
            data: {
              type: "INCOME",
              amount: amountFromBalance,
              currency: currency,
              description: `Bakiye/Emanet ile Ödeme (Borç: ${data.notes || 'Yeni Borç'})`,
              paymentMethod: "CASH", // Internal
              userId,
              shopId,
              customerId: data.customerId,
              category: "Tahsilat"
            }
          });
        }
      }

      // 2. Create the debt record
      const newDebt = await tx.debt.create({
        data: {
          customerId: data.customerId,
          amount: debtAmount,
          remainingAmount: clampRemainingAmount(initialRemaining, debtAmount),
          currency: currency,
          isPaid: initialRemaining <= 0.01,
          exchangeRate: data.exchangeRate,
          dueDate: data.dueDate,
          notes: data.notes,
          description: data.description,
          shopId
        }
      });

      // 3. Create a Transaction record for this debt entry
      // This makes it visible in financial records/logs (kasa defteri) 
      // but DOES NOT affect finance account balances since financeAccountId is undefined.
      await tx.transaction.create({
        data: {
          type: "INCOME", // It's an asset increase (receivable)
          amount: debtAmount,
          currency: currency,
          description: `VERESİYE BORÇ: ${data.notes || (data.items ? data.items[0]?.title : 'Yeni Borç')}${initialRemaining < debtAmount ? ' (Kısmi Ödeme Yapıldı)' : ''}`,
          paymentMethod: "DEBT",
          userId,
          shopId,
          customerId: data.customerId,
          debtId: newDebt.id,
          category: "Veresiye",
          // Note: financeAccountId is left undefined so it doesn't affect any kasa balance
        }
      });

      // 4. Handle product stock deduction for items
      if (data.items) {
        for (const item of data.items) {
          if (item.productId && item.quantity) {
            await decrementProductStockSafely(tx, item.productId, shopId, item.quantity);

            await tx.inventoryMovement.create({
              data: {
                productId: item.productId,
                quantity: item.quantity,
                type: "OUT",
                notes: `Veresiye Satışı: ${newDebt.id.substring(0, 8)}`,
                shopId,
                debtId: newDebt.id
              }
            });
          }
        }
      }

      return newDebt;
    });

    // 2. Capture Balance AFTER
    const afterSummary = await getCustomerDebtSummary(data.customerId);

    const itemDetails = data.items?.map(i => `${i.quantity}x ${i.title || 'Ürün'}`).join(", ");
    await recordAuditLog({
      action: "CREATE",
      entityType: "FINANCE",
      entityId: debt.id,
      entityName: afterSummary?.name,
      message: `${afterSummary?.name || 'Müşteri'} için ${data.amount}${data.currency || 'TRY'} veresiye eklendi. ${itemDetails ? `(${itemDetails})` : ''}`,
      details: {
        amount: data.amount,
        currency: data.currency,
        items: data.items,
        notes: data.notes
      }
    });

    revalidatePath("/veresiye");
    revalidatePath("/stok");
    revalidatePath("/servis");
    revalidatePath("/musteriler");
    revalidateTag(`dashboard-${shopId}`);
    return {
      success: true,
      debt: serializePrisma(debt),
      before: beforeSummary,
      after: afterSummary
    };
  } catch (error) {
    console.error("createDebt error:", error);
    return { success: false, error: "Borç kaydı oluşturulamadı." };
  }
}

export async function deleteDebt(debtId: string) {
  try {
    const shopId = await getShopId();
    const debt = await prisma.debt.findUnique({
      where: { id: debtId, shopId },
      include: { customer: true }
    });

    if (!debt) return { success: false, error: "Borç kaydı bulunamadı." };

    // 1. Capture Balance BEFORE
    const beforeSummary = await getCustomerDebtSummary(debt.customerId);

    await prisma.debt.delete({
      where: { id: debtId, shopId }
    });
    revalidatePath("/veresiye");
    revalidateTag(`dashboard-${shopId}`);

    // 2. Capture Balance AFTER
    const afterSummary = await getCustomerDebtSummary(debt.customerId);

    await recordAuditLog({
      action: "DELETE",
      entityType: "FINANCE",
      entityId: debtId,
      entityName: beforeSummary?.name,
      message: `${beforeSummary?.name} müşterisine ait ${debt.amount}${debt.currency} tutarındaki borç kaydı silindi.`,
      details: {
        debt,
        before: beforeSummary,
        after: afterSummary
      }
    });

    return {
      success: true,
      before: beforeSummary,
      after: afterSummary
    };

    return { success: true };
  } catch (error) {
    console.error("deleteDebt error:", error);
    return { success: false, error: "Borç kaydı silinemedi." };
  }
}

export async function updateDebt(data: {
  id: string;
  amount: number;
  currency: string;
  notes?: string;
  description?: string;
}) {
  try {
    const shopId = await getShopId();
    const existing = await prisma.debt.findUnique({ where: { id: data.id, shopId } });
    if (!existing) return { success: false, error: "Kayıt bulunamadı." };

    // 1. Capture Balance BEFORE
    const beforeSummary = await getCustomerDebtSummary(existing.customerId);

    const debtAmount = normalizeMoney(data.amount);
    if (debtAmount <= 0) return { success: false, error: "Geçerli bir borç tutarı giriniz." };

    // Calculate the difference between old and new amount to adjust remaining
    const existingAmount = normalizeMoney(existing.amount);
    const existingRemaining = clampRemainingAmount(existing.remainingAmount, existing.amount);
    const diff = debtAmount - existingAmount;
    const newRemaining = clampRemainingAmount(existingRemaining + diff, debtAmount);

    const debt = await prisma.debt.update({
      where: { id: data.id, shopId },
      data: {
        amount: debtAmount,
        currency: data.currency,
        notes: data.notes,
        description: data.description,
        remainingAmount: newRemaining,
        isPaid: newRemaining <= 0.01
      }
    });

    // 2. Capture Balance AFTER
    const afterSummary = await getCustomerDebtSummary(existing.customerId);

    await recordAuditLog({
      action: "UPDATE",
      entityType: "FINANCE",
      entityId: data.id,
      entityName: beforeSummary?.name,
      message: `${beforeSummary?.name} müşterisine ait borç güncellendi: ${existing.amount}${existing.currency} -> ${debtAmount}${data.currency}`,
      details: {
        beforeDebt: existing,
        afterDebt: debt,
        beforeSummary,
        afterSummary
      }
    });

    revalidatePath("/veresiye");
    revalidateTag(`dashboard-${shopId}`);
    return {
      success: true,
      debt: serializePrisma(debt),
      before: beforeSummary,
      after: afterSummary
    };
  } catch (error) {
    console.error("updateDebt error:", error);
    return { success: false, error: "Borç kaydı güncellenemedi." };
  }
}

export async function collectDebtPayment(debtId: string, paymentAmount: number, paymentMethod: "CASH" | "CARD" | "TRANSFER" = "CASH", accountId?: string) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    // Get the debt and customer info for better transaction description
    const debt = await prisma.debt.findUnique({
      where: { id: debtId, shopId },
      include: { customer: true }
    });
    if (!debt) return { success: false, error: "Borç kaydı bulunamadı." };

    const currentRemaining = clampRemainingAmount(debt.remainingAmount, debt.amount);

    // 1. Capture Balance BEFORE
    const beforeSummary = await getCustomerDebtSummary(debt.customerId);

    const appliedPayment = Math.min(paymentAmount, currentRemaining);
    const excessPayment = Math.max(0, paymentAmount - appliedPayment);
    const newRemaining = clampRemainingAmount(currentRemaining - appliedPayment, debt.amount);

    // Use a transaction to ensure all updates happen together
    await prisma.$transaction(async (tx) => {
      // 1. Update the debt record
      await tx.debt.update({
        where: { id: debtId, shopId },
        data: {
          remainingAmount: newRemaining,
          isPaid: newRemaining <= 0.01
        }
      });

      if (excessPayment > 0.01) {
        const balanceField = debt.currency === "USD" ? "balanceUsd" : "balance";
        await tx.customer.update({
          where: { id: debt.customerId },
          data: { [balanceField]: { increment: excessPayment } }
        });
      }

      // 2. Identify the target finance account
      let targetAccountId = accountId;
      if (!targetAccountId) {
        const type = paymentMethod === "CASH" ? "CASH" : paymentMethod === "CARD" ? "POS" : "BANK";
        // Helper to get or create default account by type
        const nameMap = { CASH: "Merkez Kasa", BANK: "Banka Hesabı", POS: "POS Hesabı", CREDIT_CARD: "Kredi Kartı" };
        let account = await tx.financeAccount.findFirst({
          where: { type: type as any, shopId, isActive: true },
          orderBy: { isDefault: "desc" }
        });

        if (!account) {
          account = await tx.financeAccount.create({
            data: {
              name: (nameMap as any)[type],
              type: type as any,
              balance: 0,
              isDefault: type === "CASH",
              shopId
            }
          });
        }
        targetAccountId = account.id;
      }

      // 3. Create the transaction record
      await tx.transaction.create({
        data: {
          type: "INCOME",
          amount: paymentAmount,
          currency: debt.currency || "TRY",
          description: `Borç Tahsilatı: ${debt.customer.name}`,
          paymentMethod,
          financeAccountId: targetAccountId,
          userId,
          shopId,
          customerId: debt.customerId
        }
      });

      // 4. Update the finance account balance
      await tx.financeAccount.update({
        where: { id: targetAccountId },
        data: {
          balance: { increment: paymentAmount }
        }
      });
    });

    // 2. Capture Balance AFTER
    const afterSummary = await getCustomerDebtSummary(debt.customerId);

    revalidatePath("/veresiye");
    revalidatePath("/satis/kasa");
    revalidatePath("/servis");
    revalidatePath("/musteriler");
    revalidateTag(`dashboard-${shopId}`);
    return {
      success: true,
      before: beforeSummary,
      after: afterSummary,
      paidAmount: paymentAmount,
      currency: debt.currency || "TRY"
    };
  } catch (error) {
    console.error("collectDebtPayment error:", error);
    return { success: false, error: "Tahsilat kaydedilemedi." };
  }
}

export async function startTrackingDebt(debtId: string, dueDate: Date) {
  try {
    const shopId = await getShopId();
    await prisma.debt.update({
      where: { id: debtId, shopId },
      data: {
        isTracking: true,
        dueDate: dueDate
      }
    });

    const userId = await getUserId();
    await prisma.reminder.create({
      data: {
        title: "Borç Takip Hatırlatması",
        description: `Ücret tahsilatı için belirlenen gün geldi.`,
        date: dueDate,
        category: "FINANCE",
        creatorId: userId,
        shopId
      }
    });

    revalidatePath("/veresiye");
    return { success: true };
  } catch (error) {
    console.error("startTrackingDebt error:", error);
    return { success: false, error: "Takip başlatılamadı." };
  }
}

export async function collectGlobalCustomerPayment(data: {
  customerId: string;
  paymentAmount: number;
  paymentCurrency: string;
  paymentMethod: 'CASH' | 'CARD' | 'TRANSFER';
  accountId?: string;
  usdRate?: number;
  notes?: string;
  ignoreExcess?: boolean;
  debtIds?: string[];
}) {
  try {
    const {
      customerId,
      paymentAmount,
      paymentCurrency = "TRY",
      paymentMethod = "CASH",
      accountId,
      usdRate: initialUsdRate = 1,
      notes,
      ignoreExcess = false,
      debtIds,
    } = data;

    const shopId = await getShopId();
    const userId = await getUserId();

    const unpaidDebts = await prisma.debt.findMany({
      where: {
        customerId,
        shopId,
        isPaid: false,
        ...(debtIds && debtIds.length > 0 ? { id: { in: debtIds } } : {})
      },
      orderBy: { createdAt: "asc" }
    });

    if (unpaidDebts.length === 0) return { success: false, error: "Ödenmemiş borç bulunamadı." };

    if (isNaN(paymentAmount) || !isFinite(paymentAmount) || paymentAmount <= 0) {
      return { success: false, error: "Geçerli bir ödeme tutarı giriniz." };
    }

    let usdRate = initialUsdRate;
    if (!usdRate || usdRate <= 1) {
      try {
        const liveRates = await getCurrentExchangeRates();
        const foundUsd = (liveRates as any)?.usd || (liveRates as any)?.USD;
        const parsed = typeof foundUsd === "string" ? parseFloat(foundUsd.replace(",", ".")) : Number(foundUsd);
        if (Number.isFinite(parsed) && parsed > 1) {
          usdRate = parsed;
        }
      } catch (e) {
        console.error("Error fetching live rates in collectGlobalCustomerPayment fallback:", e);
      }
    }
    if (!usdRate || usdRate <= 1) {
      usdRate = 34.5;
    }

    // 1. Capture Balance BEFORE
    const beforeSummary = await getCustomerDebtSummary(customerId);

    let remainingPayment = paymentAmount;
    let fifoDetails = "";

    await prisma.$transaction(async (tx) => {
      for (const debt of sortDebtsForPayment(unpaidDebts, paymentCurrency)) {
        if (remainingPayment <= 0.001) break;

        let amountToApplyFromPayment = 0;
        let amountToReduceFromDebt = 0;

        const debtRemaining = clampRemainingAmount(debt.remainingAmount, debt.amount);

        if (debt.currency === paymentCurrency) {
          amountToApplyFromPayment = Math.min(remainingPayment, debtRemaining);
          amountToReduceFromDebt = amountToApplyFromPayment;
        }
        else if (debt.currency === "USD" && paymentCurrency === "TRY") {
          const debtRemainingInTRY = roundMoney(debtRemaining * usdRate);
          amountToApplyFromPayment = Math.min(remainingPayment, debtRemainingInTRY);
          if (amountToApplyFromPayment >= debtRemainingInTRY - 0.05) {
            amountToReduceFromDebt = debtRemaining;
          } else {
            amountToReduceFromDebt = roundMoney(amountToApplyFromPayment / usdRate);
          }
        }
        else if (debt.currency === "TRY" && paymentCurrency === "USD") {
          const debtRemainingInUSD = roundMoney(debtRemaining / usdRate);
          amountToApplyFromPayment = Math.min(remainingPayment, debtRemainingInUSD);
          if (amountToApplyFromPayment >= debtRemainingInUSD - 0.005) {
            amountToReduceFromDebt = debtRemaining;
          } else {
            amountToReduceFromDebt = roundMoney(amountToApplyFromPayment * usdRate);
          }
        }

        if (amountToReduceFromDebt > 0.001) {
          const newRemaining = clampRemainingAmount(debtRemaining - amountToReduceFromDebt, debt.amount);
          const isFullyPaid = newRemaining <= 0.02;
          
          // FIFO Breakdown
          const itemName = debt.description || debt.notes || "Ürün";
          const originalAmt = `${Number(debt.amount).toFixed(2)}${debt.currency === 'USD' ? '$' : '₺'}`;
          const paidAmtStr = paymentCurrency === debt.currency 
             ? `${amountToReduceFromDebt.toFixed(2)}${debt.currency === 'USD' ? '$' : '₺'}` 
             : `${amountToApplyFromPayment.toFixed(2)}${paymentCurrency === 'USD' ? '$' : '₺'} (${amountToReduceFromDebt.toFixed(2)}${debt.currency === 'USD' ? '$' : '₺'})`;
          
          fifoDetails += `${itemName} (${originalAmt}): ${paidAmtStr} ${isFullyPaid ? 'Ödendi' : 'Kısmi Ödendi'}\n`;

          await tx.debt.update({
            where: { id: debt.id },
            data: {
              remainingAmount: isFullyPaid ? 0 : newRemaining,
              isPaid: isFullyPaid
            }
          });
          remainingPayment = roundMoney(remainingPayment - amountToApplyFromPayment);
        }
      }

      if (remainingPayment > 0.05 && !ignoreExcess) {
        const balanceField = paymentCurrency === "USD" ? "balanceUsd" : "balance";
        fifoDetails += `Kalan ${remainingPayment.toFixed(2)}${paymentCurrency === 'USD' ? '$' : '₺'} emanet bakiyeye eklendi.\n`;
        await tx.customer.update({
          where: { id: customerId },
          data: { [balanceField]: { increment: remainingPayment } }
        });
      }

      let targetAccountId = accountId;
      if (!targetAccountId) {
        const type = paymentMethod === "CASH" ? "CASH" : paymentMethod === "CARD" ? "POS" : "BANK";
        const account = await tx.financeAccount.findFirst({
          where: { type: type as any, shopId, isActive: true },
          orderBy: { isDefault: "desc" }
        });
        targetAccountId = account?.id;
      }
      
      const finalDescription = notes 
        ? `${notes}\n\nTahsilat Detayı:\n${fifoDetails.trim()}`
        : `${beforeSummary?.name || 'Müşteri'} Tahsilatı\n\nTahsilat Detayı:\n${fifoDetails.trim()}`;

      await tx.transaction.create({
        data: {
          type: "INCOME",
          amount: paymentAmount,
          currency: paymentCurrency,
          description: finalDescription,
          paymentMethod,
          financeAccountId: targetAccountId,
          userId,
          shopId,
          customerId,
          category: "Tahsilat"
        }
      });

      if (targetAccountId) {
        await tx.financeAccount.update({
          where: { id: targetAccountId },
          data: { balance: { increment: paymentAmount } }
        });
      }
    });

    // 2. Capture Balance AFTER
    const afterSummary = await getCustomerDebtSummary(customerId);

    // 3. Record Audit Log
    await recordAuditLog({
      action: "UPDATE",
      entityType: "FINANCE",
      entityId: customerId,
      entityName: beforeSummary?.name || customerId,
      message: `${beforeSummary?.name} müşterisinden ${paymentAmount}${paymentCurrency} tahsilat yapıldı.`,
      details: {
        paymentAmount,
        paymentCurrency,
        before: beforeSummary,
        after: afterSummary,
        notes
      }
    });

    revalidatePath("/veresiye");
    revalidatePath(`/musteriler/${customerId}`);
    revalidateTag(`dashboard-${shopId}`);

    return {
      success: true,
      before: beforeSummary,
      after: afterSummary,
      paidAmount: paymentAmount,
      currency: paymentCurrency
    };
  } catch (error: any) {
    console.error("collectGlobalCustomerPayment error:", error);
    return {
      success: false,
      error: error?.message || "Tahsilat yapılamadı. Lütfen tekrar deneyiniz."
    };
  }
}

export async function getCustomerStatement(customerId: string) {
  try {
    const shopId = await getShopId();
    const debts = await prisma.debt.findMany({
      where: { customerId, shopId },
      include: {
        sale: {
          include: {
            items: {
              include: {
                product: true
              }
            }
          }
        }
      },
      orderBy: { createdAt: "desc" }
    });
    const transactions = await prisma.transaction.findMany({
      where: {
        customerId,
        shopId,
        paymentMethod: { not: "DEBT" }
      },
      orderBy: { createdAt: "desc" }
    });

    // Also fetch all sales with their items for this customer
    const sales = await prisma.sale.findMany({
      where: { customerId, shopId },
      include: {
        items: {
          include: {
            product: true
          }
        },
        transaction: {
          select: { currency: true }
        }
      },
      orderBy: { createdAt: "desc" }
    });

    const activeReturns = await prisma.returnTicket.findMany({
      where: {
        customerId,
        shopId,
      },
      select: {
        id: true,
        productId: true,
        debtId: true,
        saleId: true,
        quantity: true,
        refundAmount: true,
        refundCurrency: true,
        returnStatus: true,
        ticketNumber: true,
      },
      orderBy: { createdAt: "desc" },
    });

    return {
      success: true,
      debts: serializePrisma(debts),
      transactions: serializePrisma(transactions),
      sales: serializePrisma(sales),
      activeReturns: serializePrisma(activeReturns)
    };
  } catch (error) {
    console.error("getCustomerStatement error:", error);
    return { success: false, error: "Ekstre verileri alınamadı." };
  }
}


export async function getDebtStatsDetails(filter: {
  type: 'RECEIVABLE_TRY' | 'RECEIVABLE_USD' | 'GENERAL_TOTAL' | 'OVERDUE' | 'COLLECTED';
  startDate?: Date;
  endDate?: Date;
}) {
  try {
    const shopId = await getShopId();
    const { type, startDate, endDate } = filter;

    const dateFilter = (startDate || endDate) ? {
      createdAt: {
        ...(startDate && { gte: startDate }),
        ...(endDate && { lte: endDate }),
      }
    } : {};

    if (type === 'COLLECTED') {
      const transactions = await prisma.transaction.findMany({
        where: {
          shopId,
          type: 'INCOME',
          OR: [
            { description: { startsWith: "Borç Tahsilatı:" } },
            { description: { contains: "Borç Tahsilatı" } },
            { description: { startsWith: "Yapılan Ödeme" } },
            { category: "Tahsilat" }
          ],
          ...dateFilter
        },
        include: {
          customer: true,
          user: true,
          financeAccount: true
        },
        orderBy: { createdAt: "desc" }
      });
      return { success: true, data: serializePrisma(transactions) };
    } else {
      // For debt stats (Receivables, Overdue)
      const [debts, activeReturns] = await Promise.all([
        prisma.debt.findMany({
          where: {
            shopId,
            isPaid: false,
            ...(type === 'RECEIVABLE_TRY' && { currency: 'TRY' }),
            ...(type === 'RECEIVABLE_USD' && { currency: 'USD' }),
            ...(type === 'OVERDUE' && {
              dueDate: { lt: new Date() }
            }),
            ...dateFilter
          },
          include: {
            customer: true
          },
          orderBy: { createdAt: "desc" }
        }),
        prisma.returnTicket.findMany({
          where: {
            shopId,
            returnStatus: { in: RETURNED_STATUSES as any }
          },
          select: {
            id: true,
            customerId: true,
            debtId: true,
            saleId: true,
            productId: true,
            quantity: true,
            refundAmount: true,
            refundCurrency: true,
            returnStatus: true,
            ticketNumber: true
          }
        })
      ]);

      const printableDebts = getPrintableDebts(debts, activeReturns).filter((d: any) => !d.isPaid && Number(d.remainingAmount ?? d.amount ?? 0) > 0.01);
      return { success: true, data: serializePrisma(printableDebts) };
    }
  } catch (error) {
    console.error("getDebtStatsDetails error:", error);
    return { success: false, error: "Detay verileri alınamadı." };
  }
}

export async function deleteCustomerPayment(transactionId: string, usdRate?: number) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    const transaction = await prisma.transaction.findUnique({
      where: { id: transactionId, shopId },
      include: { customer: true }
    });

    if (!transaction || !transaction.customerId) {
      return { success: false, error: "İşlem veya müşteri bulunamadı." };
    }

    const { customerId, amount } = transaction;

    let safeUsdRate = usdRate;
    if (!safeUsdRate || safeUsdRate <= 1) {
      try {
        const liveRates = await getCurrentExchangeRates();
        const foundUsd = (liveRates as any)?.usd || (liveRates as any)?.USD;
        const parsed = typeof foundUsd === "string" ? parseFloat(foundUsd.replace(",", ".")) : Number(foundUsd);
        if (Number.isFinite(parsed) && parsed > 1) {
          safeUsdRate = parsed;
        }
      } catch (e) {
        console.error("Error fetching live rates in deleteCustomerPayment fallback:", e);
      }
    }
    if (!safeUsdRate || safeUsdRate <= 1) {
      safeUsdRate = 34.5;
    }

    // 1. Capture Balance BEFORE
    const beforeSummary = await getCustomerDebtSummary(customerId);

    // Fetch all debts and transactions for customer to compute exact allocations
    const allCustomerDebts = await prisma.debt.findMany({
      where: { customerId, shopId },
      orderBy: { createdAt: "asc" }
    });

    const allCustomerTxs = await prisma.transaction.findMany({
      where: { customerId, shopId, type: "INCOME" },
      orderBy: { createdAt: "asc" }
    });

    const allocations = calculatePaymentAllocations(transactionId, allCustomerDebts, allCustomerTxs, safeUsdRate);

    await prisma.$transaction(async (tx) => {
      const txCurrency = transaction.currency || "TRY";
      const { financeAccountId } = transaction;

      let totalRestoredInTxCurrency = 0;

      if (allocations.length > 0) {
        // Precise targeted rollback of the debts that THIS transaction paid
        for (const alloc of allocations) {
          const debt = await tx.debt.findUnique({ where: { id: alloc.debtId } });
          if (!debt) continue;

          const isUSD = (debt.currency || "TRY") === "USD";
          const restoreAmount = isUSD ? alloc.allocatedAmountUSD : alloc.allocatedAmountTRY;
          const currentRemaining = clampRemainingAmount(debt.remainingAmount, debt.amount);
          const maxDebtAmount = normalizeMoney(debt.amount);
          const newRemaining = Math.min(maxDebtAmount, roundMoney(currentRemaining + restoreAmount));

          await tx.debt.update({
            where: { id: debt.id },
            data: {
              remainingAmount: newRemaining,
              isPaid: false
            }
          });

          totalRestoredInTxCurrency += txCurrency === "USD" ? alloc.allocatedAmountUSD : alloc.allocatedAmountTRY;
        }
      } else {
        // Fallback: If no allocations found (e.g. legacy transaction), restore partially/fully paid debts in reverse FIFO
        let amountToRestore = Number(amount);
        for (const debt of sortDebtsForPaymentRollback(allCustomerDebts, txCurrency)) {
          if (amountToRestore <= 0.001) break;

          const debtAmount = normalizeMoney(debt.amount);
          const debtRemaining = clampRemainingAmount(debt.remainingAmount, debt.amount);
          const paidAmountInDebtCurrency = roundMoney(debtAmount - debtRemaining);
          if (paidAmountInDebtCurrency <= 0) continue;

          let amountFromPaymentCurrency = 0;
          let restoreForThisDebt = 0;

          if ((debt.currency || "TRY") === txCurrency) {
            amountFromPaymentCurrency = Math.min(amountToRestore, paidAmountInDebtCurrency);
            restoreForThisDebt = amountFromPaymentCurrency;
          } else if (debt.currency === "USD" && txCurrency === "TRY") {
            const paidInTRY = roundMoney(paidAmountInDebtCurrency * safeUsdRate);
            amountFromPaymentCurrency = Math.min(amountToRestore, paidInTRY);
            restoreForThisDebt = roundMoney(amountFromPaymentCurrency / safeUsdRate);
          } else if ((debt.currency || "TRY") === "TRY" && txCurrency === "USD") {
            const paidInUSD = roundMoney(paidAmountInDebtCurrency / safeUsdRate);
            amountFromPaymentCurrency = Math.min(amountToRestore, paidInUSD);
            restoreForThisDebt = roundMoney(amountFromPaymentCurrency * safeUsdRate);
          }

          if (restoreForThisDebt <= 0.001) continue;
          const newRemaining = clampRemainingAmount(debtRemaining + restoreForThisDebt, debt.amount);

          await tx.debt.update({
            where: { id: debt.id },
            data: {
              remainingAmount: newRemaining,
              isPaid: false
            }
          });

          amountToRestore = roundMoney(amountToRestore - amountFromPaymentCurrency);
          totalRestoredInTxCurrency += amountFromPaymentCurrency;
        }
      }

      // Check if this transaction generated any escrow balance
      const rawTxAmount = Number(amount);
      const excessAmount = Math.max(0, roundMoney(rawTxAmount - totalRestoredInTxCurrency));

      // Handle escrow balance rollback
      const isBalancePayment = !financeAccountId && (transaction.description?.includes("Bakiye") || transaction.description?.includes("Emanet"));

      if (isBalancePayment) {
        const balanceField = txCurrency === "USD" ? "balanceUsd" : "balance";
        await tx.customer.update({
          where: { id: customerId },
          data: { [balanceField]: { increment: amount } }
        });
      } else if (excessAmount > 0.01) {
        const desc = transaction.description || "";
        const isUsdExcessInDesc = desc.includes("$ emanet bakiyeye eklendi");
        const balanceField = (txCurrency === "USD" || isUsdExcessInDesc) ? "balanceUsd" : "balance";

        await tx.customer.update({
          where: { id: customerId },
          data: { [balanceField]: { decrement: excessAmount } }
        });
      }

      if (financeAccountId) {
        await tx.financeAccount.update({
          where: { id: financeAccountId },
          data: { balance: { decrement: amount } }
        });
      }

      await tx.transaction.delete({
        where: { id: transactionId }
      });
    });

    // 2. Capture Balance AFTER
    const afterSummary = await getCustomerDebtSummary(customerId);

    revalidatePath("/veresiye");
    revalidatePath(`/musteriler/${customerId}`);
    revalidateTag(`dashboard-${shopId}`);

    await recordAuditLog({
      action: "DELETE",
      entityType: "FINANCE",
      entityId: transactionId,
      entityName: beforeSummary?.name,
      message: `${beforeSummary?.name || 'Müşteri'} tahsilat kaydı (${amount}${transaction.currency}) sildi/iptal etti.`,
      details: {
        amount: transaction.amount,
        currency: transaction.currency,
        before: beforeSummary,
        after: afterSummary,
        transaction
      }
    });

    return { success: true, before: beforeSummary, after: afterSummary };
  } catch (error: any) {
    console.error("deleteCustomerPayment error:", error);
    return { success: false, error: error?.message || "İşlem geri alınamadı." };
  }
}

export async function updateCustomerPayment(
  transactionId: string,
  newAmount: number,
  description?: string,
  usdRate: number = 1
) {
  try {
    const shopId = await getShopId();
    const transaction = await prisma.transaction.findUnique({
      where: { id: transactionId, shopId }
    });

    if (!transaction || !transaction.customerId) return { success: false, error: "İşlem bulunamadı." };

    const customerId = transaction.customerId;
    const beforeSummary = await getCustomerDebtSummary(customerId);
    const oldAmount = Number(transaction.amount);
    const diff = newAmount - oldAmount; // Change in the payment currency
    const txCurrency = transaction.currency || "TRY";

    await prisma.$transaction(async (tx) => {
      const isBalancePayment = !transaction.financeAccountId && (transaction.description?.includes("Bakiye") || transaction.description?.includes("Emanet"));
      const balanceField = txCurrency === "USD" ? "balanceUsd" : "balance";

      if (isBalancePayment) {
        // This is a usage of balance. Any change in 'amount' directly affects balance in reverse.
        // If amount increases (diff > 0), customer used more from balance -> decrement balance.
        // If amount decreases (diff < 0), customer used less from balance -> increment balance.
        await tx.customer.update({
          where: { id: transaction.customerId! },
          data: { [balanceField]: { decrement: diff } }
        });

        // Now handle the debt change
        if (diff > 0) {
          let remainingDiff = diff;
          const unpaidDebts = await tx.debt.findMany({
            where: { customerId: transaction.customerId!, shopId, isPaid: false },
            orderBy: { createdAt: "asc" }
          });

          for (const debt of sortDebtsForPayment(unpaidDebts, txCurrency)) {
            if (remainingDiff <= 0.001) break;
            const debtRemaining = Number(debt.remainingAmount);
            let toReduce = 0;
            let toApply = 0;

            if (debt.currency === txCurrency) {
              toApply = Math.min(remainingDiff, debtRemaining);
              toReduce = toApply;
            } else if (debt.currency === "USD" && txCurrency === "TRY") {
              const inTRY = roundMoney(debtRemaining * usdRate);
              toApply = Math.min(remainingDiff, inTRY);
              toReduce = roundMoney(toApply / usdRate);
            } else if (debt.currency === "TRY" && txCurrency === "USD") {
              const inUSD = roundMoney(debtRemaining / usdRate);
              toApply = Math.min(remainingDiff, inUSD);
              toReduce = roundMoney(toApply * usdRate);
            }

            if (toReduce > 0.001) {
              await tx.debt.update({
                where: { id: debt.id },
                data: { remainingAmount: { decrement: toReduce }, isPaid: (debtRemaining - toReduce) <= 0.01 }
              });
              remainingDiff = roundMoney(remainingDiff - toApply);
            }
          }
        } else if (diff < 0) {
          let remainingRestore = Math.abs(diff);
          const partiallyPaidDebts = await tx.debt.findMany({
            where: { customerId: transaction.customerId!, shopId },
            orderBy: { updatedAt: "desc" }
          });

          for (const debt of sortDebtsForPaymentRollback(partiallyPaidDebts, txCurrency)) {
            if (remainingRestore <= 0.001) break;
            const paidamt = Number(debt.amount) - Number(debt.remainingAmount);
            if (paidamt <= 0) continue;
            let toRestore = 0;
            let toGap = 0;

            if (debt.currency === txCurrency) {
              toGap = Math.min(remainingRestore, paidamt);
              toRestore = toGap;
            } else if (debt.currency === "USD" && txCurrency === "TRY") {
              const inTRY = roundMoney(paidamt * usdRate);
              toGap = Math.min(remainingRestore, inTRY);
              toRestore = roundMoney(toGap / usdRate);
            } else if (debt.currency === "TRY" && txCurrency === "USD") {
              const inUSD = roundMoney(paidamt / usdRate);
              toGap = Math.min(remainingRestore, inUSD);
              toRestore = roundMoney(toGap * usdRate);
            }

            if (toRestore > 0.001) {
              await tx.debt.update({
                where: { id: debt.id },
                data: { remainingAmount: { increment: toRestore }, isPaid: false }
              });
              remainingRestore = roundMoney(remainingRestore - toGap);
            }
          }
        }
      } else {
        // Normal Payment (Income)
        if (diff > 0) {
          // More money paid: reduce more debt
          let remainingDiff = diff;
          const unpaidDebts = await tx.debt.findMany({
            where: { customerId: transaction.customerId!, shopId, isPaid: false },
            orderBy: { createdAt: "asc" }
          });

          for (const debt of sortDebtsForPayment(unpaidDebts, txCurrency)) {
            if (remainingDiff <= 0.001) break;

            let amountToApplyFromDiff = 0;
            let amountToReduceFromDebt = 0;
            const debtRemaining = Number(debt.remainingAmount);

            if (debt.currency === txCurrency) {
              amountToApplyFromDiff = Math.min(remainingDiff, debtRemaining);
              amountToReduceFromDebt = amountToApplyFromDiff;
            } else if (debt.currency === "USD" && txCurrency === "TRY") {
              const debtRemainingInTRY = roundMoney(debtRemaining * usdRate);
              amountToApplyFromDiff = Math.min(remainingDiff, debtRemainingInTRY);
              amountToReduceFromDebt = roundMoney(amountToApplyFromDiff / usdRate);
            } else if (debt.currency === "TRY" && txCurrency === "USD") {
              const debtRemainingInUSD = roundMoney(debtRemaining / usdRate);
              amountToApplyFromDiff = Math.min(remainingDiff, debtRemainingInUSD);
              amountToReduceFromDebt = roundMoney(amountToApplyFromDiff * usdRate);
            }

            if (amountToReduceFromDebt > 0.001) {
              const newRemaining = Math.max(0, debtRemaining - amountToReduceFromDebt);
              await tx.debt.update({
                where: { id: debt.id },
                data: {
                  remainingAmount: newRemaining,
                  isPaid: newRemaining <= 0.01
                }
              });
              remainingDiff = roundMoney(remainingDiff - amountToApplyFromDiff);
            }
          }

          // If still money left, add to balance
          if (remainingDiff > 0.01) {
            await tx.customer.update({
              where: { id: transaction.customerId! },
              data: { [balanceField]: { increment: remainingDiff } }
            });
          }
        } else if (diff < 0) {
          // Less money paid: reduce from balance first (if there was excess), then restore debt
          let remainingRestore = Math.abs(diff);
          const currentBalance = Number(beforeSummary?.[balanceField] || 0);

          if (currentBalance > 0) {
            const reductionFromBalance = Math.min(remainingRestore, currentBalance);
            await tx.customer.update({
              where: { id: transaction.customerId! },
              data: { [balanceField]: { decrement: reductionFromBalance } }
            });
            remainingRestore -= reductionFromBalance;
          }

          if (remainingRestore > 0.001) {
            const partiallyPaidDebts = await tx.debt.findMany({
              where: { customerId: transaction.customerId!, shopId },
              orderBy: { updatedAt: "desc" }
            });

            for (const debt of sortDebtsForPaymentRollback(partiallyPaidDebts, txCurrency)) {
              if (remainingRestore <= 0.001) break;

              const paidAmtOnDebt = Number(debt.amount) - Number(debt.remainingAmount);
              if (paidAmtOnDebt <= 0) continue;

              let amountToRestoreFromGap = 0;
              let amountToIncreaseOnDebt = 0;

              if (debt.currency === txCurrency) {
                amountToRestoreFromGap = Math.min(remainingRestore, paidAmtOnDebt);
                amountToIncreaseOnDebt = amountToRestoreFromGap;
              } else if (debt.currency === "USD" && txCurrency === "TRY") {
                const paidAmtInTRY = roundMoney(paidAmtOnDebt * usdRate);
                amountToRestoreFromGap = Math.min(remainingRestore, paidAmtInTRY);
                amountToIncreaseOnDebt = roundMoney(amountToRestoreFromGap / usdRate);
              } else if (debt.currency === "TRY" && txCurrency === "USD") {
                const paidAmtInUSD = roundMoney(paidAmtOnDebt / usdRate);
                amountToRestoreFromGap = Math.min(remainingRestore, paidAmtInUSD);
                amountToIncreaseOnDebt = roundMoney(amountToRestoreFromGap * usdRate);
              }

              if (amountToIncreaseOnDebt > 0.001) {
                await tx.debt.update({
                  where: { id: debt.id },
                  data: {
                    remainingAmount: { increment: amountToIncreaseOnDebt },
                    isPaid: false
                  }
                });
                remainingRestore = roundMoney(remainingRestore - amountToRestoreFromGap);
              }
            }
          }

          if (remainingRestore > 0.01) {
            await tx.customer.update({
              where: { id: transaction.customerId! },
              data: { [balanceField]: { decrement: remainingRestore } }
            });
          }
        }
      }

      // Update Account
      if (transaction.financeAccountId && diff !== 0) {
        await tx.financeAccount.update({
          where: { id: transaction.financeAccountId },
          data: { balance: { increment: diff } }
        });
      }

      // Update Transaction
      await tx.transaction.update({
        where: { id: transactionId },
        data: {
          amount: newAmount,
          ...(description && { description })
        }
      });
    });

    revalidatePath("/veresiye");
    revalidatePath(`/musteriler/${transaction.customerId}`);

    const afterSummary = await getCustomerDebtSummary(transaction.customerId);

    return { success: true, before: beforeSummary, after: afterSummary };
  } catch (error: any) {
    console.error("updateCustomerPayment error:", error);
    return { success: false, error: error?.message || "Güncelleme yapılamadı." };
  }
}

/**
 * Calculates a comprehensive summary of a customer's debt and balance.
 */
export async function getCustomerDebtSummary(customerId: string) {
  try {
    const shopId = await getShopId();
    const [customer, debts] = await Promise.all([
      prisma.customer.findUnique({
        where: { id: customerId }
      }),
      prisma.debt.findMany({
        where: { customerId, shopId, isPaid: false }
      })
    ]);

    if (!customer) throw new Error("Customer not found");

    let totalTRY = 0;
    let totalUSD = 0;

    debts.forEach(d => {
      const remaining = Number(d.remainingAmount || 0);
      if (d.currency === "USD") totalUSD += remaining;
      else totalTRY += remaining;
    });

    return {
      totalRemainingTRY: Math.round(totalTRY),
      totalRemainingUSD: Number(totalUSD.toFixed(2)),
      balance: Number(customer.balance || 0),
      balanceUsd: Number(customer.balanceUsd || 0),
      name: customer.name
    };
  } catch (error) {
    console.error("getCustomerDebtSummary error:", error);
    return null;
  }
}

export async function addReconciliationNote(data: { customerId: string; note: string }) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    if (!shopId) return { success: false, error: "Yetkisiz işlem." };

    await prisma.$transaction(async (tx) => {
      // Create a zero-amount debt to act as a reconciliation marker in history
      const newDebt = await tx.debt.create({
        data: {
          customerId: data.customerId,
          amount: 0,
          remainingAmount: 0,
          currency: "TRY",
          isPaid: true,
          notes: `[MUTABAKAT] ${data.note}`,
          description: "Hesap Mutabakatı",
          shopId
        }
      });

      await tx.transaction.create({
        data: {
          type: "INCOME",
          amount: 0,
          currency: "TRY",
          description: `[MUTABAKAT] ${data.note}`,
          paymentMethod: "DEBT",
          userId,
          shopId,
          customerId: data.customerId,
          debtId: newDebt.id,
          category: "Mutabakat",
        }
      });
    });

    revalidatePath("/veresiye");
    return { success: true };
  } catch (error) {
    console.error("addReconciliationNote error:", error);
    return { success: false, error: "Mutabakat eklenemedi." };
  }
}

/**
 * Refunds a customer's excess balance (emanet iadesi).
 */
export async function refundCustomerBalance(data: {
  customerId: string;
  amount: number;
  currency: string;
  accountId?: string;
  notes?: string;
}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    const { customerId, amount, currency, accountId, notes } = data;

    if (amount <= 0) return { success: false, error: "Geçerli bir tutar giriniz." };

    const customer = await prisma.customer.findUnique({
      where: { id: customerId }
    });

    if (!customer) return { success: false, error: "Müşteri bulunamadı." };

    const balanceField = currency === "USD" ? "balanceUsd" : "balance";
    const currentBalance = Number(customer[balanceField] || 0);

    if (currentBalance < amount) {
      return { success: false, error: `Yetersiz bakiye. Maksimum iade edilebilir: ${currentBalance}` };
    }

    await prisma.$transaction(async (tx) => {
      // 1. Decrease customer balance
      await tx.customer.update({
        where: { id: customerId },
        data: { [balanceField]: { decrement: amount } }
      });

      // 2. Determine target account
      let targetAccountId = accountId;
      if (!targetAccountId) {
        const account = await tx.financeAccount.findFirst({
          where: { type: "CASH", shopId, isActive: true },
          orderBy: { isDefault: "desc" }
        });
        targetAccountId = account?.id;
      }

      // 3. Create expense transaction
      await tx.transaction.create({
        data: {
          type: "EXPENSE",
          amount: amount,
          currency: currency,
          description: notes || `Müşteri Emanet (Bakiye) İadesi`,
          paymentMethod: "CASH",
          financeAccountId: targetAccountId,
          userId,
          shopId,
          customerId,
          category: "Müşteri Ödemesi"
        }
      });

      // 4. Update finance account balance
      if (targetAccountId) {
        await tx.financeAccount.update({
          where: { id: targetAccountId },
          data: { balance: { decrement: amount } }
        });
      }
    });

    revalidatePath("/veresiye");
    revalidatePath(`/musteriler/${customerId}`);
    
    return { success: true };
  } catch (error: any) {
    console.error("refundCustomerBalance error:", error);
    return { success: false, error: error?.message || "Emanet iadesi başarısız oldu." };
  }
}

export async function deleteVeresiyeCustomers(data: {
  customerIds: string[];
  stockMode: "RESTORE_STOCK" | "KEEP_SOLD";
  balanceMode: "NONE" | "FULL" | "MANUAL";
  manualAmountTRY?: number;
  accountId?: string;
  usdRate?: number;
}) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    const uniqueCustomerIds = Array.from(new Set((data.customerIds || []).filter(Boolean)));
    if (uniqueCustomerIds.length === 0) {
      return { success: false, error: "Silinecek müşteri seçilmedi." };
    }

    const safeUsdRate = Number(data.usdRate) > 0 ? Number(data.usdRate) : 35;

    const result = await prisma.$transaction(async (tx) => {
      const debts = await tx.debt.findMany({
        where: { shopId, customerId: { in: uniqueCustomerIds } },
        include: {
          customer: { select: { id: true, name: true } },
          sale: {
            include: {
              items: true,
            },
          },
        },
      });

      const debtIds = debts.map((d) => d.id);
      const saleIds = Array.from(new Set(debts.map((d) => d.saleId).filter((id): id is string => Boolean(id))));
      const customerNames = Array.from(new Set(debts.map((d) => d.customer?.name).filter(Boolean))).join(", ");

      let totalRemainingTRY = 0;
      for (const d of debts) {
        if (d.isPaid) continue;
        const rem = Math.max(0, Number(d.remainingAmount || 0));
        if (rem <= 0) continue;
        totalRemainingTRY += d.currency === "USD" ? rem * safeUsdRate : rem;
      }
      totalRemainingTRY = Math.round(totalRemainingTRY * 100) / 100;

      let creditAmountTRY = 0;
      if (data.balanceMode === "FULL") {
        creditAmountTRY = totalRemainingTRY;
      } else if (data.balanceMode === "MANUAL") {
        creditAmountTRY = Math.max(0, Math.round(Number(data.manualAmountTRY || 0) * 100) / 100);
      }

      if (data.stockMode === "RESTORE_STOCK" && saleIds.length > 0) {
        const productRestores = new Map<string, number>();
        for (const d of debts) {
          if (!d.sale?.items?.length) continue;
          for (const item of d.sale.items) {
            if (!item.productId || item.quantity <= 0) continue;
            productRestores.set(item.productId, (productRestores.get(item.productId) || 0) + item.quantity);
          }
        }

        for (const [productId, qty] of Array.from(productRestores.entries())) {
          await tx.product.update({
            where: { id: productId },
            data: { stock: { increment: qty } },
          });
          await tx.inventoryLog.create({
            data: {
              productId,
              shopId,
              userId,
              type: "RETURN",
              quantity: qty,
              notes: `Veresiye silme - stok iadesi (${customerNames || "Müşteri"})`,
            },
          });
        }

        await tx.inventoryMovement.deleteMany({
          where: { shopId, saleId: { in: saleIds } },
        });
        await tx.saleItem.deleteMany({
          where: { shopId, saleId: { in: saleIds } },
        });
        await tx.transaction.deleteMany({
          where: { shopId, saleId: { in: saleIds }, paymentMethod: "DEBT" },
        });
        await tx.sale.updateMany({
          where: { shopId, id: { in: saleIds } },
          data: { finalAmount: 0, totalAmount: 0 },
        });
      }

      if (debtIds.length > 0) {
        await tx.transaction.updateMany({
          where: { shopId, debtId: { in: debtIds } },
          data: { debtId: null },
        });
        await tx.inventoryMovement.updateMany({
          where: { shopId, debtId: { in: debtIds } },
          data: { debtId: null },
        });
        await tx.debt.deleteMany({
          where: { shopId, id: { in: debtIds } },
        });
      }

      if (creditAmountTRY > 0) {
        let targetAccountId = data.accountId;
        if (!targetAccountId) {
          const fallbackAccount = await tx.financeAccount.findFirst({
            where: { shopId, isActive: true },
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          });
          targetAccountId = fallbackAccount?.id;
        }

        if (targetAccountId) {
          const updatedAccount = await tx.financeAccount.update({
            where: { id: targetAccountId },
            data: {
              balance: { increment: creditAmountTRY },
              availableBalance: { increment: creditAmountTRY },
            },
          });

          await tx.transaction.create({
            data: {
              type: "INCOME",
              amount: creditAmountTRY,
              currency: "TRY",
              description: `Veresiye Silme - Kasa Aktarımı (${customerNames || `${uniqueCustomerIds.length} Müşteri`})`,
              paymentMethod: updatedAccount.type === "BANK" ? "TRANSFER" : updatedAccount.type === "POS" ? "CARD" : "CASH",
              financeAccountId: targetAccountId,
              userId,
              shopId,
              customerId: uniqueCustomerIds.length === 1 ? uniqueCustomerIds[0] : null,
              category: "Tahsilat",
            },
          });
        }
      }

      return {
        deletedDebtCount: debtIds.length,
        customerCount: uniqueCustomerIds.length,
        customerNames,
        totalRemainingTRY,
        creditAmountTRY,
      };
    });

    revalidatePath("/veresiye");
    revalidatePath("/stok");
    revalidatePath("/satis/kasa");
    revalidatePath("/satis/gecmis");
    revalidatePath("/raporlar");
    revalidateTag(`dashboard-${shopId}`);

    await recordAuditLog({
      action: "DELETE",
      entityType: "FINANCE",
      entityId: uniqueCustomerIds.join(","),
      entityName: result.customerNames || `${result.customerCount} Müşteri`,
      message: `${result.customerCount} veresiye müşterisi silindi (${result.deletedDebtCount} borç kaydı). Stok: ${data.stockMode}, Kasa Aktarımı: ₺${result.creditAmountTRY.toLocaleString("tr-TR")}`,
      details: { ...data, ...result },
    });

    return { success: true, ...result };
  } catch (error: any) {
    console.error("deleteVeresiyeCustomers error:", error);
    return { success: false, error: error?.message || "Veresiye müşterileri silinemedi." };
  }
}
