"use server";
import prisma from "@/lib/prisma";
import { serializePrisma } from "@/lib/utils";
import { formatTitleCase, formatUppercase } from "@/lib/formatters";
import { revalidatePath, revalidateTag } from "next/cache";
import { addShortageItem } from "./shortage-actions";
import { getShopId, getUserId, auth } from "@/lib/auth";
import { buildProductSearchOrConditions } from "@/lib/inventory/product-search";
import { productSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/rate-limit";
import { generateProductBarcode } from "@/lib/barcode-utils";
import { z } from "zod";
import { recordAuditLog } from "./audit-actions";
import { revalidateSmartReplenishment } from "@/lib/inventory/replenishment-cache";
import { decrementProductStockSafely } from "@/lib/inventory/stock-guards";
import { generateSaleNumber } from "./sale-actions";
import { getExchangeRates } from "@/lib/actions/currency-actions";


async function checkStockAndAddShortage(productId: string, productName: string) {
  const shopId = await getShopId();
  if (!shopId) return;
  const product = await prisma.product.findUnique({ where: { id: productId, shopId } });
  if (product && product.stock <= product.criticalStock) {
    await addShortageItem({
      productId: productId,
      name: productName,
      quantity: 1,
      notes: product.stock <= 0 ? "Otomatik: Stok tükendi." : `Otomatik: Kritik stok seviyesine ulaşıldı (${product.stock} adet kaldı).`
    });
  }
}

import { cache } from "react";


export const getAllProductsForCategoriesUI = cache(async function getAllProductsForCategoriesUI() {
  try {
    const shopId = await getShopId();
    if (!shopId) return [];
    const products = await prisma.product.findMany({
      where: { shopId, isDeleted: false },
      select: {
        id: true,
        name: true,
        categoryId: true,
        stock: true,
        buyPrice: true,
        sellPrice: true,
        buyPriceUsd: true,
        sellPriceUsd: true,
        attributes: true
      },
      orderBy: { createdAt: "desc" }
    });
    return serializePrisma(products);
  } catch (error) {
    console.error("Kategori Ürünleri Getirme Hatası:", error);
    return [];
  }
});


export const getProducts = cache(async function getProducts(options: {
  id?: string,
  search?: string,
  categoryId?: string,
  categoryName?: string,
  supplierId?: string,
  location?: string,
  minPrice?: number,
  maxPrice?: number,
  minStock?: number,
  maxStock?: number,
  isCritical?: boolean,
  outOfStock?: boolean,
  inStock?: boolean,
  currency?: "TL" | "USD",
  sort?: string,
  page?: number,
  pageSize?: number
} = {}) {
  const {
    id,
    categoryId,
    categoryName,
    supplierId,
    location,
    page,
    pageSize,
    search,
    minPrice,
    maxPrice,
    minStock,
    maxStock,
    isCritical,
    outOfStock,
    inStock,
    currency,
    sort
  } = options;

  try {
    const shopId = await getShopId();
    if (!shopId) return { products: [], totalCount: 0 };
    const where: any = { shopId, isDeleted: false };
    const andConditions: any[] = [];

    if (id) {
      where.id = id;
    } else {
      if (categoryId && categoryId !== "ALL") where.categoryId = categoryId;
      if (supplierId && supplierId !== "ALL") where.supplierId = supplierId;
      if (location && location.trim()) {
        where.location = { contains: location.trim(), mode: "insensitive" };
      }
      if (categoryName) {
        where.category = {
          name: { contains: categoryName, mode: 'insensitive' }
        };
      }

      if (search && search.trim()) {
        const searchOr = await buildProductSearchOrConditions(shopId, search, { minLength: 1 });
        if (searchOr.length > 0) {
          andConditions.push({ OR: searchOr });
        }
      }
    }

    // Price filters
    const validMinPrice = typeof minPrice === "number" && !isNaN(minPrice) ? minPrice : undefined;
    const validMaxPrice = typeof maxPrice === "number" && !isNaN(maxPrice) ? maxPrice : undefined;

    if (validMinPrice !== undefined || validMaxPrice !== undefined) {
      const priceRange: any = {};
      if (validMinPrice !== undefined) priceRange.gte = validMinPrice;
      if (validMaxPrice !== undefined) priceRange.lte = validMaxPrice;

      let priceConditions: any[] = [];
      if (currency === "USD") {
        priceConditions = [
          { sellPriceUsd: priceRange },
          { buyPriceUsd: priceRange }
        ];
      } else if (currency === "TL") {
        priceConditions = [
          { sellPrice: priceRange },
          { buyPrice: priceRange }
        ];
      } else {
        priceConditions = [
          { sellPrice: priceRange },
          { buyPrice: priceRange },
          { sellPriceUsd: priceRange },
          { buyPriceUsd: priceRange }
        ];
      }

      andConditions.push({ OR: priceConditions });
    }

    // Stock filters
    const validMinStock = typeof minStock === "number" && !isNaN(minStock) ? minStock : undefined;
    const validMaxStock = typeof maxStock === "number" && !isNaN(maxStock) ? maxStock : undefined;

    if (outOfStock) {
      where.stock = { lte: 0 };
    } else if (inStock) {
      const stockFilter: any = { gt: 0 };
      if (validMinStock !== undefined && validMinStock > 0) stockFilter.gte = validMinStock;
      if (validMaxStock !== undefined) stockFilter.lte = validMaxStock;
      where.stock = stockFilter;
    } else if (validMinStock !== undefined || validMaxStock !== undefined) {
      where.stock = {};
      if (validMinStock !== undefined) where.stock.gte = validMinStock;
      if (validMaxStock !== undefined) where.stock.lte = validMaxStock;
    }

    // Critical stock filter
    if (isCritical && !outOfStock) {
      andConditions.push({
        OR: [
          { stock: { lte: prisma.product.fields.criticalStock } },
          { stock: 0 }
        ]
      });
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    // Server-side sorting
    let orderBy: any = { updatedAt: "desc" };
    switch (sort) {
      case "name_asc":
        orderBy = { name: "asc" };
        break;
      case "name_desc":
        orderBy = { name: "desc" };
        break;
      case "stock_asc":
        orderBy = { stock: "asc" };
        break;
      case "stock_desc":
        orderBy = { stock: "desc" };
        break;
      case "price_asc":
        orderBy = { sellPrice: "asc" };
        break;
      case "price_desc":
        orderBy = { sellPrice: "desc" };
        break;
      default:
        orderBy = { updatedAt: "desc" };
        break;
    }

    // Fetch products and total count in parallel
    const [products, totalCount] = await Promise.all([
      prisma.product.findMany({
        where,
        include: {
          category: true,
          supplier: true,
          shortageItems: {
            where: { isResolved: false },
            include: { assignedTo: true }
          }
        },
        orderBy,
        ...(pageSize ? { take: pageSize } : {}),
        ...(page && pageSize ? { skip: (page - 1) * pageSize } : {}),
      }),
      prisma.product.count({ where })
    ]);

    return {
      products: serializePrisma(products),
      totalCount
    };
  } catch (error) {
    console.error("Error fetching products:", error);
    return { products: [], totalCount: 0 };
  }
});

export async function exportProducts(options: {
  ids?: string[],
  search?: string,
  categoryId?: string,
  supplierId?: string,
  location?: string,
  minPrice?: number,
  maxPrice?: number,
  minStock?: number,
  maxStock?: number,
  isCritical?: boolean,
  outOfStock?: boolean,
  inStock?: boolean,
  currency?: "TL" | "USD",
  sort?: string,
} = {}) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, products: [], error: "Oturum bulunamadı." };

    if (options.ids && options.ids.length > 0) {
      const products = await prisma.product.findMany({
        where: {
          shopId,
          isDeleted: false,
          id: { in: options.ids }
        },
        include: {
          category: true,
          supplier: true
        },
        orderBy: { name: "asc" }
      });
      return { success: true, products: serializePrisma(products) };
    }

    const res = await getProducts({
      search: options.search,
      categoryId: options.categoryId,
      supplierId: options.supplierId,
      location: options.location,
      minPrice: options.minPrice,
      maxPrice: options.maxPrice,
      minStock: options.minStock,
      maxStock: options.maxStock,
      isCritical: options.isCritical,
      outOfStock: options.outOfStock,
      inStock: options.inStock,
      currency: options.currency,
      sort: options.sort,
      page: undefined,
      pageSize: undefined,
    });

    return { success: true, products: res.products || [] };
  } catch (error) {
    console.error("Error exporting products:", error);
    return { success: false, products: [], error: "Ürünler dışa aktarılırken hata oluştu." };
  }
}

