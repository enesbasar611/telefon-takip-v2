import { FinancialSummaryStream } from "@/components/finance/streamed/financial-summary-stream";
import { DailySessionStream } from "@/components/finance/streamed/daily-session-stream";
import { TransactionListStream } from "@/components/finance/streamed/transaction-list-stream";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Wallet, PlusCircle } from "lucide-react";
import { CreateTransactionModal } from "@/components/finance/create-transaction-modal";
import { IntelligentAlerts } from "@/components/finance/intelligent-alerts";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { getDailySummary, getTransactions, getDailySession } from "@/lib/actions/finance-actions";
import { Metadata } from "next";

export const metadata: Metadata = {
    title: "Kasa & Finans | Başar Teknik",
    description: "Günlük kasa özeti, gelir-gider hareketleri ve hesap takibi.",
};

export default async function KasaRaporuPage({
    searchParams,
}: {
    searchParams?: { search?: string; accountId?: string };
}) {
    const queryClient = new QueryClient();
    const initialSearch = searchParams?.search?.trim() || "";
    const accountId = searchParams?.accountId;
    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const initialMonthKey = initialSearch ? undefined : currentMonthKey;

    // Parallel prefetching
    await Promise.all([
        queryClient.prefetchQuery({
            queryKey: ["finance-summary"],
            queryFn: getDailySummary
        }),
        queryClient.prefetchQuery({
            queryKey: ["finance-transactions", 1, initialSearch, accountId, initialMonthKey],
            queryFn: () => getTransactions({ page: 1, pageSize: 200, search: initialSearch, accountId, monthKey: initialMonthKey })
        }),
        queryClient.prefetchQuery({
            queryKey: ["daily-session"],
            queryFn: getDailySession
        })
    ]);

    return (
        <HydrationBoundary state={dehydrate(queryClient)}>
            <div className="flex flex-col gap-5 pb-8 animate-in fade-in duration-700">
                <PageHeader
                    title="Kasa & Finans"
                    description="Nakit akışını, günlük raporları ve finansal seansları tek bir merkezden yönetin."
                    icon={Wallet}
                    iconColor="text-indigo-500"
                    iconBgColor="bg-indigo-500/10"
                    actions={
                        <CreateTransactionModal
                            trigger={
                                <Button className="h-10 sm:h-12 rounded-xl px-4 sm:px-6 bg-blue-600 hover:bg-blue-700 shadow-xl shadow-blue-500/20 text-white text-[10px] sm:text-xs tracking-widest gap-1.5 sm:gap-2 group transition-all shrink-0">
                                    <PlusCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 group-hover:rotate-90 transition-transform duration-500" />
                                    <span className="hidden sm:inline">GELİR / GİDER EKLE</span>
                                    <span className="sm:hidden">GELİR / GİDER</span>
                                </Button>
                            }
                        />
                    }
                />

                <div className="grid grid-cols-1 gap-5">
                    <DailySessionStream />
                    <IntelligentAlerts />
                    <FinancialSummaryStream />
                    
                    <div className="mt-4">
                        <h3 className="text-lg font-bold mb-3">Son İşlemler</h3>
                        <Suspense fallback={
                            <div className="space-y-4 bg-white/5 p-8 rounded-[2rem] border border-white/10">
                                <div className="flex items-center gap-4 mb-8">
                                    <Skeleton className="h-10 w-10 rounded-2xl" />
                                    <div className="space-y-2">
                                        <Skeleton className="h-5 w-32" />
                                        <Skeleton className="h-3 w-48 opacity-50" />
                                    </div>
                                </div>
                                {[...Array(3)].map((_, i) => (
                                    <Skeleton key={i} className="h-20 w-full rounded-2xl opacity-40" />
                                ))}
                            </div>
                        }>
                            <TransactionListStream initialSearch={initialSearch} accountId={accountId} />
                        </Suspense>
                    </div>
                </div>
            </div>
        </HydrationBoundary>
    );
}
