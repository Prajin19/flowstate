import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const auth = getAuth();
  if (!auth) {
    return NextResponse.json(
      { message: "Accounts have not been set up on this server yet." },
      { status: 503 }
    );
  }
  return auth.handler(req);
}

export { handle as GET, handle as POST };
