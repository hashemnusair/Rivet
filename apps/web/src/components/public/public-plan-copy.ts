import { money } from "@/lib/utils/money";
import type { TFunction, TKey } from "@/lib/i18n/core";
import type { Formatters } from "@/lib/i18n/formatters";
import type { Locale } from "@/lib/i18n/locale";
import { formatJodMinor, type PublicPricingPlan } from "@/lib/public/pricing";
import { entitledModulesForPlanSelection } from "@/lib/domain/workspace-modules";
import type { WorkspaceModuleKey } from "@/lib/domain/types";
import type { ViewerArea } from "@/lib/auth/public-viewer";

const MODULE_MESSAGES = {
  foundation: "publicCompletion.landing.pricing.module.foundation",
  revenue: "publicCompletion.landing.pricing.module.revenue",
  operations: "publicCompletion.landing.pricing.module.operations",
  finance: "publicCompletion.landing.pricing.module.finance",
  reporting: "publicCompletion.landing.pricing.module.reporting",
} satisfies Record<WorkspaceModuleKey, TKey>;

/** Keep the plan contract intact while presenting its counts in the active locale. */
export function localizedPublicPlanFeatures(plan: PublicPricingPlan, f: Formatters, t: TFunction): string[] {
  const { limits, modules } = publicPlanDetails(plan, f, t);
  return [
    ...limits,
    ...modules,
    t("publicCompletion.landing.pricing.memberApp"),
    t("publicCompletion.landing.pricing.staffPermissions"),
  ];
}

export function publicPlanDetails(plan: PublicPricingPlan, f: Formatters, t: TFunction) {
  const modules = entitledModulesForPlanSelection(plan.name, plan.entitledModules);
  const moduleFeatures = modules.map((key) => t(MODULE_MESSAGES[key]));
  if (plan.name === "Enterprise") {
    return { limits: [t("publicCompletion.landing.pricing.customScope")], modules: moduleFeatures };
  }
  const limits = [
    plan.branches === -1
      ? t("publicCompletion.landing.pricing.unlimitedBranches")
      : t("publicCompletion.landing.pricing.branchLimit", { count: plan.branches, formatted: f.number(plan.branches) }),
    plan.members === -1
      ? t("publicCompletion.landing.pricing.unlimitedMembers")
      : t("publicCompletion.landing.pricing.memberLimit", { count: plan.members, formatted: f.number(plan.members) }),
    plan.staff === -1
      ? t("publicCompletion.landing.pricing.unlimitedStaff")
      : t("publicCompletion.landing.pricing.staffLimit", { count: plan.staff, formatted: f.number(plan.staff) }),
    t("publicCompletion.landing.pricing.operationalEmailsLimit", {
      count: plan.operationalEmails ?? 0,
      formatted: f.number(plan.operationalEmails ?? 0),
    }),
  ];
  return { limits, modules: moduleFeatures };
}

/** Public JOD keeps the established English `JD` style and the approved Arabic notation. */
export function formatPublicJod(amountMinor: number, f: Formatters, locale: Locale): string {
  return locale === "ar" ? f.money(money(amountMinor, "JOD")) : `JD ${formatJodMinor(amountMinor)}`;
}

const DESTINATION_MESSAGES = {
  gym: {
    label: "publicCompletion.authHandoff.destinations.gym.label",
    action: "publicCompletion.authHandoff.destinations.gym.action",
  },
  reception: {
    label: "publicCompletion.authHandoff.destinations.reception.label",
    action: "publicCompletion.authHandoff.destinations.reception.action",
  },
  billing: {
    label: "publicCompletion.authHandoff.destinations.billing.label",
    action: "publicCompletion.authHandoff.destinations.billing.action",
  },
  member: {
    label: "publicCompletion.authHandoff.destinations.member.label",
    action: "publicCompletion.authHandoff.destinations.member.action",
  },
  platform: {
    label: "publicCompletion.authHandoff.destinations.platform.label",
    action: "publicCompletion.authHandoff.destinations.platform.action",
  },
  resolving: {
    label: "publicCompletion.authHandoff.destinations.resolving.label",
    action: "publicCompletion.authHandoff.destinations.resolving.action",
  },
} satisfies Record<ViewerArea, { label: TKey; action: TKey }>;

export function publicDestinationCopy(area: ViewerArea, t: TFunction): { label: string; action: string } {
  const messages = DESTINATION_MESSAGES[area];
  return { label: t(messages.label), action: t(messages.action) };
}
