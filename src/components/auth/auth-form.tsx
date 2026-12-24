"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface AuthField {
  name: string;
  label: string;
  type: "text" | "email" | "password";
  autoComplete: string;
  hint?: string;
  minLength?: number;
  maxLength?: number;
  defaultValue?: string;
  autoFocus?: boolean;
}

interface AuthFormProps {
  fields: AuthField[];
  submitLabel: string;
  busyLabel: string;
  variant?: "default" | "outline";
  /** Resolves when done. A thrown error's message is shown, and passwords are cleared. */
  onSubmit: (values: Record<string, string>) => Promise<void>;
  children?: ReactNode;
}

export function AuthForm({
  fields,
  submitLabel,
  busyLabel,
  variant = "default",
  onSubmit,
  children,
}: AuthFormProps) {
  const formId = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? ""]))
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clearPasswords = () =>
    setValues((prev) => ({
      ...prev,
      ...Object.fromEntries(fields.filter((f) => f.type === "password").map((f) => [f.name, ""])),
    }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      clearPasswords();
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {fields.map((field) => {
        const id = `${formId}-${field.name}`;
        return (
          <div key={field.name} className="space-y-2">
            <Label htmlFor={id}>{field.label}</Label>
            <Input
              id={id}
              name={field.name}
              type={field.type}
              autoComplete={field.autoComplete}
              minLength={field.minLength}
              maxLength={field.maxLength}
              value={values[field.name]}
              onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
              aria-invalid={error !== null}
              aria-describedby={
                [field.hint && `${id}-hint`, error && `${formId}-error`].filter(Boolean).join(" ") ||
                undefined
              }
              autoFocus={field.autoFocus}
              required
            />
            {field.hint && (
              <p id={`${id}-hint`} className="text-[11px] text-muted-foreground">
                {field.hint}
              </p>
            )}
          </div>
        );
      })}
      {error && (
        <p id={`${formId}-error`} role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
      <Button type="submit" variant={variant} className="w-full" disabled={busy}>
        {busy ? busyLabel : submitLabel}
      </Button>
      {children}
    </form>
  );
}
