import React from "react";
import { t } from "@/lib/i18n";
import { useLocale } from "@/hooks/useLocale";

function RoleGuideInner() {
  const { locale } = useLocale();

  const roles = [
    {
      name: t("trade.roleGuide.buyerName", { locale }),
      summary: t("trade.roleGuide.buyerSummary", { locale }),
    },
    {
      name: t("trade.roleGuide.sellerName", { locale }),
      summary: t("trade.roleGuide.sellerSummary", { locale }),
    },
    {
      name: t("trade.roleGuide.driverName", { locale }),
      summary: t("trade.roleGuide.driverSummary", { locale }),
    },
    {
      name: t("trade.roleGuide.mediatorName", { locale }),
      summary: t("trade.roleGuide.mediatorSummary", { locale }),
    },
  ];

  return (
    <section aria-labelledby="role-guide-heading" className="mb-6 rounded-lg border border-border-default p-4">
      <h2 id="role-guide-heading" className="text-base font-semibold mb-3">
        {t("trade.roleGuide.heading", { locale })}
      </h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        {roles.map((role) => (
          <div key={role.name}>
            <dt className="text-sm font-medium">{role.name}</dt>
            <dd className="text-sm text-text-secondary">{role.summary}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function RoleGuide() {
  return <RoleGuideInner />;
}
