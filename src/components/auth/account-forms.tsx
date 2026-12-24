"use client";

import Link from "next/link";
import { authLinkClass } from "@/components/auth/auth-card";
import { AuthForm, type AuthField } from "@/components/auth/auth-form";
import { MAX_NAME_LENGTH, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import { authRequest } from "@/lib/auth-request";

const emailField: AuthField = {
  name: "email",
  label: "Email",
  type: "email",
  autoComplete: "email",
  maxLength: 254,
};

export function LoginForm({ nextPath }: { nextPath: string }) {
  return (
    <AuthForm
      fields={[
        { ...emailField, autoFocus: true },
        {
          name: "password",
          label: "Password",
          type: "password",
          autoComplete: "current-password",
          maxLength: MAX_PASSWORD_LENGTH,
        },
      ]}
      submitLabel="Sign in"
      busyLabel="Signing in…"
      onSubmit={async ({ email, password }) => {
        await authRequest("/sign-in/email", { email: email.trim(), password });
        // A full page load, so nothing from another person's session stays in memory.
        window.location.replace(nextPath);
      }}
    >
      <p className="text-xs text-muted-foreground">
        New here?{" "}
        <Link href="/signup" className={authLinkClass}>
          Create an account
        </Link>
      </p>
    </AuthForm>
  );
}

export function SignupForm() {
  return (
    <AuthForm
      fields={[
        {
          name: "name",
          label: "Name",
          type: "text",
          autoComplete: "name",
          maxLength: MAX_NAME_LENGTH,
          autoFocus: true,
        },
        emailField,
        {
          name: "password",
          label: "Password",
          type: "password",
          autoComplete: "new-password",
          minLength: MIN_PASSWORD_LENGTH,
          maxLength: MAX_PASSWORD_LENGTH,
          hint: `At least ${MIN_PASSWORD_LENGTH} characters. A forgotten password can't be reset, so keep it safe.`,
        },
      ]}
      submitLabel="Create account"
      busyLabel="Creating account…"
      onSubmit={async ({ name, email, password }) => {
        await authRequest("/sign-up/email", { name, email: email.trim(), password });
        window.location.replace("/");
      }}
    >
      <p className="text-xs leading-relaxed text-muted-foreground">
        See <Link href="/privacy" className={authLinkClass}>what we store</Link>. Already have an
        account?{" "}
        <Link href="/login" className={authLinkClass}>
          Sign in
        </Link>
      </p>
    </AuthForm>
  );
}
