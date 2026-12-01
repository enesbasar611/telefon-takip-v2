"use server";
import { unstable_cache } from "next/cache";
import { Role, CommissionStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { serializePrisma, formatName } from "@/lib/utils";
import { revalidatePath, revalidateTag } from "next/cache";
import { getShopId, getUserId, auth } from "@/lib/auth";
import bcrypt from "bcryptjs";
import { getDefaultStaffPermissions } from "@/lib/staff-permissions";
import { recordAuditLog } from "./audit-actions";
import { createStaffArchive } from "./staff-finance-actions";

const STAFF_MANAGER_ROLES = new Set<Role>([
    Role.SUPER_ADMIN,
    Role.SHOP_MANAGER,
    Role.ADMIN,
    Role.MANAGER,
]);

const SHOP_OWNER_ROLES = new Set<Role>([
    Role.SUPER_ADMIN,
    Role.SHOP_MANAGER,
    Role.ADMIN,
]);

async function requireStaffManager() {
    const session = await auth();
    const shopId = await getShopId();
    const role = session?.user?.role as Role | undefined;
    if (!session?.user?.id || !shopId || !role || !STAFF_MANAGER_ROLES.has(role)) {
        throw new Error("Bu işlem için personel yönetimi yetkisi gereklidir.");
    }
    return { session, shopId, userId: session.user.id, role };
}

function sanitizeStaffForClient(user: any) {
    if (!user) return user;
    const { password, verificationCode, lastVerificationSent, ...safeUser } = user;
    return {
        ...safeUser,
        hasPassword: Boolean(password),
    };
}

/**
 * Yardımcı: Ortak revalidasyon işlemleri
 */
async function triggerStaffRevalidate(shopId: string) {
    revalidatePath("/personel");
    revalidateTag(`staff-${shopId}`);
}

/**
 * Checks if a user has an active leave today.
 */
export async function checkActiveLeave(userId: string) {
    try {
        const shopId = await getShopId();
        const now = new Date();
        const activeLeave = await prisma.leaveRequest.findFirst({
            where: { userId, shopId, startDate: { lte: now }, endDate: { gte: now } }
        });
        return { isLeave: !!activeLeave, leave: activeLeave ? serializePrisma(activeLeave) : null };
    } catch (error) {
        return { isLeave: false, leave: null };
    }
}

/**
 * Personel listesini detaylı getirir
 */
export const getStaff = async (shopId?: string) => {
    const finalShopId = shopId || await getShopId();
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    try {
        const staff = await prisma.user.findMany({
            where: { shopId: finalShopId },
            include: {
                assignedTickets: { where: { status: "DELIVERED", shopId: finalShopId, updatedAt: { gte: startOfMonth } } },
                sales: { where: { shopId: finalShopId, createdAt: { gte: startOfMonth } } },
                staffCommissions: { where: { shopId: finalShopId, status: CommissionStatus.APPROVED, createdAt: { gte: startOfMonth } } },
                shortageTasks: { where: { shopId: finalShopId } },
                leaveRequests: { where: { shopId: finalShopId } }
            },
            orderBy: { createdAt: "desc" }
        });
        return serializePrisma(staff.map(sanitizeStaffForClient));
    } catch (error) {
        console.error("getStaff error:", error);
        return [];
    }
};

/**
 * Hafif personel listesi
 */
export const getStaffShell = async (shopId?: string) => {
    const finalShopId = shopId || await getShopId();
    return unstable_cache(
        async () => {
            const staff = await prisma.user.findMany({
                where: { shopId: finalShopId },
                select: { id: true, name: true, surname: true, role: true },
                orderBy: { createdAt: "desc" }
            });
            return serializePrisma(staff);
        },
        [`staff-shell-${finalShopId}`],
        { tags: [`staff-${finalShopId}`], revalidate: 3600 }
    )();
};

/**
 * Mevcut kullanıcı profilini getirir
 */
export async function getProfile() {
    try {
        const userId = await getUserId();
        const shopId = await getShopId(false);
        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: {
                shop: true,
                ...(shopId ? {
                    assignedTickets: {
                        where: { shopId },
                        orderBy: { createdAt: 'desc' },
                        take: 10,
                        include: { customer: { select: { name: true } } }
                    }
                } : {})
            }
        });
        if (!user) return null;
        return serializePrisma({ ...user, hasPassword: !!user.password });
    } catch (error) {
        return null;
    }
}

