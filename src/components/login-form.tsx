"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseApiResponse } from "@/lib/api-client";

interface LoginFormProps {
  nextPath: string;
  configured: boolean;
}

export function LoginForm({ nextPath, configured }: LoginFormProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      await parseApiResponse(res);
      window.location.replace(nextPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-sm space-y-5 rounded-2xl border border-white/[0.08] bg-[#0a0d12]/90 p-6 shadow-inner"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary/90 to-emerald-600 text-xs font-bold text-primary-foreground">
            FS
          </div>
          <h1 className="text-sm font-semibold tracking-tight">Sign in to FLOWSTATE</h1>
        </div>

        {configured ? (
          <>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={error !== null}
                aria-describedby={error ? "login-error" : undefined}
                maxLength={200}
                required
                autoFocus
              />
            </div>
            {error && (
              <p id="login-error" role="alert" className="text-xs text-red-300">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </>
        ) : (
          <p role="alert" className="text-xs leading-relaxed text-amber-200">
            Login isn&rsquo;t set up on this server yet. Run{" "}
            <code className="rounded bg-black/30 px-1 py-0.5 font-mono">npm run auth:setup</code>{" "}
            and add both settings it prints, then restart or redeploy.
          </p>
        )}
      </form>
    </main>
  );
}
