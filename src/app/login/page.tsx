import type { Metadata } from "next";
import { LoginForm } from "@/components/login-form";
import { getAuthConfig, safeNextPath } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in — FLOWSTATE",
  robots: { index: false, follow: false },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return (
    <LoginForm
      nextPath={safeNextPath(typeof next === "string" ? next : null)}
      configured={getAuthConfig() !== null}
    />
  );
}