/**
 * Yeni personel oluşturur
 */
export async function createStaff(data: any) {
    try {
        const { shopId, role: callerRole } = await requireStaffManager();

        if (data.role === Role.SUPER_ADMIN && callerRole !== Role.SUPER_ADMIN) {
            return { success: false, error: "Yetki yetersiz." };
        }
        if ((data.role === Role.ADMIN || data.role === Role.SHOP_MANAGER) && !SHOP_OWNER_ROLES.has(callerRole)) {
            return { success: false, error: "Yönetici hesabı oluşturma yetkiniz yok." };
        }

        const rawPassword = typeof data.password === "string" ? data.password.trim() : "";
        if (rawPassword.length < 6) {
            return { success: false, error: "Personel şifresi en az 6 karakter olmalıdır." };
        }

        const normalizedEmail = String(data.email || "").trim().toLowerCase();
        if (!normalizedEmail) {
            return { success: false, error: "Geçerli bir e-posta adresi giriniz." };
        }
        const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
        if (existing) return { success: false, error: "Bu e-posta zaten kullanımda." };

        const hashedPassword = await bcrypt.hash(rawPassword, 10);
        const defaults = getDefaultStaffPermissions(data.role);

        const user = await (prisma.user as any).create({
            data: {
                name: formatName(data.name),
                surname: data.surname ? formatName(data.surname) : undefined,
                email: normalizedEmail,
                phone: data.phone?.replace(/\D/g, ''),
                image: data.image,
                role: data.role,
                password: hashedPassword,
                canSell: data.canSell ?? defaults.canSell,
                canService: data.canService ?? defaults.canService,
                canStock: data.canStock ?? defaults.canStock,
                canFinance: data.canFinance ?? defaults.canFinance,
                canDelete: data.canDelete ?? defaults.canDelete,
                canEdit: data.canEdit ?? defaults.canEdit,
                baseSalary: Number(data.baseSalary || 0),
                salaryCurrency: data.salaryCurrency || "TRY",
                salaryPaymentDay: Math.min(31, Math.max(1, Number(data.salaryPaymentDay || 1))),
                serviceCommissionAmount: Number(data.serviceCommissionAmount || 0),
                isApproved: true,
                shopId
            }
        });

        await triggerStaffRevalidate(shopId);
        await recordAuditLog({
            action: "CREATE", entityType: "STAFF", entityId: user.id,
            entityName: `${user.name || ""} ${user.surname || ""}`.trim() || undefined,
            message: `${user.name} personeli eklendi.`
        });

        return { success: true, user: serializePrisma(sanitizeStaffForClient(user)) };
    } catch (error: any) {
        return { success: false, error: error?.message || "Personel eklenemedi." };
    }
}

/**
 * Personel bilgilerini günceller
 */
