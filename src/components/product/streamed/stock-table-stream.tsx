import { StockListTable } from "../stock-list-table";
import { getProducts, getCategories } from "@/lib/actions/product-actions";
import { getSuppliers } from "@/lib/actions/supplier-actions";
import { semanticSearchWithAI } from "@/lib/actions/gemini-actions";
import { serializePrisma } from "@/lib/utils";

export async function StockTableStream({ searchParams, shop }: { searchParams?: any, shop?: any }) {
    const sp = await searchParams;
    let aiFilters: any = {};
    if (sp?.ai_search) {
        const result = await semanticSearchWithAI(sp.ai_search);
        if (result.success) {
            aiFilters = result.filters;
        }
    }

    const currentPage = Number(sp?.page) || 1;
    const pageSize = 50;

    const stockStatus = sp?.stockStatus || (sp?.outOfStock === "true" ? "OUT_OF_STOCK" : sp?.isCritical === "true" ? "CRITICAL" : "ALL");
    const parseNum = (val: any) => (val !== undefined && val !== "" && !isNaN(Number(val)) ? Number(val) : undefined);

    const [data, categoriesRaw, suppliersRaw] = await Promise.all([
        getProducts({
            id: sp?.highlight,
            page: currentPage,
            pageSize: pageSize,
            search: sp?.q || aiFilters?.name,
            categoryId: sp?.categoryId && sp.categoryId !== "ALL" ? sp.categoryId : undefined,
            supplierId: sp?.supplierId && sp.supplierId !== "ALL" ? sp.supplierId : undefined,
            location: sp?.location || undefined,
            minPrice: parseNum(sp?.minPrice),
            maxPrice: parseNum(sp?.maxPrice),
            minStock: parseNum(sp?.minStock),
            maxStock: parseNum(sp?.maxStock),
            isCritical: stockStatus === "CRITICAL" || aiFilters?.isCritical === true,
            outOfStock: stockStatus === "OUT_OF_STOCK" || aiFilters?.maxStock === 0,
            inStock: stockStatus === "IN_STOCK",
            sort: sp?.sort || undefined,
            ...aiFilters
        }),
        getCategories(),
        getSuppliers()
    ]);

    const products = data.products;
    const totalCount = data.totalCount;
    const categories = serializePrisma(categoriesRaw);
    const suppliers = serializePrisma(suppliersRaw);

    return (
        <StockListTable
            products={products}
            categories={categories}
            suppliers={suppliers}
            shop={shop}
            totalCount={totalCount}
            pageSize={pageSize}
            currentPage={currentPage}
            aiSearchQuery={sp?.ai_search}
        />
    );
}