export const searchProducts = cache(async function searchProducts(query: string) {
  try {
    if (!query || query.trim().length < 2) return [];
    const shopId = await getShopId();
    if (!shopId) return [];

    const orConditions = await buildProductSearchOrConditions(shopId, query, { minLength: 2 });
    if (orConditions.length === 0) return [];

    const products = await prisma.product.findMany({
      where: {
        shopId,
        isDeleted: false,
        OR: orConditions
      },
      select: {
        id: true,
        name: true,
        stock: true,
        criticalStock: true,
        sku: true,
        barcode: true,
        attributes: true,
        buyPrice: true,
        buyPriceUsd: true,
        sellPrice: true,
        category: {
          select: { id: true, name: true }
        }
      },
      take: 12
    });

    return serializePrisma(products);
  } catch (error) {
    console.error("Search products error:", error);
    return [];
  }
});

export const getCategories = cache(async function getCategories() {
  try {
    const shopId = await getShopId();
    if (!shopId) return [];
    const categories = await prisma.category.findMany({
      where: { shopId }
    });
    return serializePrisma(categories);
  } catch (error) {
    return [];
  }
});

export const getProductsForCategorySummary = cache(async function getProductsForCategorySummary() {
  try {
    const shopId = await getShopId();
    if (!shopId) return [];
    const products = await prisma.product.findMany({
      where: { shopId, isDeleted: false, stock: { gt: 0 } },
      select: {
        categoryId: true,
        buyPrice: true,
        sellPrice: true,
        stock: true,
      }
    });
    return serializePrisma(products);
  } catch (error) {
    return [];
  }
});

export async function createProduct(rawData: z.input<typeof productSchema>) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    // Rate limit: 30 products per minute
    await checkRateLimit(`createProduct:${userId}`, 30);

    const data = productSchema.parse(rawData);

    let finalCategoryId = data.categoryId;

    // Resolve or create categories based on path
    if (data.categoryPath && data.categoryPath.length > 0) {
      let currentParentId = null;
      for (const catName of data.categoryPath) {
        let category: any = await prisma.category.findFirst({
          where: { shopId, name: { equals: catName, mode: 'insensitive' }, parentId: currentParentId }
        });

        if (!category) {
          category = await prisma.category.create({
            data: { name: formatTitleCase(catName), shopId, parentId: currentParentId }
          });
        }
        currentParentId = category.id;
        finalCategoryId = category.id;
      }
    }

    if (!finalCategoryId) {
      // Fallback to "Genel" category if not provided
      let generalCat = await prisma.category.findFirst({
        where: { shopId, name: { equals: "Genel", mode: "insensitive" } }
      });
      if (!generalCat) {
        generalCat = await prisma.category.create({
          data: { name: "Genel", shopId }
        });
      }
      finalCategoryId = generalCat.id;
    }

    // Check for duplicate product WITHIN the shop
    const initialStock = Math.max(0, Number(data.stock) || 0);
    const formattedName = formatTitleCase(data.name);
    const existingProduct = await prisma.product.findFirst({
      where: {
        shopId,
        isDeleted: false,
        OR: [
          { name: { equals: formattedName, mode: 'insensitive' } },
          ...(data.barcode ? [{ barcode: formatUppercase(data.barcode) }] : []),
          ...(data.sku ? [{ sku: formatUppercase(data.sku) }] : [])
        ]
      }
    });

    if (existingProduct) {
      return {
        success: false,
        isDuplicate: true,
        message: "Aynı isimli veya barkodlu ürün stokta zaten mevcut.",
        product: serializePrisma(existingProduct)
      };
    }

    let product = await prisma.product.create({
      data: {
        name: formatTitleCase(data.name),
        categoryId: finalCategoryId as string,
        buyPrice: data.buyPrice,
        buyPriceUsd: data.buyPriceUsd ?? null,
        sellPrice: data.sellPrice,
        sellPriceUsd: data.sellPriceUsd ?? null,
        stock: initialStock,
        criticalStock: data.criticalStock,
        barcode: data.barcode ? formatUppercase(data.barcode) : undefined,
        sku: data.sku ? formatUppercase(data.sku) : undefined,
        location: data.location,
        supplierId: data.supplierId,
        shopId,
        isSecondHand: data.isSecondHand || false,
        attributes: data.attributes || (null as any),
        deviceInfo: data.isSecondHand ? {
          create: {
            imei: data.imei ? formatUppercase(data.imei) : `GEN-${Date.now()}`,
            color: data.color ? formatTitleCase(data.color) : undefined,
            capacity: data.capacity,
            batteryHealth: data.batteryHealth ? Number(data.batteryHealth) : undefined,
            condition: data.condition || "NEW",
            shopId
          }
        } : undefined,
        // Log the initial stock as a movement
        movements: initialStock > 0 ? {
          create: {
            quantity: initialStock,
            type: "PURCHASE",
            notes: "İlk stok kaydı.",
            shopId,
            supplierId: data.supplierId
          }
        } : undefined,
        inventoryLogs: initialStock > 0 ? {
          create: {
            userId,
            quantity: initialStock,
            type: "PURCHASE",
            notes: "İlk stok kaydı.",
            shopId
          }
        } : undefined
      }
    });

    if (!product.barcode) {
      product = await prisma.product.update({
        where: { id: product.id, shopId },
        data: {
          barcode: generateProductBarcode({
            shopId,
            productId: product.id,
            productName: product.name,
            createdAtMs: product.createdAt.getTime(),
          }),
        },
      });
    }

    revalidatePath("/stok");
    revalidatePath("/ikinci-el");
    revalidateTag(`dashboard-${shopId}`);
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);

    await recordAuditLog({
      action: "CREATE",
      entityType: "PRODUCT",
      entityId: product.id,
      entityName: product.name,
      message: `${product.name} isimli yeni ürün oluşturuldu.`,
      details: { stock: product.stock, buyPrice: product.buyPrice, sellPrice: product.sellPrice }
    });

    return { success: true, product: serializePrisma(product) };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { success: false, error: error.errors[0].message };
    }
    console.error("Create product error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Ürün eklenemedi." };
  }
}

