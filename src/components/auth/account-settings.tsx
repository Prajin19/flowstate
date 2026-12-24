"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AuthNotice, authLinkClass } from "@/components/auth/auth-card";
import { AuthForm, type AuthField } from "@/components/auth/auth-form";
import { Button } from "@/components/ui/button";
import { MAX_NAME_LENGTH, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import { authRequest } from "@/lib/auth-request";

const currentPassword: AuthField = {
  name: "currentPassword",
  label: "Current password",
  type: "password",
  autoComplete: "current-password",
  maxLength: MAX_PASSWORD_LENGTH,
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0a0d12]/90 p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function AccountSettings({ name, email }: { name: string; email: string }) {
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const signOutEverywhere = async () => {
    setError(null);
    try {
      await authRequest("/revoke-sessions");
      window.location.replace("/login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign out. Please try again.");
    }
  };

  return (
    <main className="mx-auto max-w-md space-y-4 p-4 py-8">
      <header className="flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight">Your account</h1>
          <p className="truncate text-xs text-muted-foreground">{email}</p>
        </div>
        <Link href="/" className={`shrink-0 text-xs ${authLinkClass}`}>
          Back to your deck
        </Link>
      </header>

      {notice && <AuthNotice>{notice}</AuthNotice>}

      <Section title="Name">
        <AuthForm
          fields={[
            {
              name: "name",
              label: "Name",
              type: "text",
              autoComplete: "name",
              maxLength: MAX_NAME_LENGTH,
              defaultValue: name,
            },
          ]}
          submitLabel="Save name"
          busyLabel="Saving…"
          variant="outline"
          onSubmit={async (values) => {
            setNotice(null);
            await authRequest("/update-user", { name: values.name });
            setNotice("Name saved.");
          }}
        />
      </Section>

      <Section title="Password">
        <AuthForm
          fields={[
            currentPassword,
            {
              name: "newPassword",
              label: "New password",
              type: "password",
              autoComplete: "new-password",
              minLength: MIN_PASSWORD_LENGTH,
              maxLength: MAX_PASSWORD_LENGTH,
              hint: `At least ${MIN_PASSWORD_LENGTH} characters. Other devices will be signed out.`,
            },
          ]}
          submitLabel="Change password"
          busyLabel="Changing…"
          variant="outline"
          onSubmit={async (values) => {
            setNotice(null);
            await authRequest("/change-password", {
              currentPassword: values.currentPassword,
              newPassword: values.newPassword,
              revokeOtherSessions: true,
            });
            setNotice("Password changed. Other devices have been signed out.");
          }}
        />
      </Section>

      <Section title="Devices and data">
        <p className="text-xs">
          Export your data as{" "}
          <a href="/api/export?format=json" className={authLinkClass}>
            JSON
          </a>{" "}
          or{" "}
          <a href="/api/export?format=csv" className={authLinkClass}>
            CSV
          </a>
          . See{" "}
          <Link href="/privacy" className={authLinkClass}>
            what we store
          </Link>
          .
        </p>
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => void signOutEverywhere()}
        >
          Sign out on every device
        </Button>
      </Section>

      <Section title="Delete account">
        <p className="text-xs leading-relaxed text-muted-foreground">
          This permanently deletes your account, activities, history and achievements. It can&rsquo;t
          be undone, so export your data first if you want a copy.
        </p>
        <AuthForm
          fields={[{ ...currentPassword, name: "password", label: "Your password" }]}
          submitLabel="Delete my account"
          busyLabel="Deleting…"
          variant="outline"
          onSubmit={async ({ password }) => {
            if (!window.confirm("Delete your account and everything in it? This can't be undone.")) {
              return;
            }
            await authRequest("/delete-user", { password });
            window.location.replace("/login?deleted=1");
          }}
        />
      </Section>
    </main>
  );
}
