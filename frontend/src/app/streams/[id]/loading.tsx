import { Skeleton } from "@/components/ui/Skeleton";

export default function StreamDetailLoading() {
  return (
    <section
      className="min-h-full bg-bg-primary px-6 py-8 lg:px-10"
      aria-busy="true"
      aria-label="Loading stream details"
    >
      <div className="mx-auto max-w-7xl space-y-6">
        {/* ── Breadcrumb ── */}
        <div className="flex items-center gap-2">
          <Skeleton variant="text" width={48} height={12} />
          <Skeleton variant="text" width={12} height={12} />
          <Skeleton variant="text" width={64} height={12} />
          <Skeleton variant="text" width={12} height={12} />
          <Skeleton variant="text" width={96} height={12} />
        </div>

        {/* ── Page header ── */}
        <div className="space-y-2">
          <Skeleton variant="text" width={180} height={24} />
          <Skeleton variant="text" width={280} height={12} />
        </div>

        {/* ── Stream ID card ── */}
        <div className="rounded-2xl border border-border-default bg-card p-5 space-y-3">
          <Skeleton variant="text" width={88} height={12} />
          <Skeleton variant="text" width="60%" height={16} />
        </div>

        {/* ── Vesting summary cards ── */}
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
          data-testid="stream-vesting-cards"
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-border-default bg-card p-5 space-y-2"
            >
              <Skeleton variant="text" width="55%" height={12} />
              <Skeleton variant="text" width="70%" height={28} />
              <Skeleton variant="text" width="85%" height={12} />
            </div>
          ))}
        </div>

        {/* ── Vesting progress bar ── */}
        <div
          className="rounded-2xl border border-border-default bg-card p-5 space-y-4"
          data-testid="stream-vesting-progress"
        >
          <Skeleton variant="text" width={160} height={12} />
          <Skeleton width="100%" height={12} radius={9999} />
          <div className="flex flex-wrap gap-x-5 gap-y-1.5">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} variant="text" width={128} height={12} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
