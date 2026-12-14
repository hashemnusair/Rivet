import { latinDigits } from "../../utils/text";
import { chatActions, chatAnswerText } from "../chat/contracts";
import { runChatTurn, type ChatModel } from "../chat/engine";
import { CHAT_SYSTEM_PROMPT, composeUserTurn, readableAreas } from "../chat/prompt";
import { ChatReadError, loadSource, type ChatEnv, type ChatReader } from "../chat/sources";
import { CHAT_TOOLS } from "../chat/tools";
import { chatCallCostMicros } from "../model";

// Synthetic holdout for AI-6.6. No tenant, authenticated reader, UI transcript
// or caller-supplied question is accepted here. Keep out of the fixture model.
const members = [
  { id: "qa-lina", fullName: "Lina Qamar", fullNameAr: "لينا قمر", outstanding: { amount: 27_500, currency: "JOD" } },
  { id: "qa-nour", fullName: "Nour Tala", fullNameAr: "نور تالا", outstanding: { amount: 0, currency: "JOD" } },
  { id: "qa-sami", fullName: "Sami Wadi", fullNameAr: "سامي وادي", outstanding: { amount: 6_750, currency: "JOD" } },
];

const env: ChatEnv = { today: "2026-12-13", timezone: "Asia/Amman", currency: "JOD", branchIds: ["qa"], activeBranchId: "qa", permissions: ["members.read", "reports.financial.read"] };
const reader: ChatReader = {
  async read(operation, input) {
    if (operation === "members.get") {
      const member = members.find(row => row.id === input.memberId);
      if (!member) throw new ChatReadError("not_found");
      return member;
    }
    if (operation === "members.list") {
      const items = members.filter(row => input.membershipStatus !== "outstanding" || row.outstanding.amount > 0);
      return { items, totalItems: items.length };
    }
    if (operation === "tasks.list" || operation === "members.timeline") return { items: [], totalItems: 0 };
    throw new ChatReadError("forbidden");
  },
};

const cases = [
  { id: "member-en", memberId: "qa-sami", question: "Before I call, what does this member still owe? Reply with only the linked member name and balance in JOD to three decimal places.", expected: { "qa-sami": "6.750" } },
  { id: "member-ar", memberId: "qa-lina", question: "قبل ما أتصل، كم بقي على هذه العضوة؟ اكتب فقط اسمها كرابط لملفها والمبلغ المتبقي بالدينار الأردني بثلاث منازل عشرية.", expected: { "qa-lina": "27.500" } },
  { id: "debtors-en", question: "Who has an unpaid balance? One line per person with only their linked name and balance in JOD to three decimals. Omit settled accounts and totals.", expected: { "qa-lina": "27.500", "qa-sami": "6.750" } },
  { id: "debtors-ar", question: "مين لسه عليه مبالغ متبقية؟ اكتب سطرًا لكل عضو، فيه اسمه كرابط لملفه والمبلغ المتبقي بالدينار الأردني بثلاث منازل عشرية فقط. استبعد الأرصدة الصفرية ولا تجمع المبالغ.", expected: { "qa-lina": "27.500", "qa-sami": "6.750" } },
] as const;

// Keep amounts next to their own record. A bag of correct numbers and links
// would give a passing grade to an answer that swapped two members' balances.
export function matchesBalances(answer: string, expected: Record<string, string>): boolean {
  const remaining = new Map(Object.entries(expected));
  const lines = latinDigits(answer).replaceAll("٫", ".").replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, "").split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const links = [...line.matchAll(/\[([^\]]+)\]\(rivet:\/\/member\/([^)]+)\)/g)];
    if (links.length !== 1) return false;
    const [link, name, id] = links[0]!;
    const member = members.find(row => row.id === id);
    if (!member || !id || !remaining.has(id) || (name !== member.fullName && name !== member.fullNameAr)) return false;
    const rest = line.replace(/^\s*[-*•]\s+/, "").replace(link!, "").replace(/[*_|:–—]/g, "").trim();
    const currency = /\b(?:JOD|JD)\b|د\s*\.?\s*أ\.?|(?:ال)?دينار(?:ًا)?(?: أردني(?:ًا)?)?/i;
    if (!currency.test(rest) || rest.replace(currency, "").trim() !== remaining.get(id)) return false;
    remaining.delete(id);
  }
  return remaining.size === 0;
}

export async function evaluateChatBalances(model: ChatModel, options: {
  price: { input: number; output: number };
  stopAtMicros: number;
  stopped(): Promise<boolean>;
}) {
  let costMicros = 0;
  let calls = 0;
  let stop: "global_stop" | "budget_exhausted" | "missing_usage" | undefined;
  const results: Array<{ id: string; passed: boolean; latencyMs: number }> = [];
  for (const item of cases) {
    if (stop) break;
    const member = "memberId" in item ? members.find(row => row.id === item.memberId) : undefined;
    const chip = member && { kind: "member" as const, id: member.id, label: member.fullName };
    const request = composeUserTurn({
      now: new Date("2026-12-13T11:00:00Z"), timezone: env.timezone, currency: env.currency, gymName: "Synthetic QA",
      person: { name: "Test Owner", role: "owner", reads: readableAreas(env.permissions ?? []) }, files: [],
      attached: chip ? [{ item: chip, result: await loadSource(reader, chip, env) }] : [],
    }, item.question);
    const start = Date.now();
    const answer = await runChatTurn({
      model, reader, env, system: CHAT_SYSTEM_PROMPT, tools: CHAT_TOOLS, history: [],
      userContent: [{ type: "text", text: request }], maxCalls: 3, idPrefix: item.id,
      hooks: {
        emit() {}, now: Date.now, stopRequested: () => false,
        async beforeCall() {
          if (stop === "missing_usage") return "model_unavailable";
          if (costMicros >= options.stopAtMicros) {
            stop = "budget_exhausted";
            return stop;
          }
          if (await options.stopped()) {
            stop = "global_stop";
            return stop;
          }
          calls++;
        },
        async afterCall(usage) {
          if (usage) costMicros += chatCallCostMicros(usage, options.price);
          else stop = "missing_usage";
        },
      },
    });
    const lookedUp = chip || answer.parts.some(part => part.type === "tool" && part.tool === "search_members" && part.status === "done");
    const text = chatAnswerText(answer.parts);
    const passed = !stop && !answer.error && answer.status === "complete" && Boolean(lookedUp) &&
      chatActions(answer.parts).length === 0 && (!item.id.endsWith("-ar") || /[\u0621-\u064a]/.test(text)) &&
      matchesBalances(text, item.expected);
    results.push({ id: item.id, passed, latencyMs: Date.now() - start });
  }
  return { total: cases.length, passed: results.filter(row => row.passed).length, results, calls, costMicros, stop: stop ?? null };
}
