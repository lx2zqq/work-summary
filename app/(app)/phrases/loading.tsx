import { Skeleton } from "@/components/ui/skeleton";

export default function PhrasesLoading() {
  return (
    <div className="mx-auto max-w-5xl space-y-4" aria-busy="true">
      <span role="status" className="sr-only">
        正在加载话术库…
      </span>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-8 w-24" />
        </div>
        <Skeleton className="h-9 w-60 rounded-lg" />
      </div>

      <section className="paper-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <Skeleton className="h-4 w-28" />
          </div>
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
        <Skeleton className="mt-3 h-[90px] rounded-lg" />
        <div className="mt-2 flex items-center justify-between gap-2">
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-8 w-24" />
        </div>
      </section>

      <section className="paper-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <Skeleton className="h-4 w-20" />
          </div>
          <Skeleton className="h-5 w-8 rounded-full" />
        </div>
        <div className="mt-3 space-y-2">
          {Array.from({ length: 3 }).map((_, index) => (
            <div
              key={index}
              className="rounded-lg bg-cream-deep/40 px-3.5 py-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
                <Skeleton className="h-8 w-16 shrink-0 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="paper-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <Skeleton className="h-4 w-20" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <div className="mt-3 space-y-4">
          {Array.from({ length: 2 }).map((_, groupIndex) => (
            <div key={groupIndex}>
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-3 w-10" />
                <Skeleton className="h-3 w-8" />
              </div>
              <div className="mt-1 divide-y divide-line/60">
                {Array.from({ length: 3 }).map((_, rowIndex) => (
                  <div
                    key={rowIndex}
                    className="flex items-start justify-between gap-3 py-2.5"
                  >
                    <Skeleton className="h-3 flex-1" />
                    <Skeleton className="mt-0.5 h-5 w-10 shrink-0 rounded-full" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