export async function updateStaff(userId: string, data: any) {
    try {
        const { shopId, userId: callerId, role: callerRole } = await requireStaffManager();
        const target = await prisma.user.findUnique({ where: { id: userId, shopId } });

        if (!target) return { success: false, error: "Personel bulunamadı." };
        if (target.role === Role.SUPER_ADMIN && callerId !== userId && callerRole !== Role.SUPER_ADMIN) {
            return { success: false, error: "Süper Admin yetkisi korunuyor." };
        }
        if (data.role === Role.SUPER_ADMIN && callerRole !== Role.SUPER_ADMIN) {
            return { success: false, error: "Süper Admin rolü atanamaz." };
        }
        if ((data.role === Role.ADMIN || data.role === Role.SHOP_MANAGER) && !SHOP_OWNER_ROLES.has(callerRole)) {
            return { success: false, error: "Yönetici rolü atama yetkiniz yok." };
        }
        if (typeof data.isApproved === "boolean" && !data.isApproved && callerId === userId) {
            return { success: false, error: "Kendi hesabınızı pasife alamazsınız." };
        }

        const updateData: any = {};
        if (data.name !== undefined) updateData.name = formatName(data.name);
        if (data.surname !== undefined) updateData.surname = data.surname ? formatName(data.surname) : null;
        if (data.email !== undefined) {
            const nextEmail = String(data.email).trim().toLowerCase();
            if (nextEmail && nextEmail !== target.email?.toLowerCase()) {
                const emailOwner = await prisma.user.findUnique({ where: { email: nextEmail }, select: { id: true } });
                if (emailOwner && emailOwner.id !== userId) {
                    return { success: false, error: "Bu e-posta başka bir kullanıcıda kayıtlı." };
                }
                updateData.email = nextEmail;
            }
        }
        if (data.phone !== undefined) updateData.phone = data.phone ? String(data.phone).replace(/\D/g, '') : null;
        if (data.image !== undefined) updateData.image = data.image;
        if (data.role !== undefined) updateData.role = data.role;
        if (typeof data.canSell === "boolean") updateData.canSell = data.canSell;
        if (typeof data.canService === "boolean") updateData.canService = data.canService;
        if (typeof data.canStock === "boolean") updateData.canStock = data.canStock;
        if (typeof data.canFinance === "boolean") updateData.canFinance = data.canFinance;
        if (typeof data.canDelete === "boolean") updateData.canDelete = data.canDelete;
        if (typeof data.canEdit === "boolean") updateData.canEdit = data.canEdit;
        if (typeof data.isApproved === "boolean") updateData.isApproved = data.isApproved;
        if (data.baseSalary !== undefined) updateData.baseSalary = Math.max(0, Number(data.baseSalary || 0));
        if (data.salaryCurrency !== undefined) updateData.salaryCurrency = data.salaryCurrency === "USD" ? "USD" : "TRY";
        if (data.salaryPaymentDay !== undefined) updateData.salaryPaymentDay = Math.min(31, Math.max(1, Number(data.salaryPaymentDay || 1)));
        if (data.serviceCommissionAmount !== undefined) updateData.serviceCommissionAmount = Math.max(0, Number(data.serviceCommissionAmount || 0));

        if (typeof data.password === "string" && data.password.trim().length > 0) {
            if (data.password.trim().length < 6) {
                return { success: false, error: "Yeni şifre en az 6 karakter olmalıdır." };
            }
            updateData.password = await bcrypt.hash(data.password.trim(), 10);
        }

        await (prisma.user as any).update({ where: { id: userId, shopId }, data: updateData });

        await triggerStaffRevalidate(shopId);
        await recordAuditLog({
            action: "UPDATE", entityType: "STAFF", entityId: userId,
            entityName: `${target.name || ""} ${target.surname || ""}`.trim() || undefined,
            message: `${target.name} personeli güncellendi.`
        });

        return { success: true };
    } catch (error: any) {
        return { success: false, error: error?.message || "Güncelleme başarısız." };
    }
}

/**
 * Personel silme öncesi kontrol
 */
export async function checkStaffDeletion(userId: string) {
    try {
        const shopId = await getShopId();
        const user = await prisma.user.findUnique({
            where: { id: userId, shopId },
            include: {
                _count: {
                    select: {
                        assignedTickets: { where: { status: { not: "DELIVERED" } } },
                        shortageTasks: { where: { isResolved: false } }
                    }
                }
            }
        });
        if (!user) return { success: false, error: "Kullanıcı bulunamadı." };
        const pendingTasks = user._count.assignedTickets + user._count.shortageTasks;
        return { success: true, hasPendingTasks: pendingTasks > 0, pendingTasks, role: user.role };
    } catch (error) {
        return { success: false, error: "Kontrol yapılamadı." };
    }
}