export async function ensureProductBarcode(productId: string) {
  try {
    const shopId = await getShopId();
    const product = await prisma.product.findFirst({ where: { id: productId, shopId, isDeleted: false } });

    if (!product || product.isDeleted) {
      return { success: false, error: "Ürün bulunamadı." };
    }

    if (product.barcode) {
      return { success: true, product: serializePrisma(product) };
    }

    const updatedProduct = await prisma.product.update({
      where: { id: productId, shopId },
      data: {
        barcode: generateProductBarcode({
          shopId,
          productId: product.id,
          productName: product.name,
          createdAtMs: product.createdAt.getTime(),
        }),
      },
    });

    revalidatePath("/stok");
    revalidatePath("/satis");
    return { success: true, product: serializePrisma(updatedProduct) };
  } catch (error) {
    console.error("Ensure product barcode error:", error);
    return { success: false, error: "Barkod oluşturulamadı." };
  }
}

export async function regenerateProductBarcodes(productIds: string[]) {
  try {
    const shopId = await getShopId();
    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));

    if (uniqueIds.length === 0) {
      return { success: false, error: "Barkod yenilemek için ürün seçin." };
    }

    const products = await prisma.product.findMany({
      where: { shopId, id: { in: uniqueIds } },
    });

    if (products.length === 0) {
      return { success: false, error: "Seçili ürünler bulunamadı." };
    }

    const updatedProducts = await prisma.$transaction(
      products.map((product) =>
        prisma.product.update({
          where: { id: product.id, shopId },
          data: {
            barcode: generateProductBarcode({
              shopId,
              productId: product.id,
              productName: product.name,
            }),
          },
        })
      )
    );

    revalidatePath("/stok");
    revalidatePath("/satis");
    return { success: true, count: updatedProducts.length, products: serializePrisma(updatedProducts) };
  } catch (error) {
    console.error("Regenerate product barcodes error:", error);
    return { success: false, error: "Barkodlar yenilenemedi." };
  }
}

export async function fixAllBarcodes() {
  try {
    const shopId = await getShopId();
    const products = await prisma.product.findMany({
      where: { shopId }
    });

    const updatedProducts = await prisma.$transaction(
      products.map((product) =>
        prisma.product.update({
          where: { id: product.id, shopId },
          data: {
            barcode: generateProductBarcode({
              shopId,
              productId: product.id,
              productName: product.name,
            }),
          },
        })
      )
    );

    revalidatePath("/stok");
    return { success: true, count: updatedProducts.length };
  } catch (error) {
    console.error("Fix all barcodes error:", error);
    return { success: false, error: "Tüm barkodlar güncellenemedi." };
  }
}

// getOrCreateDevUser removed.

export async function updateProduct(id: string, rawData: Partial<z.infer<typeof productSchema>>) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    // Rate limit: 100 updates per minute
    await checkRateLimit(`updateProduct:${userId}`, 100);

    const data = productSchema.partial().parse(rawData);

    const oldProduct = await prisma.product.findUnique({ where: { id, shopId } });
    const buyPrice = data.buyPrice ? Number(data.buyPrice) : undefined;
    const newStock = data.stock !== undefined ? Math.max(0, Number(data.stock)) : undefined;

    const { imei, color, capacity, batteryHealth, condition, categoryPath, ...productFields } = data;

    const product = await prisma.product.update({
      where: { id, shopId },
      data: {
        name: productFields.name ? formatTitleCase(productFields.name) : undefined,
        barcode: productFields.barcode ? formatUppercase(productFields.barcode) : undefined,
        sku: productFields.sku ? formatUppercase(productFields.sku) : undefined,
        buyPrice: data.buyPrice !== undefined ? Number(data.buyPrice) : undefined,
        buyPriceUsd: data.buyPriceUsd !== undefined ? (data.buyPriceUsd ? Number(data.buyPriceUsd) : null) : undefined,
        sellPrice: productFields.sellPrice !== undefined ? Number(productFields.sellPrice) : undefined,
        sellPriceUsd: data.sellPriceUsd !== undefined ? (data.sellPriceUsd ? Number(data.sellPriceUsd) : null) : undefined,
        stock: newStock,
        criticalStock: productFields.criticalStock !== undefined ? Number(productFields.criticalStock) : undefined,
        categoryId: productFields.categoryId !== undefined ? (productFields.categoryId as any) : undefined,
        supplierId: productFields.supplierId !== undefined ? productFields.supplierId : undefined,
        location: productFields.location !== undefined ? productFields.location : undefined,
        isSecondHand: productFields.isSecondHand,
        attributes: productFields.attributes !== undefined ? (productFields.attributes as any) : undefined,
        deviceInfo: (imei || color || capacity || batteryHealth) ? {
          upsert: {
            create: {
              imei: imei ? formatUppercase(imei) : `GEN-${Date.now()}`,
              color: color ? formatTitleCase(color) : undefined,
              capacity: capacity || undefined,
              batteryHealth: batteryHealth ? Number(batteryHealth) : undefined,
              condition: condition || "USED",
              shopId
            },
            update: {
              imei: imei ? formatUppercase(imei) : undefined,
              color: color ? formatTitleCase(color) : undefined,
              capacity: capacity || undefined,
              batteryHealth: batteryHealth ? Number(batteryHealth) : undefined,
              condition: condition || undefined,
            }
          }
        } : undefined
      }
    });

    // If stock changed manually, log it
    if (oldProduct && newStock !== undefined && newStock !== oldProduct.stock) {
      const diff = newStock - oldProduct.stock;
      await prisma.inventoryMovement.create({
        data: {
          productId: id,
          quantity: diff,
          type: "ADJUSTMENT",
          notes: `Stok manuel güncellendi. (${oldProduct.stock} -> ${newStock})`,
          shopId,
          supplierId: data.supplierId || oldProduct.supplierId
        }
      });
      await prisma.inventoryLog.create({
        data: {
          productId: id,
          userId,
          quantity: diff,
          type: "ADJUSTMENT",
          notes: `Stok manuel güncellendi. (${oldProduct.stock} -> ${newStock})`,
          shopId
        }
      });
    }

    // Cost-to-Profit Sync: Update costPrice for active service tickets
    if (buyPrice !== undefined) {
      await prisma.serviceUsedPart.updateMany({
        where: {
          productId: id,
          shopId,
          ticket: {
            status: {
              notIn: ["DELIVERED", "CANCELLED"]
            }
          }
        },
        data: {
          costPrice: buyPrice
        }
      });
    }

    revalidatePath("/stok");
    revalidatePath("/satis/gecmis");
    revalidatePath("/raporlar");
    revalidateTag(`dashboard-${shopId}`);
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);
    if (newStock !== undefined && newStock <= 0) {
      await checkStockAndAddShortage(id, product.name);
    }

    await recordAuditLog({
      action: "UPDATE",
      entityType: "PRODUCT",
      entityId: product.id,
      entityName: product.name,
      message: `${product.name} ürün bilgileri güncellendi.`,
      details: {
        changes: Object.keys(data).filter(key => (data as any)[key] !== undefined),
        oldStock: oldProduct?.stock,
        newStock: product.stock
      }
    });

    return { success: true, product: serializePrisma(product) };
  } catch (error) {
    console.error("Update product error:", error);
    return { success: false, error: "Ürün güncellenemedi." };
  }
}

