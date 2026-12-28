import { Skeleton } from "@/components/ui/Skeleton";

export default function VaultLoading() {
  return (
    <section
      className="min-h-full bg-bg-primary px-6 py-8 lg:px-10"
      aria-busy="true"
      aria-label="Loading vault"
    >
      <div className="max-w-7xl mx-auto space-y-8">
        <div className="rounded-2xl border border-border-default bg-card p-5">
          <Skeleton width="100%" height={48} radius={12} />
        </div>
        <div className="rounded-2xl border border-border-default bg-card p-5">
          <Skeleton width="100%" height={96} radius={12} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <div className="md:col-span-2 rounded-2xl border border-border-default bg-card p-5">
            <Skeleton width="100%" height={224} radius={12} />
          </div>
          <div className="rounded-2xl border border-border-default bg-card p-5">
            <Skeleton width="100%" height={224} radius={12} />
          </div>

          <div className="md:col-span-2 rounded-2xl border border-border-default bg-card p-5">
            <Skeleton width="100%" height={288} radius={12} />
          </div>
          <div className="rounded-2xl border border-border-default bg-card p-5">
            <Skeleton width="100%" height={288} radius={12} />
          </div>

          <div className="md:col-span-2 lg:col-span-3 rounded-2xl border border-border-default bg-card p-5">
            <Skeleton width="100%" height={96} radius={12} />
          </div>
        </div>

        <div className="rounded-2xl border border-border-default bg-card p-5">
          <Skeleton width="100%" height={48} radius={12} />
        </div>
      </div>
    </section>
  );
}
