import { Skeleton } from "@/components/ui/skeleton";

export default function WeeklyLoading() {
  return (
    <div className="space-y-4" aria-busy="true">
      <span role="status" className="sr-only">
        正在加载周报…
      </span>

      <Skeleton className="h-8 w-16" />

      <section className="paper-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
          <div className="flex flex-wrap items-center gap-1">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-14" />
            <Skeleton className="h-8 w-20" />
          </div>
          <Skeleton className="h-8 w-40 rounded-lg" />
          <Skeleton className="h-5 w-14 rounded-full" />
          <Skeleton className="ml-auto h-4 w-28" />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <section className="paper-card overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line/70 px-4 py-3 sm:px-5">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-3 w-16" />
          </div>
          <div className="divide-y divide-line/70">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="px-4 py-4 sm:px-5">
                <Skeleton className="h-4 w-24" />
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Skeleton className="h-24 rounded-lg" />
                  <Skeleton className="h-24 rounded-lg" />
                </div>
              </div>
            ))}
          </div>
        </section>

        <aside className="order-first space-y-3 lg:order-last">
          <div className="paper-card space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
            <Skeleton className="h-9 w-full rounded-lg" />
            <div className="border-t border-line/70 pt-3">
              <Skeleton className="h-4 w-28" />
            </div>
            <div className="space-y-2 border-t border-line/70 pt-3">
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="mx-auto h-3 w-20" />
            </div>
            <div className="space-y-2 border-t border-line/70 pt-3">
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-full rounded-lg" />
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