export async function applyBulkAIUpdates(updates: any[]) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    const results = await prisma.$transaction(
      updates.map((update) => {
        const { id, newName, sellPrice, buyPriceUsd, stock } = update;

        // If there's an USD price, update TL price too (fixed rate 35)
        const buyPrice = buyPriceUsd ? Math.round(Number(buyPriceUsd) * 35) : undefined;

        return prisma.product.update({
          where: { id, shopId },
          data: {
            name: newName ? formatTitleCase(newName) : undefined,
            sellPrice: sellPrice ? Number(sellPrice) : undefined,
            buyPriceUsd: buyPriceUsd ? Number(buyPriceUsd) : undefined,
            buyPrice: buyPrice || undefined,
            stock: stock !== undefined ? Number(stock) : undefined,
            location: update.location || undefined,
          }
        });
      })
    );

    revalidatePath("/stok");
    revalidatePath("/satis/gecmis");
    revalidatePath("/raporlar");
    revalidateTag(`dashboard-${shopId}`);
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);
    return { success: true, count: results.length };
  } catch (error) {
    console.error("Bulk AI Update error:", error);
    return { success: false, error: "Bazı ürünler güncellenemedi. Lütfen tekrar deneyin." };
  }
}

export async function addInventoryStock(productId: string, quantity: number, notes?: string, supplierId?: string) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };
    if (!Number.isInteger(quantity) || quantity === 0) {
      return { success: false, error: "Stok miktarı geçersiz." };
    }

    await prisma.$transaction(async (tx) => {
      if (quantity < 0) {
        await decrementProductStockSafely(tx, productId, shopId, Math.abs(quantity));
      } else {
        const updated = await tx.product.updateMany({
          where: { id: productId, shopId, isDeleted: false },
          data: { stock: { increment: quantity } }
        });
        if (updated.count !== 1) throw new Error("Ürün bulunamadı.");
      }

      await tx.inventoryMovement.create({
        data: {
          productId,
          quantity,
          type: quantity > 0 ? "PURCHASE" : "ADJUSTMENT",
          notes: notes || "Hızlı stok girişi",
          shopId,
          supplierId
        }
      });
      await tx.inventoryLog.create({
        data: {
          productId,
          userId,
          quantity,
          type: quantity > 0 ? "PURCHASE" : "ADJUSTMENT",
          notes: notes || "Hızlı stok girişi",
          shopId
        }
      });
    });

    revalidatePath("/stok");
    revalidatePath("/satis/gecmis");
    revalidatePath("/raporlar");
    revalidateTag(`dashboard-${shopId}`);
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);
    return { success: true };
  } catch (error) {
    console.error("Add inventory stock error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Stok eklenemedi." };
  }
}

export async function quickSellProduct(productId: string, quantity: number) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();
    const product = await prisma.product.findUnique({ where: { id: productId, shopId } });

    if (!product) throw new Error("Ürün bulunamadı.");
    if (product.stock < quantity) throw new Error("Yetersiz stok.");

    const totalAmount = Number(product.sellPrice) * quantity;

    await prisma.$transaction(async (tx) => {
      const saleNumber = await generateSaleNumber(tx, shopId, "FAST-");
      const sale = await tx.sale.create({
        data: {
          saleNumber,
          userId,
          shopId,
          totalAmount,
          finalAmount: totalAmount,
          items: {
            create: {
              productId,
              quantity,
              unitPrice: product.sellPrice,
              totalPrice: totalAmount,
              shopId
            }
          },
          transaction: {
            create: {
              type: "INCOME",
              amount: totalAmount,
              description: `Hızlı Satış: ${product.name} (x${quantity})`,
              userId,
              shopId
            }
          },
          inventoryMovements: {
            create: {
              productId,
              quantity: -quantity,
              type: "SALE",
              notes: `Hızlı satış: ${saleNumber}`,
              shopId
            }
          }
        }
      });

      await decrementProductStockSafely(tx, productId, shopId, quantity);
      await tx.product.update({
        where: { id: productId, shopId },
        data: {
          stock: { increment: 0 },
          inventoryLogs: {
            create: {
              userId,
              quantity: -quantity,
              type: "SALE",
              notes: `Hızlı satış yapıldı. Satış No: ${saleNumber}`,
              shopId
            }
          }
        }
      });
    });

    const finalProduct = await prisma.product.findUnique({ where: { id: productId, shopId } });
    if (finalProduct && finalProduct.stock <= 0) {
      await checkStockAndAddShortage(productId, finalProduct.name);
    }

    revalidatePath("/stok");
    revalidatePath("/");
    revalidateTag(`dashboard-${shopId}`);
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);
    return { success: true };
  } catch (error: any) {
    console.error("Quick sell error:", error);
    return { success: false, error: error.message || "Satış işlemi başarısız." };
  }
}

export async function getDeadStockCount(providedShopId?: string) {
  try {
    const session = await auth();
    let shopId = await getShopId();

    // Only SUPER_ADMIN can override shopId manually
    if (providedShopId && session?.user?.role === "SUPER_ADMIN") {
      shopId = providedShopId;
    }
    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

    const productsWithSales = await prisma.saleItem.findMany({
      where: {
        shopId,
        sale: {
          createdAt: { gte: ninetyDaysAgo }
        }
      },
      select: { productId: true },
      distinct: ['productId']
    });

    const activeProductIds = productsWithSales.map(p => p.productId);

    const deadStockCount = await prisma.product.count({
      where: {
        shopId,
        isDeleted: false,
        stock: { gt: 0 },
        id: { notIn: activeProductIds }
      }
    });

    return deadStockCount;
  } catch (error) {
    return 0;
  }
}

