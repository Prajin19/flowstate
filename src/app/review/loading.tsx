export default function ReviewLoading() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="h-14 border-b border-white/[0.07] bg-[#0b0d10]/90" />
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          <div className="h-24 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
          <div className="h-24 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
          <div className="h-24 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
          <div className="h-24 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="h-64 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
          <div className="h-64 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
        </div>
        <div className="h-56 animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
      </main>
    </div>
  );
}
