"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/auth/password-input";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { applyApiError } from "@/lib/api/form-errors";
import { NewPassword, ResetPasswordForm as Schema } from "@/lib/api/schemas/auth";
import { EMAIL_CODES } from "@/lib/auth/email-codes";
import { useResetPassword } from "@/lib/auth/session";
import { cn } from "@/lib/cn";

/** Live backend: the reset email carries a 6-digit code, entered here with the new password. */
const CodeSchema = z
  .object({
    email: z.email({ error: "Enter a valid email address." }),
    code: z.string().trim().regex(/^\d{6}$/, { error: "Enter the 6-digit code from the email." }),
    password: NewPassword,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { error: "The passwords don't match.", path: ["confirm"] });
type CodeSchema = z.infer<typeof CodeSchema>;

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token");
  if (!token && EMAIL_CODES) return <CodeResetForm defaultEmail={params.get("email") ?? ""} />;
  return <TokenResetForm token={token} />;
}

function TokenResetForm({ token }: { token: string | null }) {
  const t = useTranslations("auth.reset");
  const router = useRouter();
  const reset = useResetPassword();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Schema>({ resolver: zodResolver(Schema), mode: "onTouched" });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async ({ password }) => {
    setFormError(null);
    try {
      await reset.mutateAsync({ token: token!, password });
      toast.success(t("success"));
      router.replace("/login");
    } catch (err) {
      setFormError(applyApiError(err, form.setError));
    }
  });

  return (
    <AuthCard icon={KeyRound} title={t("title")} subtitle={token ? t("subtitle") : undefined}>
      {!token ? (
        <div className="space-y-4">
          <FormError message={t("missingToken")} />
          <Link href="/forgot-password" className={cn(buttonVariants({ variant: "primary" }), "h-12 w-full")}>
            {t("requestNew")}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <FormError message={formError} />
          {formError && (
            <Link href="/forgot-password" className="block font-medium text-primary underline underline-offset-4">
              {t("requestNew")}
            </Link>
          )}
          <Field label={t("password")} error={errors.password?.message}>
            {(a) => <PasswordInput {...a} autoComplete="new-password" {...form.register("password")} />}
          </Field>
          <Field label={t("confirm")} error={errors.confirm?.message}>
            {(a) => <PasswordInput {...a} autoComplete="new-password" {...form.register("confirm")} />}
          </Field>
          <Button type="submit" className="h-12 w-full" loading={reset.isPending}>
            {reset.isPending ? t("submitting") : t("submit")}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

function CodeResetForm({ defaultEmail }: { defaultEmail: string }) {
  const t = useTranslations("auth.reset");
  const router = useRouter();
  const reset = useResetPassword();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<CodeSchema>({
    resolver: zodResolver(CodeSchema),
    mode: "onTouched",
    defaultValues: { email: defaultEmail, code: "", password: "", confirm: "" },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async ({ email, code, password }) => {
    setFormError(null);
    try {
      await reset.mutateAsync({ email, code, password });
      toast.success(t("success"));
      router.replace("/login");
    } catch (err) {
      setFormError(applyApiError(err, form.setError));
    }
  });

  return (
    <AuthCard
      icon={KeyRound}
      title={t("title")}
      subtitle={defaultEmail ? t("codeSubtitle", { email: defaultEmail }) : t("codeSubtitleNoEmail")}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <FormError message={formError} />
        {defaultEmail ? (
          <input type="hidden" {...form.register("email")} />
        ) : (
          <Field label={t("email")} error={errors.email?.message}>
            {(a) => <Input {...a} type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} {...form.register("email")} />}
          </Field>
        )}
        <Field label={t("code")} error={errors.code?.message}>
          {(a) => (
            <Input {...a} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="tracking-[0.3em]" {...form.register("code")} />
          )}
        </Field>
        <Field label={t("password")} error={errors.password?.message}>
          {(a) => <PasswordInput {...a} autoComplete="new-password" {...form.register("password")} />}
        </Field>
        <Field label={t("confirm")} error={errors.confirm?.message}>
          {(a) => <PasswordInput {...a} autoComplete="new-password" {...form.register("confirm")} />}
        </Field>
        <Button type="submit" className="h-12 w-full" loading={reset.isPending}>
          {reset.isPending ? t("submitting") : t("submit")}
        </Button>
        <Link href="/forgot-password" className="block text-center font-medium text-primary underline underline-offset-4">
          {t("requestNewCode")}
        </Link>
      </form>
    </AuthCard>
  );
}