export async function deleteProduct(id: string, force: boolean = false) {
  try {
    const shopId = await getShopId();

    // 1. Kritik Kayıt Var Mı? (Satış, Servis, Alım Emri, İade)
    const usage = await prisma.product.findUnique({
      where: { id, shopId },
      include: {
        _count: {
          select: {
            saleItems: true,
            usedInServices: true,
            purchaseItems: true,
            returns: true,
          }
        }
      }
    });

    if (!usage) return { success: false, error: "Ürün bulunamadı." };

    const { saleItems, usedInServices, purchaseItems, returns } = usage._count;
    const hasUsage = saleItems > 0 || usedInServices > 0 || purchaseItems > 0 || returns > 0;

    if (!force && hasUsage) {
      let reasons = [];
      if (saleItems > 0) reasons.push(`${saleItems} adet satış kaydı`);
      if (usedInServices > 0) reasons.push(`${usedInServices} adet servis kullanımı`);
      if (purchaseItems > 0) reasons.push(`${purchaseItems} adet alım emri`);
      if (returns > 0) reasons.push(`${returns} adet iade kaydı`);

      return {
        success: false,
        requiresConfirmation: true,
        message: `Bu ürün sistemde ${reasons.join(", ")} ile kullanılmış. Ürünü stok ekranından kaldırabiliriz; servis, satış, iade ve alım geçmişi silinmez.`,
        error: `Bu ürün silinemez. Çünkü sistemde ${reasons.join(", ")} bulunmaktadır. Silmek bu kayıtları da etkileyecektir. Devam edip tüm geçmişiyle birlikte silmek istiyor musunuz?`
      };
    }

    // 2. Güvenli Temizlik (Stok logları, Hareketler, AI Uyarılar, Cihaz Bilgileri + Bağımlılıklar)
    await prisma.$transaction(async (tx) => {
      if (force && hasUsage) {
        await tx.product.update({
          where: { id, shopId },
          data: {
            isDeleted: true,
            deletedAt: new Date(),
            stock: 0,
            sku: usage.sku ? `${usage.sku}__DELETED__${id}` : null,
            barcode: usage.barcode ? `${usage.barcode}__DELETED__${id}` : null,
          }
        });
        await tx.stockAIAlert.deleteMany({ where: { productId: id, shopId } });
        await tx.shortageItem.updateMany({ where: { productId: id, shopId }, data: { productId: null } });
        return;
      }

      if (force) {
        // Bağımlı kayıtları temizle
        await tx.saleItem.deleteMany({ where: { productId: id, shopId } });
        await tx.serviceUsedPart.deleteMany({ where: { productId: id, shopId } });
        await tx.returnTicket.deleteMany({ where: { productId: id, shopId } });
        await tx.purchaseOrderItem.updateMany({
          where: { productId: id, shopId },
          data: { productId: null }
        });
      }

      await tx.inventoryLog.deleteMany({ where: { productId: id, shopId } });
      await tx.inventoryMovement.deleteMany({ where: { productId: id, shopId } });
      await tx.stockAIAlert.deleteMany({ where: { productId: id, shopId } });
      await tx.deviceHubInfo.deleteMany({ where: { productId: id } });
      await tx.shortageItem.deleteMany({ where: { productId: id, shopId } });
      await tx.product.delete({ where: { id, shopId } });
    });

    await recordAuditLog({
      action: "DELETE",
      entityType: "PRODUCT",
      entityId: id,
      entityName: usage.name,
      message: `${usage.name} isimli ürün sistemden tamamen silindi.`,
      details: {
        wasFound: !!usage,
        force,
        stock: usage.stock
      }
    });

    revalidatePath("/stok");
    revalidatePath("/ikinci-el");
    revalidatePath("/stok/kategoriler");

    return { success: true };
  } catch (error) {
    console.error("deleteProduct error:", error);
    return { success: false, error: "Ürün silinirken beklenmedik bir hata oluştu." };
  }
}

export async function getProductUsageSummary(productId: string) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Oturum bulunamadı." };

    const product = await prisma.product.findFirst({
      where: { id: productId, shopId, isDeleted: false },
      include: {
        category: { select: { id: true, name: true } },
        supplier: { select: { id: true, name: true } },
        _count: {
          select: {
            saleItems: true,
            usedInServices: true,
            purchaseItems: true,
            returns: true,
            movements: true,
            shortageItems: true,
          }
        }
      }
    });

    if (!product) return { success: false, error: "Ürün bulunamadı." };

    const counts = product._count;
    const hasUsage =
      counts.saleItems > 0 ||
      counts.usedInServices > 0 ||
      counts.purchaseItems > 0 ||
      counts.returns > 0;

    return {
      success: true,
      summary: {
        id: product.id,
        name: product.name,
        stock: product.stock,
        sku: product.sku,
        barcode: product.barcode,
        categoryName: product.category?.name || "-",
        supplierId: product.supplierId,
        supplierName: product.supplier?.name || null,
        counts,
        hasUsage
      }
    };
  } catch (error) {
    console.error("getProductUsageSummary error:", error);
    return { success: false, error: "Ürün kullanım bilgisi alınamadı." };
  }
}

export async function mergeAndDeleteProduct(
  sourceId: string,
  targetId: string,
  options: { transferStock?: boolean; transferSupplier?: boolean } = {}
) {
  const { transferStock = true, transferSupplier = true } = options;

  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Oturum bulunamadı." };
    if (!sourceId || !targetId || sourceId === targetId) {
      return { success: false, error: "Kaynak ve hedef ürün farklı olmalıdır." };
    }

    const [source, target] = await Promise.all([
      prisma.product.findFirst({
        where: { id: sourceId, shopId, isDeleted: false },
        include: { supplier: true }
      }),
      prisma.product.findFirst({
        where: { id: targetId, shopId, isDeleted: false },
        include: { supplier: true }
      })
    ]);

    if (!source) return { success: false, error: "Silinecek kaynak ürün bulunamadı." };
    if (!target) return { success: false, error: "Hedef ürün bulunamadı." };

    await prisma.$transaction(async (tx) => {
      // 1. Satış kalemleri, servis kullanımları, alım emirleri ve iadeleri hedef ürüne aktar
      await tx.saleItem.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      await tx.serviceUsedPart.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      await tx.purchaseOrderItem.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      await tx.returnTicket.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      // 2. Stok hareketleri, loglar ve eksik listesi kayıtlarını taşı
      await tx.inventoryMovement.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      await tx.inventoryLog.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      await tx.shortageItem.updateMany({
        where: { productId: sourceId, shopId },
        data: { productId: targetId }
      });

      // 3. Kaynağa ait tekil AI uyarı ve cihaz bilgilerini temizle
      await tx.stockAIAlert.deleteMany({ where: { productId: sourceId, shopId } });
      await tx.deviceHubInfo.deleteMany({ where: { productId: sourceId } });

      // 4. Stok ve tedarikçi aktarımı + opsiyonel eksik SKU/Barkod tamamlama
      const targetUpdates: any = {};
      if (transferStock && source.stock > 0) {
        targetUpdates.stock = { increment: source.stock };
      }
      if (transferSupplier && !target.supplierId && source.supplierId) {
        targetUpdates.supplierId = source.supplierId;
      }

      // Unique kısıtı çakışmasını önlemek için önce kaynak SKU/barkodunu temizle
      if ((source.sku && !target.sku) || (source.barcode && !target.barcode)) {
        await tx.product.update({
          where: { id: sourceId, shopId },
          data: {
            sku: null,
            barcode: null
          }
        });
        if (!target.sku && source.sku) targetUpdates.sku = source.sku;
        if (!target.barcode && source.barcode) targetUpdates.barcode = source.barcode;
      }

      if (Object.keys(targetUpdates).length > 0) {
        await tx.product.update({
          where: { id: targetId, shopId },
          data: targetUpdates
        });
      }

      if (transferStock && source.stock > 0) {
        await tx.inventoryMovement.create({
          data: {
            productId: targetId,
            quantity: source.stock,
            type: "IN",
            notes: `ÜRÜN BİRLEŞTİRME: "${source.name}" stoğu aktarıldı`,
            shopId
          }
        });
      }

      // 5. Tüm bağımlılıkları taşınmış kaynak ürünü temiz şekilde sil
      await tx.product.delete({
        where: { id: sourceId, shopId }
      });
    });

    await recordAuditLog({
      action: "UPDATE",
      entityType: "PRODUCT",
      entityId: targetId,
      entityName: target.name,
      message: `"${source.name}" ürünü tüm geçmişiyle "${target.name}" ürününe aktarılarak birleştirildi.`,
      details: {
        mergedFromId: sourceId,
        mergedFromName: source.name,
        transferredStock: transferStock ? source.stock : 0,
        transferredSupplier: transferSupplier && !target.supplierId ? source.supplierId : null
      }
    });

    revalidatePath("/stok");
    revalidatePath("/ikinci-el");
    revalidatePath("/stok/kategoriler");
    revalidatePath("/satis");
    revalidatePath("/servis");
    revalidatePath("/tedarikciler");

    return { success: true };
  } catch (error) {
    console.error("mergeAndDeleteProduct error:", error);
    return { success: false, error: "Ürünler birleştirilirken bir hata oluştu." };
  }
}

