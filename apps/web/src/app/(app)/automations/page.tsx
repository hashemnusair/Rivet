/** DORMANT (19 Dec 2026): Automations feature (rule screens and the rule evaluator), hidden for launch. Not reachable by gyms. Kept on purpose by the owners; do not delete or wire in without their decision. See docs/12 "Dormant code". */
import { notFound } from "next/navigation";
import AutomationMonitoringClient from "@/features/automations/automation-monitoring.client";
import { AUTOMATIONS_AVAILABLE } from "@/features/automations/availability";

export default function AutomationsPage() {
  if (!AUTOMATIONS_AVAILABLE) notFound();
  return <AutomationMonitoringClient />;
}
