import type { Metadata } from "next";
import { AccountSettings } from "@/components/auth/account-settings";
import { requirePageUser } from "@/lib/current-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your account — FLOWSTATE" };

export default async function AccountPage() {
  const user = await requirePageUser("/account");
  return <AccountSettings name={user.name} email={user.email} />;
}