export async function getProductMovements(productId: string) {
  try {
    const shopId = await getShopId();
    const movements = await prisma.inventoryMovement.findMany({
      where: { productId, shopId },
      orderBy: { createdAt: "desc" },
      include: {
        serviceTicket: {
          select: {
            ticketNumber: true,
            customer: {
              select: { name: true }
            }
          }
        },
        sale: {
          select: {
            saleNumber: true,
            customer: {
              select: { name: true }
            }
          }
        },
        debt: {
          select: {
            id: true,
            customer: {
              select: { name: true }
            }
          }
        },
        returnTicket: {
          select: {
            ticketNumber: true,
            customer: {
              select: { name: true }
            }
          }
        },
        supplier: {
          select: { name: true }
        }
      }
    });
    return serializePrisma(movements);
  } catch (error) {
    return [];
  }
}

export async function getInventoryStats() {
  try {
    const shopId = await getShopId();
    const [products, allTrackedProducts, outOfStockCount, rates] = await Promise.all([
      prisma.product.findMany({
        where: { shopId, isDeleted: false },
        select: {
          buyPrice: true,
          buyPriceUsd: true,
          sellPrice: true,
          sellPriceUsd: true,
          stock: true,
        }
      }),
      prisma.product.findMany({
        where: { shopId, isDeleted: false, criticalStock: { gt: 0 } },
        select: { stock: true, criticalStock: true }
      }),
      prisma.product.count({
        where: {
          shopId,
          isDeleted: false,
          stock: { lte: 0 }
        }
      }),
      getExchangeRates(shopId)
    ]);

    const criticalCount = allTrackedProducts.filter(p => p.stock > 0 && p.stock <= p.criticalStock).length;
    const usdRate = Number(rates?.usd) > 0 ? Number(rates.usd) : 34;

    const totalValue = Number(products.reduce((acc, p) => acc + (Number(p.buyPrice || 0) * p.stock), 0).toFixed(2));
    const potentialProfit = Number(products.reduce((acc, p) => acc + ((Number(p.sellPrice || 0) - Number(p.buyPrice || 0)) * p.stock), 0).toFixed(2));
    const totalItems = products.reduce((acc, p) => acc + (p.stock > 0 ? p.stock : 0), 0);

    const totalValueUsd = Number(products.reduce((acc, p) => {
      const bUsd = p.buyPriceUsd !== null && p.buyPriceUsd !== undefined && Number(p.buyPriceUsd) > 0
        ? Number(p.buyPriceUsd)
        : (Number(p.buyPrice || 0) / usdRate);
      return acc + (bUsd * p.stock);
    }, 0).toFixed(2));

    const potentialProfitUsd = Number(products.reduce((acc, p) => {
      const bUsd = p.buyPriceUsd !== null && p.buyPriceUsd !== undefined && Number(p.buyPriceUsd) > 0
        ? Number(p.buyPriceUsd)
        : (Number(p.buyPrice || 0) / usdRate);
      const sUsd = p.sellPriceUsd !== null && p.sellPriceUsd !== undefined && Number(p.sellPriceUsd) > 0
        ? Number(p.sellPriceUsd)
        : (Number(p.sellPrice || 0) / usdRate);
      return acc + ((sUsd - bUsd) * p.stock);
    }, 0).toFixed(2));

    return {
      totalValue,
      totalValueUsd,
      potentialProfit,
      potentialProfitUsd,
      criticalCount,
      outOfStockCount,
      totalItems
    };
  } catch (error) {
    return { totalValue: 0, totalValueUsd: 0, potentialProfit: 0, potentialProfitUsd: 0, criticalCount: 0, outOfStockCount: 0, totalItems: 0 };
  }
}

export async function createCategory(name: string) {
  try {
    const shopId = await getShopId();
    const category = await prisma.category.create({ data: { name: formatTitleCase(name), shopId } });
    revalidatePath("/stok");
    return { success: true, category: serializePrisma(category) };
  } catch (error) {
    return { success: false, error: "Kategori oluşturulamadı." };
  }
}

export async function getCriticalProducts() {
  try {
    const shopId = await getShopId();
    const allProducts = await prisma.product.findMany({
      where: {
        shopId,
        isDeleted: false,
        criticalStock: { gt: 0 }
      },
      include: { category: true },
      orderBy: { stock: "asc" }
    });
    // Filter in application: stock <= criticalStock
    const products = allProducts.filter(p => p.stock <= p.criticalStock);
    return serializePrisma(products);
  } catch (error) {
    console.error("Error fetching critical products:", error);
    return [];
  }
}

