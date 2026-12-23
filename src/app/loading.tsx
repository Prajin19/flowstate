export default function Loading() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="h-[57px] border-b border-white/[0.07] bg-[#0b0d10]/90" />
      <main className="flex flex-1 flex-col gap-6 p-6 lg:flex-row">
        <div className="h-[520px] flex-1 animate-pulse rounded-[4rem] border border-white/[0.08] bg-card/50 lg:w-[60%]" />
        <div className="h-[520px] flex-1 animate-pulse rounded-xl border border-white/[0.08] bg-card/50 lg:w-[40%]" />
      </main>
    </div>
  );
}
