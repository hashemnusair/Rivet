/** DORMANT (19 Dec 2026): Automations feature (rule screens and the rule evaluator), hidden for launch. Not reachable by gyms. Kept on purpose by the owners; do not delete or wire in without their decision. See docs/12 "Dormant code". */
import { notFound } from "next/navigation";
import { AUTOMATIONS_AVAILABLE } from "@/features/automations/availability";
import RuleMonitoringClient from "./rule-monitoring.client";

export default function RuleEditorPage() {
  if (!AUTOMATIONS_AVAILABLE) notFound();
  return <RuleMonitoringClient />;
}
