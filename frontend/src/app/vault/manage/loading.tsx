import { Skeleton } from "@/components/ui/Skeleton";

export default function VaultManageLoading() {
  return (
    <section
      className="min-h-full bg-bg-primary px-6 py-8 lg:px-10"
      aria-busy="true"
      aria-label="Loading vault management"
    >
      <div className="max-w-7xl mx-auto space-y-8">
        {/* ── Header ── */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-2">
            <Skeleton variant="text" width={120} height={12} />
            <Skeleton variant="text" width={220} height={28} />
            <Skeleton variant="text" width={320} height={14} />
          </div>
          <Skeleton width={104} height={40} radius={8} />
        </div>

        {/* ── Stats row ── */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-border-default bg-card p-5 flex flex-col gap-2"
            >
              <Skeleton variant="text" width="60%" height={12} />
              <Skeleton variant="text" width="50%" height={28} />
              <Skeleton variant="text" width="40%" height={12} />
            </div>
          ))}
        </div>

        {/* ── Main grid ── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Escrow positions (2/3 width) */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <Skeleton variant="text" width={160} height={20} />
              <Skeleton width={112} height={32} radius={8} />
            </div>

            <div className="rounded-2xl border border-border-default bg-card overflow-hidden">
              <div className="grid grid-cols-[1fr_1fr_auto_auto] gap-4 px-4 py-3 border-b border-border-default bg-bg-elevated">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} variant="text" width={i === 0 ? 64 : 56} height={12} />
                ))}
              </div>
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[1fr_1fr_auto_auto] gap-4 items-center px-4 py-4 border-b border-border-default last:border-0"
                >
                  <div className="space-y-2">
                    <Skeleton variant="text" width="70%" height={14} />
                    <Skeleton variant="text" width="45%" height={12} />
                  </div>
                  <div className="space-y-2">
                    <Skeleton variant="text" width="60%" height={14} />
                    <Skeleton variant="text" width="80%" height={12} />
                  </div>
                  <Skeleton width={84} height={24} radius={9999} />
                  <Skeleton width={132} height={30} radius={8} />
                </div>
              ))}
            </div>
          </div>

          {/* Right column (1/3 width) */}
          <div className="space-y-6">
            <div className="rounded-2xl border border-border-default bg-card p-5 space-y-3">
              <Skeleton variant="text" width="50%" height={16} />
              <Skeleton variant="text" width="70%" height={32} />
              <Skeleton variant="text" width="90%" height={12} />
              <Skeleton variant="text" width="80%" height={12} />
            </div>
            <div className="rounded-2xl border border-border-default bg-card p-5 space-y-3">
              <Skeleton variant="text" width="40%" height={16} />
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton variant="circle" width={32} height={32} />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton variant="text" width="70%" height={12} />
                    <Skeleton variant="text" width="50%" height={10} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ── Goal contribution history ── */}
        <div className="space-y-4">
          <div className="space-y-2">
            <Skeleton variant="text" width={220} height={20} />
            <Skeleton variant="text" width={300} height={12} />
          </div>
          <div className="rounded-2xl border border-border-default bg-card p-5 h-52">
            <Skeleton width="100%" height="100%" radius={12} />
          </div>
        </div>

        {/* ── Network backbone ── */}
        <div className="rounded-2xl border border-border-default bg-card p-5 space-y-3">
          <Skeleton variant="text" width={200} height={18} />
          <Skeleton variant="text" width="85%" height={12} />
        </div>

        {/* ── Footer ── */}
        <div className="rounded-2xl border border-border-default bg-card p-5 flex flex-wrap items-center justify-between gap-4">
          <Skeleton variant="text" width={140} height={14} />
          <div className="flex gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} width={28} height={28} radius={9999} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
