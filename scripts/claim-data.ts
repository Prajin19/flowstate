/** Moves data from the single-user version into one account: npm run data:claim -- --email you@example.com */
import { AppError } from "../src/lib/errors";
import { prisma } from "../src/lib/prisma";
import { claimLegacyData } from "../src/services/claim-service";

async function main() {
  const index = process.argv.indexOf("--email");
  const email = index > 0 ? process.argv[index + 1] : undefined;
  if (!email) throw new AppError("Add the account's email: --email you@example.com", 400);
  const { activities, sessions } = await claimLegacyData(email);
  console.log(`Moved ${activities} activities and ${sessions} focus sessions to that account.`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof AppError ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
