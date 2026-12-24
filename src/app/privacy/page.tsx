import type { Metadata } from "next";
import Link from "next/link";
import { authLinkClass } from "@/components/auth/auth-card";

export const metadata: Metadata = { title: "Privacy — FLOWSTATE" };

const SECTIONS: Array<{ title: string; items: string[] }> = [
  {
    title: "What is stored",
    items: [
      "Your name, email address and a scrambled (hashed) version of your password.",
      "What you add: activities, checklists, notes, focus sessions, goals, time zone and achievements.",
      "Which browsers you're signed in on, so you can sign them out.",
      "Short-lived counters that stop abuse. They hold scrambled network addresses, not the originals.",
    ],
  },
  {
    title: "Who can see it",
    items: [
      "Other people using FLOWSTATE can't see your data.",
      "The app's owner runs the database, so they could technically access it. Please don't store secrets here.",
      "The site runs on Vercel and its data is kept in a Neon database.",
      "Your email is only used to sign in. FLOWSTATE never sends any.",
      "There are no ads and no tracking. The only cookies keep you signed in.",
    ],
  },
  {
    title: "Your choices",
    items: [
      "You can export your data or delete your account at any time from the account page.",
      "Deleting removes everything from the live database straight away. Copies in backups may last a while longer.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-xl space-y-6 p-6 py-10 text-sm leading-relaxed">
      <h1 className="text-lg font-semibold tracking-tight">Privacy</h1>
      {SECTIONS.map((section) => (
        <section key={section.title} className="space-y-2">
          <h2 className="font-semibold">{section.title}</h2>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {section.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-muted-foreground">
        Questions? Open an issue on{" "}
        <a href="https://github.com/Prajin19/flowstate/issues" className={authLinkClass}>
          GitHub
        </a>
        . Issues are public, so leave out personal details.
      </p>
      <Link href="/" className={authLinkClass}>
        Back to FLOWSTATE
      </Link>
    </main>
  );
}
