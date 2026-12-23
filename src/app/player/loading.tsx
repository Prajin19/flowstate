export default function PlayerLoading() {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#0b0d10] p-4">
      <div className="space-y-3">
        <div className="h-5 w-32 animate-pulse rounded bg-white/[0.06]" />
        <div className="h-28 animate-pulse rounded-xl border border-white/[0.08] bg-white/[0.03]" />
      </div>
    </div>
  );
}
