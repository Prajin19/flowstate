import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard, AuthNotice, NotSetUp } from "@/components/auth/auth-card";
import { LoginForm } from "@/components/auth/account-forms";
import { getAuth } from "@/lib/auth";
import { getCurrentUser } from "@/lib/current-user";
import { safeNextPath } from "@/lib/safe-path";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign in — FLOWSTATE" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; deleted?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(typeof params.next === "string" ? params.next : null);
  if (await getCurrentUser()) redirect(nextPath);

  return (
    <AuthCard title="Sign in to FLOWSTATE">
      {params.deleted && (
        <AuthNotice>Your account and its data have been deleted.</AuthNotice>
      )}
      {getAuth() ? <LoginForm nextPath={nextPath} /> : <NotSetUp />}
    </AuthCard>
  );
}