export async function getAllInventoryMovements(options: {
  page?: number;
  limit?: number;
  search?: string;
} = {}) {
  try {
    const { page = 1, limit = 50, search } = options;
    const shopId = await getShopId();

    const whereCondition: any = { shopId };

    if (search) {
      whereCondition.OR = [
        { notes: { contains: search, mode: 'insensitive' } },
        { type: { contains: search, mode: 'insensitive' } },
        { product: { name: { contains: search, mode: 'insensitive' } } },
        { product: { sku: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [total, movements] = await prisma.$transaction([
      prisma.inventoryMovement.count({ where: whereCondition }),
      prisma.inventoryMovement.findMany({
        where: whereCondition,
        orderBy: { createdAt: "desc" },
        include: {
          product: {
            select: { name: true, sku: true }
          },
          serviceTicket: {
            select: {
              ticketNumber: true,
              customer: {
                select: { name: true }
              }
            }
          },
          sale: {
            select: {
              saleNumber: true,
              customer: {
                select: { name: true }
              }
            }
          },
          debt: {
            select: {
              id: true,
              customer: {
                select: { name: true }
              }
            }
          },
          returnTicket: {
            select: {
              ticketNumber: true,
              customer: {
                select: { name: true }
              }
            }
          },
          supplier: {
            select: { name: true }
          }
        },
        skip: (page - 1) * limit,
        take: limit
      })
    ]);

    return {
      success: true,
      data: serializePrisma(movements),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    };
  } catch (error) {
    console.error("Error fetching all inventory movements:", error);
    return { success: false, data: [], total: 0, page: 1, limit: 50, totalPages: 0 };
  }
}

export async function getPOSInitialData() {
  try {
    const shopId = await getShopId();
    const [products, customers, categories, accounts] = await Promise.all([
      prisma.product.findMany({
        where: { shopId, isDeleted: false },
        include: { category: { include: { parent: true } } },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.customer.findMany({
        where: { shopId },
        select: { id: true, name: true, phone: true },
        orderBy: { updatedAt: "desc" }
      }),
      prisma.category.findMany({
        where: { shopId },
        orderBy: { name: "asc" }
      }),
      prisma.financeAccount.findMany({
        where: { shopId, isActive: true },
        orderBy: { createdAt: "asc" }
      })
    ]);
    return serializePrisma({ products, customers, categories, accounts });
  } catch (error) {
    console.error("Error fetching POS initial data:", error);
    return { products: [], customers: [], categories: [], accounts: [] };
  }
}
export async function bulkCreateProducts(products: z.input<typeof productSchema>[]) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    const results = await prisma.$transaction(async (tx) => {
      const createdProducts = [];

      for (const data of products) {
        let finalCategoryId = data.categoryId;

        // Resolve or create categories
        if (data.categoryPath && data.categoryPath.length > 0) {
          let currentParentId = null;
          for (const catName of data.categoryPath) {
            let category: any = await tx.category.findFirst({
              where: { shopId, name: { equals: catName, mode: 'insensitive' }, parentId: currentParentId }
            });

            if (!category) {
              category = await tx.category.create({
                data: { name: formatTitleCase(catName), shopId, parentId: currentParentId }
              });
            }
            currentParentId = category.id;
            finalCategoryId = category.id;
          }
        }

        if (!finalCategoryId) {
          let generalCat = await tx.category.findFirst({
            where: { shopId, name: { equals: "Genel", mode: "insensitive" } }
          });
          if (!generalCat) {
            generalCat = await tx.category.create({
              data: { name: "Genel", shopId }
            });
          }
          finalCategoryId = generalCat.id;
        }

        let product = await tx.product.create({
          data: {
            name: formatTitleCase(data.name),
            categoryId: finalCategoryId as string,
            buyPrice: data.buyPrice,
            sellPrice: data.sellPrice,
            stock: data.stock,
            barcode: data.barcode ? formatUppercase(data.barcode) : undefined,
            sku: data.sku ? formatUppercase(data.sku) : undefined,
            shopId,
            isSecondHand: data.isSecondHand || false,
            deviceInfo: (data.imei || data.color || data.capacity) ? {
              create: {
                imei: data.imei ? formatUppercase(data.imei) : `GEN-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                color: data.color ? formatTitleCase(data.color) : undefined,
                capacity: data.capacity,
                batteryHealth: data.batteryHealth ? Number(data.batteryHealth) : undefined,
                condition: data.condition || "USED",
                shopId
              }
            } : undefined,
            movements: {
              create: {
                quantity: data.stock || 0,
                type: "PURCHASE",
                notes: "Toplu içe aktarma ile eklendi.",
                shopId
              }
            },
            inventoryLogs: {
              create: {
                userId,
                quantity: data.stock || 0,
                type: "PURCHASE",
                notes: "Toplu içe aktarma.",
                shopId
              }
            }
          }
        });
        if (!product.barcode) {
          product = await tx.product.update({
            where: { id: product.id, shopId },
            data: {
              barcode: generateProductBarcode({
                shopId,
                productId: product.id,
                productName: product.name,
                createdAtMs: product.createdAt.getTime(),
              }),
            },
          });
        }
        createdProducts.push(product);
      }
      return createdProducts;
    });

    revalidatePath("/stok");
    revalidatePath("/cihaz-listesi");
    return { success: true, count: results.length, products: serializePrisma(results) };
  } catch (error) {
    console.error("Bulk create products error:", error);
    return { success: false, error: "Toplu kayıt işlemi başarısız oldu." };
  }
}
export async function quickUpdateStock(barcode: string, quantity: number, notes?: string) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };
    const userId = await getUserId();
    const upBarcode = barcode.toUpperCase();

    const product = await prisma.product.findUnique({
      where: { shopId_barcode: { shopId, barcode: upBarcode } }
    });

    if (!product) {
      return { success: false, error: "Ürün bulunamadı." };
    }

    const updatedProduct = await prisma.$transaction(async (tx) => {
      // 1. Update stock
      const updated = quantity < 0 ? await decrementProductStockSafely(tx, product.id, shopId, Math.abs(quantity)) : await tx.product.update({
        where: { id: product.id, shopId },
        data: { stock: { increment: quantity } }
      });

      // 2. Create inventory log
      await tx.inventoryLog.create({
        data: {
          productId: product.id,
          userId,
          quantity,
          type: quantity >= 0 ? "ENTRY" : "OUT",
          notes: notes || "Mobil Tarayıcı Hızlı Stok Güncelleme",
          shopId
        }
      });

      // 3. Create movement for reports
      await tx.inventoryMovement.create({
        data: {
          productId: product.id,
          quantity,
          type: quantity >= 0 ? "RESTOCK" : "ADJUSTMENT",
          notes: notes || "Mobil Tarayıcı Hızlı Stok Güncelleme",
          shopId
        }
      });

      return updated;
    });

    revalidatePath("/stok");
    revalidatePath("/(dashboard)", "layout");

    return {
      success: true,
      data: serializePrisma(updatedProduct)
    };
  } catch (error) {
    console.error("quickUpdateStock error:", error);
    return { success: false, error: "Stok güncellenemedi." };
  }
}

export async function getProductByBarcode(barcode: string) {
  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı" };
    const product = await prisma.product.findFirst({
      where: { barcode: barcode.toUpperCase(), shopId },
      include: {
        category: true
      }
    });
    if (!product) return { success: false, error: "Ürün bulunamadı" };
    return { success: true, data: serializePrisma(product) };
  } catch (error) {
    return { success: false, error: "Ürün getirilemedi" };
  }
}

function getProductInitials(name: string): string {
  if (!name) return "PRD";
  const words = name
    .trim()
    .replace(/[çÇ]/g, "C")
    .replace(/[ğĞ]/g, "G")
    .replace(/[ıİ]/g, "I")
    .replace(/[öÖ]/g, "O")
    .replace(/[şŞ]/g, "S")
    .replace(/[üÜ]/g, "U")
    .split(/[\s-]+/)
    .filter(word => word.length > 0);

  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map(w => w[0]).join("").slice(0, 3).toUpperCase();
}

function generateUniqueBarcodeFast(productName: string, usedBarcodes: Set<string>): string {
  const prefix = "BST-";
  const initials = getProductInitials(productName);
  let candidate = "";
  do {
    const randomHex = Math.random().toString(36).substring(2, 6).toUpperCase();
    candidate = `${prefix}${initials}-${randomHex}`;
  } while (usedBarcodes.has(candidate));
  usedBarcodes.add(candidate);
  return candidate;
}

export async function bulkCreateAIInventory(nodes: any[]) {
  try {
    const shopId = await getShopId();
    const userId = await getUserId();

    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };

    const result = await prisma.$transaction(async (tx) => {
      // 1. Dükkandaki mevcut kategori ve ürünleri tek sorguda hafızaya al
      const [existingCats, existingProds] = await Promise.all([
        tx.category.findMany({ where: { shopId } }),
        tx.product.findMany({
          where: { shopId, isDeleted: false },
          select: { id: true, name: true, barcode: true }
        })
      ]);

      const createdMap: Record<string, string> = {};
      existingCats.forEach(c => {
        createdMap[c.name.toLowerCase()] = c.id;
      });

      const usedBarcodes = new Set<string>();
      const existingByName = new Map<string, string>();
      const existingByBarcode = new Map<string, string>();

      existingProds.forEach(p => {
        existingByName.set(p.name.trim().toLowerCase(), p.id);
        if (p.barcode) {
          const upper = p.barcode.trim().toUpperCase();
          usedBarcodes.add(upper);
          existingByBarcode.set(upper, p.id);
        }
      });

      const updatedCats: any[] = [];
      const updatedProds: any[] = [];

      for (const node of nodes) {
        // Resolve parentId
        let parentId = node.parentName
          ? createdMap[node.parentName.toLowerCase()]
          : null;

        // Ensure category exists
        const formattedCatName = formatTitleCase(node.name);
        const lowerCatName = node.name.toLowerCase();

        let catId = createdMap[lowerCatName];

        if (!catId) {
          // Get max order for this level
          const maxOrder = await tx.category.aggregate({
            _max: { order: true },
            where: { shopId, parentId: parentId || null }
          });

          const cat = await tx.category.create({
            data: {
              name: formattedCatName,
              parentId: parentId || null,
              order: (maxOrder._max.order || 0) + 1,
              shopId
            }
          });
          catId = cat.id;
          createdMap[lowerCatName] = catId;
          updatedCats.push(cat);
        }

        // Process products
        for (const p of node.products) {
          const formattedProdName = formatTitleCase(p.name);
          const lowerName = formattedProdName.trim().toLowerCase();
          const upperBarcode = p.barcode ? formatUppercase(p.barcode).trim() : null;

          // Check duplicate from memory (O(1) hızında kontrol)
          const existingProdId = (upperBarcode && existingByBarcode.get(upperBarcode)) || existingByName.get(lowerName);

          if (existingProdId) {
            // Add stock if duplicate
            if (p.stock > 0) {
              const updated = await tx.product.update({
                where: { id: existingProdId },
                data: { stock: { increment: p.stock } }
              });

              await tx.inventoryMovement.create({
                data: {
                  productId: existingProdId,
                  quantity: p.stock,
                  type: "PURCHASE",
                  notes: "AI Çoklu Ekle (Mevcut Ürün)",
                  shopId
                }
              });

              await tx.inventoryLog.create({
                data: {
                  productId: existingProdId,
                  userId,
                  quantity: p.stock,
                  type: "PURCHASE",
                  notes: "AI Çoklu Ekle (Mevcut Ürün)",
                  shopId
                }
              });
              updatedProds.push(updated);
            } else {
              const existingRecord = await tx.product.findUnique({ where: { id: existingProdId } });
              if (existingRecord) updatedProds.push(existingRecord);
            }
          } else {
            // Çakışmasız benzersiz barkodu hafızada anında üret (ekstra sorgu olmadan)
            const finalBarcode = upperBarcode || generateUniqueBarcodeFast(formattedProdName, usedBarcodes);

            // Create new product tek seferde barkodu ile oluşturulur
            const newProd = await tx.product.create({
              data: {
                name: formattedProdName,
                categoryId: catId,
                buyPrice: p.buyPrice,
                buyPriceUsd: p.buyPriceUsd ?? null,
                sellPrice: p.sellPrice,
                sellPriceUsd: p.sellPriceUsd ?? null,
                stock: p.stock,
                criticalStock: p.criticalStock || 1,
                barcode: finalBarcode,
                location: p.location,
                shopId,
                attributes: {
                  priceCurrency: p.buyPriceUsd || p.sellPriceUsd ? "USD" : "TRY"
                },
                movements: p.stock > 0 ? {
                  create: {
                    quantity: p.stock,
                    type: "PURCHASE",
                    notes: "AI Çoklu Ekle",
                    shopId
                  }
                } : undefined,
                inventoryLogs: p.stock > 0 ? {
                  create: {
                    userId,
                    quantity: p.stock,
                    type: "PURCHASE",
                    notes: "AI Çoklu Ekle",
                    shopId
                  }
                } : undefined
              }
            });

            existingByName.set(lowerName, newProd.id);
            if (newProd.barcode) {
              const bUpper = newProd.barcode.trim().toUpperCase();
              existingByBarcode.set(bUpper, newProd.id);
              usedBarcodes.add(bUpper);
            }
            updatedProds.push(newProd);
          }
        }
      }

      return { categories: updatedCats, products: updatedProds };
    }, {
      maxWait: 15000,
      timeout: 60000
    });

    revalidatePath("/stok");
    revalidatePath("/satis/gecmis");
    revalidatePath("/raporlar");
    revalidateTag(`dashboard-${shopId}`);
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);

    return {
      success: true,
      categories: serializePrisma(result.categories),
      products: serializePrisma(result.products)
    };
  } catch (error: any) {
    console.error("bulkCreateAIInventory error:", error);
    return { success: false, error: error?.message || "Toplu kayıt işlemi sırasında hata oluştu." };
  }
}

export async function adjustStockById(id: string, quantity: number, notes?: string) {

  try {
    const shopId = await getShopId();
    if (!shopId) return { success: false, error: "Dükkan bilgisi bulunamadı." };
    const userId = await getUserId();

    const product = await prisma.product.findUnique({
      where: { id, shopId }
    });

    if (!product) {
      return { success: false, error: "Ürün bulunamadı." };
    }

    const updatedProduct = await prisma.$transaction(async (tx) => {
      const updated = quantity < 0 ? await decrementProductStockSafely(tx, product.id, shopId, Math.abs(quantity)) : await tx.product.update({
        where: { id: product.id, shopId },
        data: { stock: { increment: quantity } }
      });

      await tx.inventoryLog.create({
        data: {
          productId: product.id,
          userId,
          quantity,
          type: quantity >= 0 ? "ENTRY" : "OUT",
          notes: notes || "Tablodan Hızlı Stok Güncelleme",
          shopId
        }
      });

      await tx.inventoryMovement.create({
        data: {
          productId: product.id,
          quantity,
          type: quantity >= 0 ? "RESTOCK" : "ADJUSTMENT",
          notes: notes || "Tablodan Hızlı Stok Güncelleme",
          shopId
        }
      });

      if (quantity > 0 && updated.stock > 0) {
        await tx.shortageItem.deleteMany({
          where: {
            shopId,
            OR: [
              { productId: product.id },
              { name: { equals: product.name, mode: "insensitive" } }
            ]
          }
        });
      }

      return updated;
    });

    revalidatePath("/stok");
    revalidatePath("/(dashboard)", "layout");

    return {
      success: true,
      data: serializePrisma(updatedProduct)
    };
  } catch (error) {
    console.error("adjustStockById error:", error);
    return { success: false, error: "Stok güncellenemedi." };
  }
}

export async function fixInflatedPrices() {
  try {
    const shopId = await getShopId();
    // 100.000 TL ve üzeri fiyatlar muhtemelen hatalıdır (1000x bugı)
    const inflatedProducts = await prisma.product.findMany({
      where: {
        shopId,
        OR: [
          { buyPrice: { gte: 100000 } },
          { sellPrice: { gte: 100000 } }
        ]
      }
    });

    if (inflatedProducts.length === 0) {
      return { success: true, message: "Hatalı fiyatlı ürün bulunamadı." };
    }

    const updates = inflatedProducts.map(p => {
      const newBuy = p.buyPrice.toNumber() > 100000 ? p.buyPrice.toNumber() / 1000 : p.buyPrice.toNumber();
      const newSell = p.sellPrice.toNumber() > 100000 ? p.sellPrice.toNumber() / 1000 : p.sellPrice.toNumber();

      return prisma.product.update({
        where: { id: p.id },
        data: {
          buyPrice: newBuy,
          sellPrice: newSell
        }
      });
    });

    await prisma.$transaction(updates);

    revalidatePath("/stok");
    revalidateTag(`products-${shopId}`);
    revalidateSmartReplenishment(shopId);

    return {
      success: true,
      message: `${inflatedProducts.length} ürünün fiyatı düzeltildi.`,
      fixedCount: inflatedProducts.length
    };
  } catch (error) {
    console.error("Fiyat düzeltme hatası:", error);
    return { success: false, error: "Fiyatlar düzeltilemedi." };
  }
}
