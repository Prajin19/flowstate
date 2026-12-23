/** Asks for a password without showing it, then prints the two login settings. Saves nothing. */
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { hashPassword } from "../src/lib/password";

const MIN_LENGTH = 12;

async function main() {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (question: string) => {
    process.stdout.write(question);
    muted = true;
    const line = await lines.next();
    muted = false;
    process.stdout.write("\n");
    return line.done ? "" : line.value;
  };

  const password = await ask(`Choose a password (at least ${MIN_LENGTH} characters, hidden): `);
  if (password.length < MIN_LENGTH || password.length > 200) {
    throw new Error(`Use between ${MIN_LENGTH} and 200 characters.`);
  }
  if ((await ask("Type it again: ")) !== password) throw new Error("The passwords don't match.");
  rl.close();

  console.log("\nAdd these to Vercel's environment variables (or .env to use the login locally):\n");
  console.log(`APP_PASSWORD_HASH="${await hashPassword(password)}"`);
  console.log(`SESSION_SECRET="${randomBytes(32).toString("base64url")}"`);
  console.log("\nKeep both private.");
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
