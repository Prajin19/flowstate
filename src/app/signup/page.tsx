import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard, NotSetUp } from "@/components/auth/auth-card";
import { SignupForm } from "@/components/auth/account-forms";
import { getAuth } from "@/lib/auth";
import { getCurrentUser } from "@/lib/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Create your account — FLOWSTATE" };

export default async function Page() {
  if (await getCurrentUser()) redirect("/");
  return <AuthCard title="Create your account">{getAuth() ? <SignupForm /> : <NotSetUp />}</AuthCard>;
}
