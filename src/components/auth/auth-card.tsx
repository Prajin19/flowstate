import type { ReactNode } from "react";

/** The centred card used by every account page. */
export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-5 rounded-2xl border border-white/[0.08] bg-[#0a0d12]/90 p-6 shadow-inner">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary/90 to-emerald-600 text-xs font-bold text-primary-foreground"
          >
            FS
          </div>
          <h1 className="text-sm font-semibold tracking-tight">{title}</h1>
        </div>
        {children}
      </div>
    </main>
  );
}

export const authLinkClass =
  "text-foreground underline decoration-white/30 underline-offset-4 hover:decoration-white";

export function AuthNotice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-xs leading-relaxed text-emerald-200">
      {children}
    </p>
  );
}

export function NotSetUp() {
  return (
    <p role="alert" className="text-xs leading-relaxed text-amber-200">
      Accounts aren&rsquo;t set up on this server yet. The owner needs to add the settings listed in
      the README, then restart or redeploy.
    </p>
  );
}