/**
 * 3 FAZLI PERSONEL SİLME SİSTEMİ (Transaction Safety)
 */
export async function deleteStaff(userId: string, options?: any) {
    try {
        const { shopId, userId: callerId, role: callerRole } = await requireStaffManager();
        if (callerId === userId) return { success: false, error: "Kendi hesabınızı silemezsiniz." };

        const targetUser = await prisma.user.findUnique({ where: { id: userId, shopId } });
        if (!targetUser) return { success: false, error: "Personel bulunamadı." };
        if (targetUser.role === Role.SUPER_ADMIN && callerRole !== Role.SUPER_ADMIN) {
            return { success: false, error: "Süper Admin silinemez." };
        }

        // FAZ 1: Arşiv ve Maaş Ödemesi
        await createStaffArchive(userId, undefined, { employmentEndedAt: new Date(), closeReason: "STAFF_DELETE" });

        if (options?.salaryPayment?.amount > 0) {
            const acc = await prisma.financeAccount.findFirst({
                where: { id: options.salaryPayment.accountId, shopId }
            });
            if (acc) {
                const bal = Number(acc.balance) - Number(options.salaryPayment.amount);
                await prisma.transaction.create({
                    data: {
                        type: "EXPENSE",
                        amount: Number(options.salaryPayment.amount),
                        description: options.salaryPayment.description,
                        category: "MAAŞ",
                        paymentMethod: acc.type === "CASH" ? "CASH" : "TRANSFER",
                        financeAccountId: acc.id,
                        userId: callerId,
                        shopId,
                        runningBalance: bal
                    }
                });
                await prisma.financeAccount.update({
                    where: { id: acc.id },
                    data: { balance: bal, availableBalance: acc.type === "CREDIT_CARD" ? (Number(acc.limit || 0) - bal) : bal }
                });
            }
        }

        // FAZ 2: Parametreli Prisma Transaction (SQL Injection korumalı)
        await prisma.$transaction(async (tx) => {
            if (options?.action === 'TRANSFER' && options.transferToId) {
                await tx.shortageItem.updateMany({ where: { assignedToId: userId, shopId, isResolved: false }, data: { assignedToId: options.transferToId } });
                await tx.serviceTicket.updateMany({ where: { technicianId: userId, shopId, status: { not: "DELIVERED" } }, data: { technicianId: options.transferToId } });
            } else if (options?.action === 'DELETE_ALL') {
                await tx.shortageItem.deleteMany({ where: { assignedToId: userId, shopId, isResolved: false } });
            } else {
                await tx.shortageItem.updateMany({ where: { assignedToId: userId, shopId, isResolved: false }, data: { assignedToId: null } });
                await tx.serviceTicket.updateMany({ where: { technicianId: userId, shopId, status: { not: "DELIVERED" } }, data: { technicianId: null } });
            }

            await Promise.all([
                tx.transaction.updateMany({ where: { userId, shopId }, data: { userId: null } }),
                tx.sale.updateMany({ where: { userId, shopId }, data: { userId: null } }),
                tx.returnTicket.updateMany({ where: { userId, shopId }, data: { userId: null } }),
                tx.inventoryLog.updateMany({ where: { userId, shopId }, data: { userId: null } }),
                tx.serviceTicket.updateMany({ where: { createdById: userId, shopId }, data: { createdById: null } }),
                tx.serviceTicket.updateMany({ where: { technicianId: userId, shopId }, data: { technicianId: null } }),
                tx.dailySession.updateMany({ where: { openedById: userId, shopId }, data: { openedById: null } }),
                tx.dailySession.updateMany({ where: { closedById: userId, shopId }, data: { closedById: null } }),
                tx.purchaseOrder.updateMany({ where: { responsibleId: userId, shopId }, data: { responsibleId: null } }),
                tx.reminder.updateMany({ where: { assignedTo: userId, shopId }, data: { assignedTo: null } }),
                tx.auditLog.updateMany({ where: { userId, shopId }, data: { userId: null } }),
                (tx as any).monthlyStaffArchive.updateMany({ where: { userId, shopId }, data: { userId: null } }),
            ]);

            await tx.staffCommission.deleteMany({ where: { userId, shopId } });
            await tx.staffExpense.deleteMany({ where: { userId, shopId } });
            await tx.leaveRequest.deleteMany({ where: { userId, shopId } });
            await tx.user.delete({ where: { id: userId, shopId } });
        }, { timeout: 30000 });

        // FAZ 3: Temizlik
        await triggerStaffRevalidate(shopId);
        await recordAuditLog({
            action: "DELETE",
            entityType: "STAFF",
            entityId: userId,
            entityName: `${targetUser.name || ""} ${targetUser.surname || ""}`.trim() || undefined,
            message: "Personel silindi."
        });
        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

/**
 * Personel performansı
 */
export async function getStaffPerformance(userId?: string) {
    try {
        const shopId = await getShopId();
        const uid = userId === "current" || !userId ? await getUserId() : userId;
        const user = await prisma.user.findUnique({
            where: { id: uid, shopId },
            include: { assignedTickets: { where: { status: "DELIVERED", shopId } }, sales: { where: { shopId } } }
        });
        if (!user) return null;
        const rev = user.assignedTickets.reduce((s, t) => s + Number(t.actualCost || 0), 0) + user.sales.reduce((s, sl) => s + Number(sl.finalAmount || 0), 0);
        return { serviceCount: user.assignedTickets.length, saleCount: user.sales.length, totalRevenue: rev, commission: rev * (Number(user.commissionRate || 0) / 100) };
    } catch (error) { return null; }
}

function formatLogs(svc: any[], sls: any[], adt: any[]) {
    return [
        ...svc.map(l => ({ id: l.id, type: 'service', user: l.ticket.technician || { name: 'Sitem' }, message: `güncelleme: #${l.ticket.ticketNumber}`, createdAt: l.createdAt })),
        ...sls.map(s => ({ id: s.id, type: 'sale', user: s.user || { name: 'Sistem' }, message: `satış: ${Number(s.finalAmount).toLocaleString()} TL`, createdAt: s.createdAt })),
        ...adt.map(a => ({ id: a.id, type: 'audit', user: a.user || { name: 'Sistem' }, message: a.message, createdAt: a.createdAt }))
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function getStaffLogs(page = 1, limit = 10, search?: string, date?: string) {
    try {
        const shopId = await getShopId();
        const where: any = { shopId };
        if (date) {
            const d = new Date(date); d.setHours(0, 0, 0, 0);
            where.createdAt = { gte: d, lte: new Date(d.getTime() + 86400000) };
        }
        const [svc, sls, adt] = await Promise.all([
            prisma.serviceLog.findMany({ where, take: 100, orderBy: { createdAt: "desc" }, include: { ticket: { include: { technician: { select: { id: true, name: true, surname: true } } } } } }),
            prisma.sale.findMany({ where, take: 100, orderBy: { createdAt: "desc" }, include: { user: { select: { id: true, name: true, surname: true } } } }),
            prisma.auditLog.findMany({ where, take: 100, orderBy: { createdAt: "desc" }, include: { user: { select: { id: true, name: true, surname: true } } } })
        ]);
        let logs = formatLogs(svc, sls, adt);
        if (search) logs = logs.filter(l => l.user?.name?.toLowerCase().includes(search.toLowerCase()) || l.message.toLowerCase().includes(search.toLowerCase()));
        return { success: true, logs: serializePrisma(logs.slice((page - 1) * limit, page * limit)), totalPages: Math.ceil(logs.length / limit), total: logs.length };
    } catch (error) { return { success: false, logs: [], totalPages: 0, total: 0 }; }
}

export { getStaffLogs as getAllLogs };

export async function updateProfile(data: any) {
    try {
        const uid = await getUserId();
        const shopId = await getShopId();
        const updated = await prisma.user.update({ where: { id: uid, shopId }, data: { name: data.name, surname: data.surname, phone: data.phone, image: data.image } });
        revalidatePath("/(dashboard)/profil");
        return { success: true, user: serializePrisma(updated) };
    } catch (error) { return { success: false }; }
}

export async function updatePassword(data: any) {
    try {
        const uid = await getUserId();
        const user = await prisma.user.findUnique({ where: { id: uid } });
        if (!user || (user.password && !await bcrypt.compare(data.old, user.password))) return { success: false, error: "Şifre hatalı" };
        await prisma.user.update({ where: { id: uid }, data: { password: await bcrypt.hash(data.new, 10) } });
        return { success: true };
    } catch (error) { return { success: false }; }
}

export async function updateDashboardLayout(l: any) {
    try {
        const uid = await getUserId();
        if (!uid) return { success: false, error: "Oturum bulunamadı." };
        const { sanitizeLayoutPayloadForServer } = await import("@/lib/dashboard-layout");
        const sanitized = sanitizeLayoutPayloadForServer(l);
        await prisma.user.update({
            where: { id: uid },
            data: { dashboardLayout: sanitized as any }
        });
        revalidatePath("/dashboard");
        revalidatePath("/", "layout");
        return { success: true, layout: sanitized };
    } catch (error) {
        console.error("Layout update error:", error);
        return { success: false };
    }
}

export async function assignLeave(d: any) {
    try {
        const { shopId: sid } = await requireStaffManager();
        await prisma.leaveRequest.create({ data: { ...d, shopId: sid } });
        await triggerStaffRevalidate(sid);
        return { success: true };
    } catch (error) { return { success: false }; }
}

export async function deleteLeave(id: string) {
    try {
        const { shopId: sid } = await requireStaffManager();
        await prisma.leaveRequest.delete({ where: { id, shopId: sid } });
        await triggerStaffRevalidate(sid);
        return { success: true };
    } catch (error) { return { success: false }; }
}

export async function getMonthlyStaffReport(m?: number, y?: number) {
    try {
        const sid = await getShopId();
        const now = new Date();
        const start = new Date(y || now.getFullYear(), (m || now.getMonth() + 1) - 1, 1);
        const end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59);
        const staff = await prisma.user.findMany({
            where: { shopId: sid },
            include: {
                leaveRequests: { where: { shopId: sid, OR: [{ startDate: { lte: end }, endDate: { gte: start } }] } },
                sales: { where: { shopId: sid, createdAt: { gte: start, lte: end } } },
                assignedTickets: { where: { shopId: sid, status: "DELIVERED", createdAt: { gte: start, lte: end } } }
            }
        });
        const report = staff.map(u => {
            const rev = u.sales.reduce((acc, s) => acc + Number(s.finalAmount || 0), 0) + u.assignedTickets.reduce((acc, t) => acc + Number(t.actualCost || 0), 0);
            return { userId: u.id, name: `${u.name} ${u.surname || ""}`.trim(), role: u.role, salesCount: u.sales.length, serviceCount: u.assignedTickets.length, totalRevenue: rev, commission: rev * (Number(u.commissionRate || 0) / 100) };
        });
        return { success: true, report: serializePrisma(report) };
    } catch (error) { return { success: false }; }
}

export async function updateRoleTemplate(role: Role, p: any) {
    try {
        await requireStaffManager();
        const res = await (prisma as any).rolePermission.upsert({ where: { role }, update: p, create: { role, ...p } });
        revalidatePath("/personel");
        return { success: true, template: serializePrisma(res) };
    } catch (error) { return { success: false }; }
}

export async function getRoleTemplates() {
    try { return serializePrisma(await (prisma as any).rolePermission.findMany()); } catch (error) { return []; }
}
