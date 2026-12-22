"use client";

import { Hourglass } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/** Shown in place of a page whose data isn't on the live backend yet. */
export function ComingSoon({ home }: { home: string }) {
  const t = useTranslations("comingSoon");
  return (
    <EmptyState
      icon={Hourglass}
      title={t("title")}
      description={t("body")}
      className="mx-auto max-w-2xl"
      action={
        <Button asChild>
          <Link href={home}>{t("back")}</Link>
        </Button>
      }
    />
  );
}
