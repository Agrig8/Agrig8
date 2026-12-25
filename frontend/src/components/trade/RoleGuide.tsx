import React from "react";
import { t } from "@/lib/i18n";

const ROLES = [
  {
    nameKey: "trade.role.buyer.name",
    summaryKey: "trade.role.buyer.summary",
  },
  {
    nameKey: "trade.role.seller.name",
    summaryKey: "trade.role.seller.summary",
  },
  {
    nameKey: "trade.role.driver.name",
    summaryKey: "trade.role.driver.summary",
  },
  {
    nameKey: "trade.role.mediator.name",
    summaryKey: "trade.role.mediator.summary",
  },
] as const;

export function RoleGuide() {
  return (
    <section aria-labelledby="role-guide-heading" className="mb-6 rounded-lg border border-border-default p-4">
      <h2 id="role-guide-heading" className="text-base font-semibold mb-3">
        {t("trade.roleGuideHeading")}
      </h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        {ROLES.map((role) => (
          <div key={role.nameKey}>
            <dt className="text-sm font-medium">{t(role.nameKey)}</dt>
            <dd className="text-sm text-text-secondary">{t(role.summaryKey)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
