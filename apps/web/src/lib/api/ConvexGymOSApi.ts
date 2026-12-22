import { parseErrorDescriptor } from "@/lib/i18n/error-messages";
import { api } from "../../../convex/_generated/api";
import type {
  AuditQuery,
  DashboardQuery,
  OperatingBriefQuery,
  ExecutionQuery,
  GymOSApi,
  LeadListQuery,
  MemberListQuery,
  MembershipListQuery,
  MockBehavior,
  PlanListQuery,
  RecentCheckInQuery,
  RenewalQueueQuery,
  TaskListQuery,
  TimelineQuery,
  TransactionListQuery,
  UserListQuery,
  MemberImportCommitInput,
  MemberImportCommitResult,
  MemberImportPreview,
  MemberImportPreviewInput,
  MemberImportSummary,
  MemberImportUndoInput,
  MemberImportUndoResult,
  DemoRequest,
  DemoEnquiry,
  SubmitGymApplicationInput,
  SubmitGymApplicationResult,
  PlatformGymApplication,
  ReviewGymApplicationInput,
  SaveGymApplicationReviewNoteInput,
  PlatformBillingInvoice,
  PlatformGymDetail,
  PlatformSnapshot,
  PlatformSupportCase,
  PlatformSaasPlan,
  WebsiteOffer,
  PromoCodeCheck,
  PlatformCommerceView,
  PlatformPaymentDetails,
  CreatePromoCodeInput,
  BillingCheckout,
  BillingPlans,
  SubmitPlatformPaymentInput,
  EntryPass,
  ProvisionGymInput,
  GymProvisioningResult,
  ResendOwnerInvitationInput,
  ResendOwnerInvitationResult,
  UpdatePlatformGymInput,
  ArchivePlatformGymInput,
  PlatformAuditPage,
  PlatformAuditQuery,
  RestorePlatformGymInput,
  UpdatePlatformPlanInput,
  CreatePlatformInvoiceInput,
  RecordPlatformInvoicePaymentInput,
  CreateSupportCaseInput,
  OperationalNotification,
  CreateOfferInput,
  MarkOfferDeliveredInput,
  RecordOfferOutcomeInput,
  CustomerExperience,
  MarketingPreferenceMigrationPreview,
  MarketingPreferenceMigrationProgress,
  CreateTrialBookingInput,
} from "./GymOSApi";
import { ApiError, ERR } from "./errors";
import { convexClient } from "@/lib/providers/convex-client-provider";
import type * as T from "@/lib/domain/types";
import type * as AI from "@/lib/ai/contracts";
import type * as Chat from "@/lib/ai/chat/contracts";
import type { CustomerPersona, CustomerProfileInput, CustomerReferralProgram, MarketplaceGym, TrialBooking } from "@/lib/public/experience-data";
import { publicMarketplaceGyms } from "@/lib/public/marketplace-filters";
import type { CreatePlatformProspectInput, ImportPilotProspectsResult, PlatformProspect, PlatformProspectHistoryEntry, PlatformProspectsView, UpdatePlatformProspectInput } from "@/lib/platform/prospects";

export type ConvexOperationArgs = {
  operation: string;
  input: Record<string, unknown>;
  organizationId?: string;
  activeBranchId?: string;
  correlationId: string;
};

type InvitationActionArgs = {
  input: Record<string, unknown>;
  organizationId: string;
  correlationId: string;
};

export interface ConvexTransport {
  mutation(reference: typeof api.gymApplications.requestDemo, args: DemoRequest & { website: string; challengeToken?: string }): Promise<unknown>;
  query(reference: typeof api.gymApplications.demos, args: Record<string, never>): Promise<unknown>;
  query(reference: typeof api.domain.query, args: ConvexOperationArgs): Promise<unknown>;
  mutation(reference: typeof api.domain.mutate, args: ConvexOperationArgs): Promise<unknown>;
  mutation(reference: typeof api.media.generateUploadUrl, args: { organizationId: string; activeBranchId?: string; correlationId: string; ownerType: T.MediaAssetOwnerType; ownerPublicId: string }): Promise<unknown>;
  mutation(reference: typeof api.media.discardDraft, args: { organizationId: string; activeBranchId?: string; correlationId: string; assetId: string }): Promise<unknown>;
  /** Optional injectable seam used by tests and alternate Convex transports. */
  subscribe?: (
    reference: typeof api.domain.query,
    args: ConvexOperationArgs,
    onValue: (value: unknown) => void,
    onError: (error: unknown) => void,
  ) => () => void;
  action(reference: typeof api.publicChallenge.verify, args: { token?: string }): Promise<unknown>;
  action(reference: typeof api.gymApplications.submit, args: SubmitGymApplicationInput): Promise<unknown>;
  action(reference: typeof api.gymApplications.review, args: ReviewGymApplicationInput & { correlationId: string }): Promise<unknown>;
  action(reference: typeof api.platformProvisioningAction.provision, args: ProvisionGymInput & { correlationId: string }): Promise<unknown>;
  action(reference: typeof api.platformProvisioningAction.resendOwnerInvitation, args: ResendOwnerInvitationInput & { correlationId: string }): Promise<unknown>;
  action(reference: typeof api.invitations.send, args: InvitationActionArgs): Promise<unknown>;
  action(reference: typeof api.aiActions.prepare, args: { operation: "extract_note" | "interpret_revision" | "interpret_filters"; input: Record<string, unknown>; organizationId?: string; activeBranchId?: string; correlationId: string }): Promise<unknown>;
  action(reference: typeof api.aiChat.respond, args: { messageId: string; organizationId?: string; activeBranchId?: string; correlationId: string }): Promise<unknown>;
  action(reference: typeof api.media.finalizeUpload, args: { organizationId: string; activeBranchId?: string; correlationId: string; ownerType: T.MediaAssetOwnerType; ownerPublicId: string; altText?: string; storageId: string }): Promise<unknown>;
  action(reference: typeof api.polar.startCardCheckout | typeof api.polar.openCardPortal, args: { input: Record<string, unknown>; organizationId?: string; correlationId: string }): Promise<unknown>;
}

function correlationId(): string {
  return `web-${crypto.randomUUID()}`;
}

/**
 * Reads carry one correlation ID per page load instead of a new one per call.
 * Convex shares a subscription, its local result and its server-side query
 * cache only between calls with identical arguments, so a fresh ID on every
 * read ran the same projection on the server again each time: a live screen
 * read it twice while its watch connected, and nothing was ever served from
 * cache. Writes keep a fresh ID each for the audit trail.
 */
let pageLoadReadId: string | undefined;
function readCorrelationId(): string {
  pageLoadReadId ??= correlationId();
  return pageLoadReadId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Normalize the deliberately public marketplace contract at the adapter
 * boundary. The server query is the authority that decides which rows are
 * publishable; its public projection omits platform-only controls, including
 * `isPublic`. Marking a row returned by that query as explicitly visible lets
 * the shared client filter fail closed for all other payloads without falling
 * back to the bundled preview catalog.
 */
function publicMarketplaceRows(value: unknown): MarketplaceGym[] {
  if (!Array.isArray(value)) return [];
  const rows = value
    .filter(isRecord)
    .map((row) => {
      // Keep platform linkage metadata out of the public marketplace seam even
      // if a future server projection accidentally includes it.
      const publicRow = { ...row };
      delete publicRow.isProvisioned;
      delete publicRow.isArchived;
      delete publicRow.archivedAt;
      delete publicRow.archiveReason;
      delete publicRow.logoUrl;
      return { ...publicRow, isPublic: typeof publicRow.isPublic === "boolean" ? publicRow.isPublic : true };
    })
    .map((row) => row as unknown as MarketplaceGym);
  return publicMarketplaceGyms(rows);
}

/**
 * Keep the web release compatible with the previous dashboard projection
 * while Convex is deployed separately. The empty queue is intentionally
 * honest: it exposes no guessed work and disappears as soon as the newer
 * server projection is available.
 */
function dashboardWithTodayQueue(dashboard: T.DashboardData): T.DashboardData {
  if (dashboard.todayQueue) return dashboard;

  return {
    ...dashboard,
    todayQueue: {
      generatedAt: new Date().toISOString(),
      items: [],
      totalItems: 0,
      urgentItems: 0,
      highPriorityItems: 0,
      kindCounts: {},
      overdueItems: 0,
      overdueKindCounts: {},
    },
  };
}

function errorFromConvex(error: unknown): ApiError {
  const candidate = error as { data?: unknown; message?: unknown };
  let payload = isRecord(candidate?.data) ? candidate.data : undefined;
  // Convex ACTION failures arrive without structured data: the server error
  // string embeds the ConvexError JSON followed by a stack trace. Extract it
  // so operators see the domain message, never a raw "Uncaught ConvexError"
  // blob.
  if (!payload && typeof candidate?.message === "string") {
    const embedded = candidate.message.match(/ConvexError:\s*(\{[\s\S]*?\})(?:\s+at\s|\s*$)/);
    if (embedded) {
      try {
        const parsed: unknown = JSON.parse(embedded[1]!);
        if (isRecord(parsed)) payload = parsed;
      } catch {
        // A truncated stack keeps the JSON unreadable; fall through to the
        // generic mapping below.
      }
    }
  }
  const nested = payload && isRecord(payload.error) ? payload.error : payload;
  const message = typeof candidate?.message === "string" ? candidate.message : "Convex request failed.";
  const code = nested && typeof nested.code === "string" ? nested.code : inferCode(message);
  const safeMessage = nested && typeof nested.message === "string" ? nested.message : "Something went wrong. Please try again.";
  const requestId = nested && typeof nested.requestId === "string" ? nested.requestId : correlationId();
  const details = nested && isRecord(nested.details) ? nested.details : undefined;
  const fieldErrors = nested && isRecord(nested.fieldErrors) ? (nested.fieldErrors as Record<string, string[]>) : undefined;
  const descriptor = parseErrorDescriptor({ key: nested?.messageKey, params: nested?.messageParams });
  const fieldMessages = nested && isRecord(nested.fieldMessages) ? Object.fromEntries(Object.entries(nested.fieldMessages).flatMap(([field, values]) => {
    if (!Array.isArray(values)) return [];
    const parsed = values.map(parseErrorDescriptor).filter((value): value is NonNullable<typeof value> => Boolean(value));
    return parsed.length ? [[field, parsed]] : [];
  })) : undefined;
  return new ApiError({ code, message: safeMessage, requestId, details, fieldErrors, messageKey: descriptor?.key, messageParams: descriptor?.params, fieldMessages });
}

function inferCode(message: string): string {
  const knownCodes = Object.values(ERR);
  const direct = knownCodes.find((code) => message.includes(code));
  if (direct) return direct;
  if (/unauthenticated|authentication is required|not active/i.test(message)) return ERR.UNAUTHENTICATED;
  if (/forbidden|permission|branch access|administrator access/i.test(message)) return ERR.FORBIDDEN;
  if (/not found|could not be found/i.test(message)) return ERR.NOT_FOUND;
  if (/already|duplicate|conflict/i.test(message)) return "CONFLICT";
  return "INTERNAL_ERROR";
}

/**
 * Production adapter for the existing GymOSApi seam. Pages never see Convex
 * references or backend-shaped records; all mapping and error translation is
 * contained here.
 */
export class ConvexGymOSApi implements GymOSApi {
  private readonly transport: ConvexTransport | undefined;
  private organizationId?: string;
  private activeBranchId?: string;

  constructor(transport: ConvexTransport = convexClient as ConvexTransport) {
    this.transport = transport;
  }

  private input(value: object): Record<string, unknown> {
    const record = value as Record<string, unknown>;
    return this.activeBranchId && record.branchId === undefined ? { ...record, branchId: this.activeBranchId } : record;
  }

  private async query<T>(operation: string, input: object = {}): Promise<T> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      const result = await this.transport.query(api.domain.query, { operation, input: this.input(input), organizationId: this.organizationId, activeBranchId: this.activeBranchId, correlationId: readCorrelationId() });
      return result as T;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  private async mutate<T>(operation: string, input: object = {}): Promise<T> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      const result = await this.transport.mutation(api.domain.mutate, { operation, input: this.input(input), organizationId: this.organizationId, activeBranchId: this.activeBranchId, correlationId: correlationId() });
      return result as T;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  /**
   * Platform mutations are authorized from the authenticated platform-admin
   * identity, not from a selected gym workspace. Keep the request free of any
   * tenant/branch context so a stale workspace binding cannot route an
   * operator action through tenant membership authorization.
   */
  private async mutatePlatform<T>(operation: string, input: object = {}): Promise<T> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      const result = await this.transport.mutation(api.domain.mutate, { operation, input: input as Record<string, unknown>, correlationId: correlationId() });
      return result as T;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  private async action<T>(reference: typeof api.invitations.send, input: object = {}): Promise<T> {
    try {
      if (!this.transport || !this.organizationId) throw ApiError.of(ERR.CONFIGURATION, "Select a gym workspace before inviting staff.");
      const result = await this.transport.action(reference, { input: input as Record<string, unknown>, organizationId: this.organizationId, correlationId: correlationId() });
      return result as T;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  /** Billing actions take the gym from the input, as billing operations do, so the payment page can name its gym. */
  private async billingAction<T>(reference: typeof api.polar.startCardCheckout | typeof api.polar.openCardPortal, input: { organizationId?: string }): Promise<T> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      const organizationId = input.organizationId ?? this.organizationId;
      const result = await this.transport.action(reference, { input: input as Record<string, unknown>, ...(organizationId ? { organizationId } : {}), correlationId: correlationId() });
      return result as T;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  private async subscribeQuery<T>(operation: string, input: object, onValue: (value: T) => void, onError?: (error: unknown) => void): Promise<() => void> {
    if (!this.transport) {
      const error = ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      onError?.(error);
      return () => undefined;
    }

    const args: ConvexOperationArgs = {
      operation,
      input: this.input(input),
      organizationId: this.organizationId,
      activeBranchId: this.activeBranchId,
      correlationId: readCorrelationId(),
    };

    if (this.transport.subscribe) {
      try {
        return this.transport.subscribe(
          api.domain.query,
          args,
          (value) => onValue(value as T),
          (error) => onError?.(error instanceof ApiError ? error : errorFromConvex(error)),
        );
      } catch (error) {
        onError?.(error instanceof ApiError ? error : errorFromConvex(error));
        return () => undefined;
      }
    }

    // ConvexReactClient exposes reactive watches rather than a browser-style
    // onUpdate method. Keep this implementation here so pages stay unaware
    // of Convex and test transports can still inject a deterministic stream.
    if (!convexClient) {
      const error = ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      onError?.(error);
      return () => undefined;
    }

    const watch = convexClient.watchQuery(api.domain.query, args);
    const stop = watch.onUpdate(() => {
      try {
        const value = watch.localQueryResult();
        if (value !== undefined) onValue(value as T);
      } catch (error) {
        onError?.(error instanceof ApiError ? error : errorFromConvex(error));
      }
    });

    // The watch delivers its initial snapshot through onUpdate. Calling the
    // same domain query again here created a duplicate read for every live
    // screen on the native Convex client. useRealtimeApiQuery enables its
    // ordinary query only after the watch enters fallback.
    return stop;
  }

  private async prepareWithAi<R>(operation: "extract_note" | "interpret_revision" | "interpret_filters", input: object): Promise<R> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      const result = await this.transport.action(api.aiActions.prepare, { operation, input: input as Record<string, unknown>, organizationId: this.organizationId, activeBranchId: this.activeBranchId, correlationId: correlationId() });
      return result as R;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  listAiChats(): Promise<Chat.ChatSummaryView[]> { return this.query("ai.chat.list"); }
  getAiChat(chatId: string): Promise<Chat.ChatThreadView> { return this.query("ai.chat.get", { chatId }); }
  subscribeAiChat(chatId: string, onValue: (chat: Chat.ChatThreadView) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("ai.chat.get", { chatId }, onValue, onError); }
  subscribeAiChatStream(messageId: string, onValue: (stream: Chat.ChatStreamView | null) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("ai.chat.stream", { messageId }, onValue, onError); }

  /**
   * The answer runs in an action as the signed-in person, so every record it
   * reads goes through that person's access. It is started and not awaited:
   * the panel follows it through the stream subscription, and the server marks
   * an answer that never starts as failed.
   */
  private startAiChatAnswer(messageId: string): void {
    if (!this.transport) return;
    void this.transport.action(api.aiChat.respond, { messageId, organizationId: this.organizationId, activeBranchId: this.activeBranchId, correlationId: correlationId() }).catch(() => undefined);
  }

  async sendAiChatMessage(input: Chat.SendChatInput): Promise<Chat.SendChatResult> {
    const result = await this.mutate<Chat.SendChatResult>("ai.chat.send", input);
    this.startAiChatAnswer(result.assistantMessageId);
    return result;
  }

  async retryAiChatMessage(messageId: string): Promise<Chat.SendChatResult> {
    const result = await this.mutate<Chat.SendChatResult>("ai.chat.retry", { messageId });
    this.startAiChatAnswer(result.assistantMessageId);
    return result;
  }

  async stopAiChatMessage(messageId: string): Promise<void> { await this.mutate("ai.chat.stop", { messageId }); }
  async deleteAiChat(chatId: string): Promise<void> { await this.mutate("ai.chat.delete", { chatId }); }
  renameAiChat(chatId: string, title: string): Promise<Chat.ChatSummaryView> { return this.mutate("ai.chat.rename", { chatId, title }); }
  decideAiChatAction(input: Chat.DecideChatActionInput): Promise<Chat.ChatAction> { return this.mutate("ai.chat.action", input); }

  async uploadAiChatFile(file: Blob, input: { name: string; mediaType: Chat.ChatFileType }): Promise<Chat.ChatFileRegisterResult> {
    const url = await this.mutate<string>("ai.chat.file.upload_url", {});
    let storageId: string;
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": input.mediaType }, body: file });
      if (!response.ok) return { ok: false, reason: "unavailable" };
      storageId = String(((await response.json()) as { storageId?: unknown }).storageId ?? "");
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    return await this.mutate<Chat.ChatFileRegisterResult>("ai.chat.file.register", { storageId, name: input.name, mediaType: input.mediaType });
  }

  getAiSettings(): Promise<AI.AiSettingsView> { return this.query("ai.settings.get"); }
  updateAiSettings(input: AI.UpdateAiSettingsInput): Promise<AI.AiSettingsView> { return this.mutate("ai.settings.update", input); }
  getMemberBrief(memberId: T.UUID): Promise<AI.AiMemberBriefResult> { return this.query("ai.member.brief", { memberId }); }
  getMemberHeadlines(memberIds: T.UUID[]): Promise<AI.AiMemberHeadlinesResult> { return this.query("ai.member.headlines", { memberIds }); }
  prepareCollections(query: { branchId?: T.UUID }): Promise<AI.AiCollectionsResult> { return this.query("ai.collections.prepare", query); }
  getClassOptions(query: { memberId: T.UUID; timeOfDay?: "morning" | "afternoon" | "evening" }): Promise<AI.AiClassOptionsResult> { return this.query("ai.classes.options", query); }
  getAiOutcomeSummary(): Promise<AI.AiOutcomeSummary> { return this.query("ai.outcomes.summary", {}); }
  getPlatformAiStatus(): Promise<AI.AiPlatformStatus> { return this.query("ai.platform.status", {}); }
  setPlatformAiStop(input: { stopped: boolean; reason: string }): Promise<{ stopped: boolean; reason: string }> { return this.mutate("ai.platform.stop", input); }
  getPlatformAiAvailability(): Promise<AI.AiPlatformAvailability> { return this.query("ai.platform.availability", {}); }
  setPlatformAiAvailability(input: { organizationId: string; available: boolean; reason: string }): Promise<AI.AiGymAvailability> { return this.mutate("ai.platform.availability.set", input); }
  extractContactNote(input: { memberId?: T.UUID; leadId?: T.UUID; note: string; noteAt?: string; locale?: "en" | "ar" }): Promise<AI.AiExtractNoteResult> { return this.prepareWithAi("extract_note", input); }
  interpretRunRevision(input: { runId: string; text: string }): Promise<AI.AiInterpretRevisionResult> { return this.prepareWithAi("interpret_revision", input); }
  interpretListFilters(input: { surface: "members" | "leads"; text: string }): Promise<AI.AiInterpretFiltersResult> { return this.prepareWithAi("interpret_filters", input); }
  startAiRun(input: AI.StartAiRunInput): Promise<AI.AiRunView> { return this.mutate("ai.run.start", input); }
  getAiRun(runId: string): Promise<AI.AiRunView> { return this.query("ai.run.get", { runId }); }
  subscribeAiRun(runId: string, onValue: (run: AI.AiRunView) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("ai.run.get", { runId }, onValue, onError); }
  listAiRuns(query: { playbook?: AI.AiPlaybookKey; branchId?: T.UUID; limit?: number }): Promise<AI.AiRunView[]> { return this.query("ai.runs.list", query); }
  cancelAiRun(runId: string): Promise<AI.AiRunView> { return this.mutate("ai.run.cancel", { runId }); }
  reviseAiRun(input: { runId: string; text: string; revision: AI.AiRunRevision }): Promise<AI.AiRunView> { return this.mutate("ai.run.revise", input); }
  takeOverAiRun(runId: string): Promise<AI.AiRunView> { return this.mutate("ai.run.take_over", { runId }); }
  retryAiRun(runId: string): Promise<AI.AiRunView> { return this.mutate("ai.run.retry", { runId }); }
  listStandingInstructions(): Promise<AI.AiStandingInstructionView[]> { return this.query("ai.standing.list"); }
  previewStandingInstruction(input: { playbook: AI.AiPlaybookKey; params: Record<string, string | number | boolean>; branchId?: T.UUID }): Promise<AI.AiStandingPreview> { return this.query("ai.standing.preview", input); }
  createStandingInstruction(input: AI.CreateStandingInstructionInput & { previewDigest: string }): Promise<AI.AiStandingInstructionView> { return this.mutate("ai.standing.create", input); }
  updateStandingInstruction(input: { standingId: string; action: "pause" | "resume" | "revoke" | "transfer"; ownerId?: T.UUID; reason?: string }): Promise<AI.AiStandingInstructionView> {
    const { action, ...rest } = input;
    return this.mutate(`ai.standing.${action}`, rest);
  }
  listAiProposals(query: { runId?: string }): Promise<AI.AiProposalView[]> { return this.query("ai.proposals.list", query); }
  decideAiProposal(input: { proposalId: string; decision: "approve" | "reject"; changesetHash: string; note?: string }): Promise<AI.AiProposalView> { return this.mutate("ai.proposal.decide", input); }
  approveAiProposals(input: { runId: string; proposals: Array<{ proposalId: string; changesetHash: string }> }): Promise<AI.AiApproveAllResult> { return this.mutate("ai.proposals.approve_all", input); }
  getAiArtifact(artifactId: string): Promise<AI.AiArtifactView> { return this.query("ai.artifact.get", { artifactId }); }
  listMemberMemories(memberId: T.UUID): Promise<AI.AiMemoryView[]> { return this.query("ai.memories.list", { memberId }); }
  recordMemberMemory(input: { memberId: T.UUID; topic: "travel" | "contact_time" | "no_contact"; effectiveUntil?: string; value?: string; text?: string; sourceTimelineId?: string }): Promise<AI.AiMemoryView> {
    const { memberId, ...rest } = input;
    return this.mutate("ai.memory.record", { subjectId: memberId, ...rest });
  }
  revokeMemberMemory(memoryId: string): Promise<void> { return this.mutate("ai.memory.revoke", { memoryId }); }
  recordAiFeedback(input: AI.AiFeedbackInput): Promise<void> { return this.mutate("ai.feedback.record", input); }
  markAiTaskNotNeeded(input: { taskId: T.UUID; reason?: string }): Promise<{ taskId: T.UUID; closed: boolean; alreadyMarked: boolean }> { return this.mutate("ai.task.mark_unnecessary", input); }

  async getSession(): Promise<T.Session> {
    const session = await this.query<T.Session>("session");
    this.organizationId = session.organization.id;
    this.activeBranchId = session.activeBranchId;
    return session;
  }

  async selectOrganization(organizationId: T.UUID): Promise<T.Session> {
    const previousOrganizationId = this.organizationId;
    const previousBranchId = this.activeBranchId;
    this.organizationId = organizationId;
    this.activeBranchId = undefined;
    try {
      const session = await this.query<T.Session>("session");
      this.activeBranchId = session.activeBranchId;
      return session;
    } catch (error) {
      // A stale/deleted organization must not remain latched in the adapter.
      // Restore the last known-good scope, or leave it empty so the next call
      // fails closed instead of silently selecting another tenant.
      this.organizationId = previousOrganizationId;
      this.activeBranchId = previousBranchId;
      throw error;
    }
  }

  async switchDemoRole(): Promise<T.Session> {
    throw ApiError.of(ERR.FORBIDDEN, "Persona switching is available only in explicit mock mode.");
  }

  async setActiveBranch(branchId: T.UUID | undefined): Promise<T.Session> {
    const previousBranchId = this.activeBranchId;
    this.activeBranchId = branchId;
    try {
      const session = await this.query<T.Session>("session");
      this.organizationId = session.organization.id;
      this.activeBranchId = session.activeBranchId;
      return session;
    } catch (error) {
      this.activeBranchId = previousBranchId;
      throw error;
    }
  }

  async signOut(): Promise<void> {
    return undefined;
  }

  async listMarketplaceGyms(): Promise<MarketplaceGym[]> {
    return publicMarketplaceRows(await this.query<unknown>("public.marketplace"));
  }
  getPublicOffer(token: string): Promise<T.PublicOffer> { return this.query("public.offer", { token }); }
  respondToPublicOffer(token: string, input: { outcome: T.OfferOutcome; reason?: string }): Promise<T.PublicOffer> { return this.mutate("public.offer.respond", { token, ...input }); }
  subscribeMarketplaceGyms(onValue: (gyms: MarketplaceGym[]) => void, onError?: (error: unknown) => void): Promise<() => void> {
    return this.subscribeQuery<unknown>("public.marketplace", {}, (value) => onValue(publicMarketplaceRows(value)), onError);
  }
  getCustomerExperience(): Promise<CustomerExperience> { return this.query("customer.experience"); }
  subscribeCustomerExperience(onValue: (experience: CustomerExperience) => void, onError?: (error: unknown) => void): Promise<() => void> {
    return this.subscribeQuery("customer.experience", {}, onValue, onError);
  }
  registerCustomer(input: CustomerProfileInput & { fullName: string; email: string }): Promise<CustomerPersona> { return this.mutate("customer.register", input); }
  updateCustomerProfile(input: CustomerProfileInput): Promise<CustomerPersona> { return this.mutate("customer.profile.update", input); }
  updateCustomerMarketingPreference(input: { optedIn: boolean; customerId?: string }): Promise<CustomerPersona> { return this.mutate("customer.marketingPreference.update", input); }
  createTrialBooking(input: CreateTrialBookingInput): Promise<TrialBooking> { return this.mutate("customer.trial.create", input); }
  ensureCustomerReferralLink(membershipId: T.UUID): Promise<CustomerReferralProgram> { return this.mutate("customer.referral.ensure", { membershipId }); }
  getPeakHoursReport(input: T.AnalyticsReportInput): Promise<T.PeakHoursReport> { return this.query("analytics.peak_hours", input); }
  getClassUtilizationReport(input: T.AnalyticsReportInput): Promise<T.ClassUtilizationReport> { return this.query("analytics.class_utilization", input); }
  getRetentionReport(input: T.AnalyticsBranchInput): Promise<T.RetentionReport> { return this.query("analytics.retention", input); }
  getRenewalForecastReport(input: T.AnalyticsBranchInput): Promise<T.RenewalForecastReport> { return this.query("analytics.renewal_forecast", input); }
  getCollectionsReport(input: T.AnalyticsReportInput): Promise<T.CollectionsReport> { return this.query("analytics.collections", input); }
  getCrmFunnelReport(input: T.AnalyticsReportInput): Promise<T.CrmFunnelReport> { return this.query("analytics.crm_funnel", input); }
  getControlTrendsReport(input: T.AnalyticsReportInput): Promise<T.ControlTrendsReport> { return this.query("analytics.control_trends", input); }
  listChecklistAssignees(branchId: T.UUID): Promise<Array<{ id: T.UUID; name: string }>> { return this.query("checklists.assignees.list", { branchId }); }
  assignChecklistRun(input: { templateId: T.UUID; date?: string; assignedUserId?: T.UUID }): Promise<T.ChecklistRun> { return this.mutate("checklists.run.assign", input); }
  listChecklistTemplates(input: { branchId?: T.UUID } = {}): Promise<T.ChecklistTemplate[]> { return this.query("checklists.templates.list", input); }
  upsertChecklistTemplate(input: T.UpsertChecklistTemplateInput): Promise<T.ChecklistTemplate> { return this.mutate("checklists.template.upsert", input); }
  getChecklistDay(input: { branchId: T.UUID; date?: string }): Promise<T.ChecklistDay> { return this.query("checklists.day", input); }
  setChecklistItem(input: T.SetChecklistItemInput): Promise<T.ChecklistRun> { return this.mutate("checklists.item.set", input); }
  createChecklistMaintenanceTask(input: T.CreateChecklistTaskInput): Promise<T.ChecklistRun> { return this.mutate("checklists.item.create_task", input); }
  getEntryPass(membershipId: string): Promise<EntryPass> { return this.mutate("customer.entryPass", { membershipId }); }
  getCustomerFinancialSummary(): Promise<import("@/lib/domain/qol").CustomerFinancialSummary> { return this.query("customer.finance.summary"); }
  listCustomerTransactions(query: import("@/lib/domain/qol").CustomerTransactionQuery): Promise<T.Page<import("@/lib/domain/qol").CustomerTransaction>> { return this.query("customer.finance.transactions", query); }
  getCustomerReceipt(receiptId: T.UUID): Promise<import("@/lib/domain/qol").CustomerReceipt> { return this.query("customer.receipt", { receiptId }); }
  listSavedViews(surface: import("@/lib/domain/qol").SavedViewSurface): Promise<import("@/lib/domain/qol").SavedView[]> { return this.query("savedViews.list", { surface }); }
  saveSavedView(input: { id?: T.UUID; surface: import("@/lib/domain/qol").SavedViewSurface; name: string; state: Record<string, unknown>; isDefault?: boolean }): Promise<import("@/lib/domain/qol").SavedView> { return this.mutate("savedViews.save", input); }
  deleteSavedView(viewId: T.UUID): Promise<void> { return this.mutate("savedViews.delete", { viewId }); }
  runBulkOperation(input: import("@/lib/domain/qol").BulkOperationInput): Promise<import("@/lib/domain/qol").BulkOperationJob> { return this.mutate("bulk.run", input); }
  listBulkOperationJobs(): Promise<import("@/lib/domain/qol").BulkOperationJob[]> { return this.query("bulk.jobs"); }
  listDuplicateCases(query: import("@/lib/domain/qol").DuplicateCaseQuery = {}): Promise<T.Page<import("@/lib/domain/qol").DuplicateCase>> { return this.query("duplicates.list", query); }
  getDuplicateCase(caseId: T.UUID): Promise<import("@/lib/domain/qol").DuplicateCase> { return this.query("duplicates.get", { caseId }); }
  ignoreDuplicateCase(caseId: T.UUID, reason: string): Promise<import("@/lib/domain/qol").DuplicateCase> { return this.mutate("duplicates.ignore", { caseId, reason }); }
  mergeDuplicateMembers(input: import("@/lib/domain/qol").MergeMemberInput): Promise<import("@/lib/domain/qol").DuplicateCase> { return this.mutate("duplicates.merge", input); }
  getOnboardingExperience(audience: import("@/lib/domain/qol").OnboardingAudience): Promise<import("@/lib/domain/qol").OnboardingExperience> { return this.query("onboarding.get", { audience }); }
  subscribeOnboardingExperience(audience: import("@/lib/domain/qol").OnboardingAudience, onValue: (experience: import("@/lib/domain/qol").OnboardingExperience) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("onboarding.get", { audience }, onValue, onError); }
  updateOnboardingProgress(input: { audience: import("@/lib/domain/qol").OnboardingAudience; completedStepKey?: string; dismissed?: boolean; restart?: boolean }): Promise<import("@/lib/domain/qol").OnboardingExperience> { return this.mutate("onboarding.update", input); }
  listPushSubscriptions(): Promise<import("@/lib/domain/qol").PushSubscriptionSummary[]> { return this.query("push.list"); }
  savePushSubscription(input: import("@/lib/domain/qol").PushSubscriptionInput): Promise<import("@/lib/domain/qol").PushSubscriptionSummary> { return this.mutate("push.subscribe", input); }
  revokePushSubscription(subscriptionId: T.UUID): Promise<void> { return this.mutate("push.revoke", { subscriptionId }); }
  getPlatformSnapshot(): Promise<PlatformSnapshot> { return this.query("platform.snapshot"); }
  previewMarketingPreferenceMigration(): Promise<MarketingPreferenceMigrationPreview> { return this.query("platform.marketingMigration.preview"); }
  applyMarketingPreferenceMigration(input: { migrationId?: string; batchSize?: number; reason: string }): Promise<MarketingPreferenceMigrationProgress> { return this.mutate("platform.marketingMigration.apply", input); }
  subscribePlatformSnapshot(onValue: (snapshot: PlatformSnapshot) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("platform.snapshot", {}, onValue, onError); }
  getPlatformGymDetail(gymId: string): Promise<PlatformGymDetail> { return this.query("platform.gym.detail", { gymId }); }
  subscribePlatformGymDetail(gymId: string, onValue: (detail: PlatformGymDetail) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("platform.gym.detail", { gymId }, onValue, onError); }
  listPublicSaasPlans(): Promise<PlatformSaasPlan[]> { return this.query("public.catalog"); }
  subscribePublicSaasPlans(onValue: (plans: PlatformSaasPlan[]) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("public.catalog", {}, onValue, onError); }
  subscribeWebsiteOffer(onValue: (offer: WebsiteOffer) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("public.websiteOffer", {}, onValue, onError); }
  checkPromoCode(input: { code: string; plan: PlatformSaasPlan["name"] }): Promise<PromoCodeCheck> { return this.mutate("public.promo.check", input); }
  getPlatformCommerce(): Promise<PlatformCommerceView> { return this.query("platform.commerce.view"); }
  updateWebsiteOffer(input: { enabled: boolean; places: number; priceMinor: number; reason: string }): Promise<PlatformCommerceView> { return this.mutatePlatform("platform.commerce.website_offer.update", input); }
  updatePaymentDetails(input: PlatformPaymentDetails & { reason: string }): Promise<PlatformCommerceView> { return this.mutatePlatform("platform.commerce.payment_details.update", input); }
  createPromoCode(input: CreatePromoCodeInput): Promise<PlatformCommerceView> { return this.mutatePlatform("platform.promo.create", input); }
  setPromoCodeActive(input: { promoId: string; active: boolean; reason: string }): Promise<PlatformCommerceView> { return this.mutatePlatform("platform.promo.set_active", input); }
  rejectPlatformInvoicePayment(input: { invoiceId: string; reason: string }): Promise<PlatformBillingInvoice> { return this.mutatePlatform("platform.invoice.payment_reject", input); }
  clearPlatformInvoiceCardReview(input: { invoiceId: string; reason: string }): Promise<PlatformBillingInvoice> { return this.mutatePlatform("platform.invoice.card_review_clear", input); }
  getBillingCheckout(organizationId?: string): Promise<BillingCheckout> { return this.query("billing.checkout", { organizationId }); }
  submitPlatformPayment(input: SubmitPlatformPaymentInput): Promise<BillingCheckout> { return this.mutate("billing.payment.submit", input); }
  requestPaymentCorrection(input: { invoiceId: string; reason: string; organizationId?: string }): Promise<BillingCheckout> { return this.mutate("billing.payment.correction_request", input); }
  startCardAutoPay(input: { invoiceId?: string; setup?: boolean; organizationId?: string; acceptCardTerms?: boolean; cardTermsVersion?: string }): Promise<{ checkoutUrl: string }> { return this.billingAction(api.polar.startCardCheckout, input); }
  openCardPortal(input: { organizationId?: string } = {}): Promise<{ portalUrl: string }> { return this.billingAction(api.polar.openCardPortal, input); }
  getBillingPlans(): Promise<BillingPlans> { return this.query("billing.plans"); }
  requestPlanChange(input: { plan: PlatformSaasPlan["name"]; organizationId?: string }): Promise<BillingCheckout> { return this.mutate("billing.plan_change.request", input); }
  cancelPlanChange(input: { invoiceId: string }): Promise<BillingPlans> { return this.mutate("billing.plan_change.cancel", input); }
  requestSubscriptionCancel(input: { reason: string }): Promise<BillingPlans> { return this.mutate("billing.cancel_request.create", input); }
  withdrawSubscriptionCancel(): Promise<BillingPlans> { return this.mutate("billing.cancel_request.withdraw", {}); }
  async requestDemo(input: DemoRequest & { website: string; challengeToken?: string }): Promise<"received"> {
    if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
    try {
      // A mutation cannot call Cloudflare, so the server checks the token first and leaves a one-use marker.
      if (input.challengeToken) await this.transport.action(api.publicChallenge.verify, { token: input.challengeToken });
      await this.transport.mutation(api.gymApplications.requestDemo, input);
      return "received";
    } catch (error) { throw errorFromConvex(error); }
  }

  async listDemoRequests(): Promise<DemoEnquiry[]> {
    if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
    try {
      return await this.transport.query(api.gymApplications.demos, {}) as DemoEnquiry[];
    } catch (error) { throw errorFromConvex(error); }
  }

  async submitGymApplication(input: SubmitGymApplicationInput): Promise<SubmitGymApplicationResult> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      return await this.transport.action(api.gymApplications.submit, input) as SubmitGymApplicationResult;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }
  listGymApplications(query: { status?: PlatformGymApplication["status"]; search?: string } = {}): Promise<PlatformGymApplication[]> {
    return this.query("platform.applications", query);
  }
  subscribePlatformApplications(onValue: (applications: PlatformGymApplication[]) => void, onError?: (error: unknown) => void): Promise<() => void> {
    return this.subscribeQuery("platform.applications", {}, onValue, onError);
  }
  async reviewGymApplication(input: ReviewGymApplicationInput): Promise<PlatformGymApplication> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      return await this.transport.action(api.gymApplications.review, { ...input, correlationId: correlationId() }) as PlatformGymApplication;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }
  saveGymApplicationReviewNote(input: SaveGymApplicationReviewNoteInput): Promise<PlatformGymApplication> {
    return this.mutate("platform.application.note", input);
  }
  async provisionGym(input: ProvisionGymInput): Promise<GymProvisioningResult> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      return await this.transport.action(api.platformProvisioningAction.provision, { ...input, correlationId: correlationId() }) as GymProvisioningResult;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }
  async resendOwnerInvitation(input: ResendOwnerInvitationInput): Promise<ResendOwnerInvitationResult> {
    try {
      if (!this.transport) throw ApiError.of(ERR.CONFIGURATION, "Convex is not configured for this deployment.");
      return await this.transport.action(api.platformProvisioningAction.resendOwnerInvitation, { ...input, correlationId: correlationId() }) as ResendOwnerInvitationResult;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }
  /**
   * Platform subscription controls are scoped to the authenticated platform
   * operator, not to whichever gym workspace was last selected in the app.
   * Keeping this on the platform boundary also prevents a stale tenant/branch
   * selection from routing an admin save through member authorization.
   */
  updatePlatformGym(input: UpdatePlatformGymInput): Promise<MarketplaceGym> { return this.mutatePlatform("platform.gym.update", input); }
  async archivePlatformGym(input: ArchivePlatformGymInput): Promise<void> { await this.mutatePlatform("platform.gym.archive", input); }
  async restorePlatformGym(input: RestorePlatformGymInput): Promise<void> { await this.mutatePlatform("platform.gym.restore", input); }
  async recordPlatformGymView(gymId: string): Promise<void> { await this.mutatePlatform("platform.gym.view_record", { gymId }); }
  listPlatformAudit(query: PlatformAuditQuery = {}): Promise<PlatformAuditPage> { return this.query("platform.audit.list", query); }
  publishPlatformGymProfile(input: { gymId: string; reason: string }): Promise<{ id: string; publishedVersion: number }> { return this.mutatePlatform("platform.gym.profile.publish", input); }
  updatePlatformPlan(input: UpdatePlatformPlanInput): Promise<PlatformSaasPlan> { return this.mutate("platform.plan.update", input); }
  createPlatformInvoice(input: CreatePlatformInvoiceInput): Promise<PlatformBillingInvoice> { return this.mutate("platform.invoice.create", input); }
  issuePlatformInvoice(invoiceId: string): Promise<PlatformBillingInvoice> { return this.mutate("platform.invoice.issue", { invoiceId }); }
  markPlatformInvoicePastDue(invoiceId: string, reason: string): Promise<PlatformBillingInvoice> { return this.mutate("platform.invoice.past_due", { invoiceId, reason }); }
  recordPlatformInvoicePayment(input: RecordPlatformInvoicePaymentInput): Promise<PlatformBillingInvoice> { return this.mutate("platform.invoice.payment", input); }
  voidPlatformInvoice(invoiceId: string, reason: string): Promise<PlatformBillingInvoice> { return this.mutate("platform.invoice.void", { invoiceId, reason }); }
  waivePlatformInvoiceReactivationFee(invoiceId: string, reason: string): Promise<PlatformBillingInvoice> { return this.mutate("platform.invoice.reactivation_fee.waive", { invoiceId, reason }); }
  listSupportCases(): Promise<PlatformSupportCase[]> { return this.query("support.list"); }
  subscribeSupportCases(onValue: (cases: PlatformSupportCase[]) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("support.list", {}, onValue, onError); }
  createSupportCase(input: CreateSupportCaseInput): Promise<PlatformSupportCase> { return this.mutate("support.create", input); }
  replyToSupportCase(caseId: string, body: string): Promise<PlatformSupportCase> { return this.mutate("support.reply", { caseId, body }); }
  resolvePlatformSupportCase(caseId: string, resolutionSummary: string): Promise<PlatformSupportCase> { return this.mutate("platform.support.resolve", { caseId, resolutionSummary }); }
  reopenPlatformSupportCase(caseId: string): Promise<PlatformSupportCase> { return this.mutate("platform.support.reopen", { caseId }); }
  assignPlatformSupportCase(caseId: string, assigneeId?: string): Promise<PlatformSupportCase> { return this.mutate("platform.support.assign", { caseId, assigneeId }); }
  replyToPlatformSupportCase(caseId: string, body: string): Promise<PlatformSupportCase> { return this.mutate("platform.support.reply", { caseId, body }); }
  listNotifications(): Promise<OperationalNotification[]> { return this.query("notifications.list"); }
  subscribeNotifications(onValue: (notifications: OperationalNotification[]) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("notifications.list", {}, onValue, onError); }
  setNotificationRead(notificationId: string, read: boolean): Promise<OperationalNotification> { return this.mutate("notifications.read", { notificationId, read }); }
  async markAllNotificationsRead(): Promise<void> { await this.mutate("notifications.readAll", {}); }

  async getDashboard(query: DashboardQuery): Promise<T.DashboardData> {
    return dashboardWithTodayQueue(await this.query("dashboard", query));
  }
  subscribeDashboard(query: DashboardQuery, onValue: (dashboard: T.DashboardData) => void, onError?: (error: unknown) => void): Promise<() => void> {
    return this.subscribeQuery<T.DashboardData>("dashboard", query, (dashboard) => onValue(dashboardWithTodayQueue(dashboard)), onError);
  }
  getOperatingBrief(query: OperatingBriefQuery): Promise<T.OperatingBrief> { return this.query("dashboard.brief", query); }
  listMembers(query: MemberListQuery): Promise<T.Page<T.MemberSummary>> { return this.query("members.list", query); }
  getMember(memberId: T.UUID): Promise<T.MemberDetail> { return this.query("members.get", { memberId }); }
  subscribeMember(memberId: T.UUID, onValue: (member: T.MemberDetail) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("members.get", { memberId }, onValue, onError); }
  createMember(input: T.CreateMemberInput): Promise<T.CreateMemberResult> { return this.mutate("members.create", input); }
  createMemberMembershipSale(input: T.CreateMemberMembershipSaleInput): Promise<T.CreateMemberMembershipSaleResult> { return this.mutate("members.create_and_sell", input); }
  updateMember(memberId: T.UUID, input: T.UpdateMemberInput): Promise<T.MemberDetail> { return this.mutate("members.update", { memberId, ...input }); }
  async archiveMember(memberId: T.UUID, input: { reason: string }): Promise<void> { await this.mutate("members.archive", { memberId, ...input }); }
  restoreMember(memberId: T.UUID, input: { reason: string }): Promise<T.MemberDetail> { return this.mutate("members.restore", { memberId, ...input }); }
  async deleteMember(memberId: T.UUID, input: { reason: string; confirmation: string }): Promise<void> { await this.mutate("members.delete", { memberId, ...input }); }
  checkMemberDuplicates(input: { phone?: string; email?: string }): Promise<T.DuplicateMatch[]> { return this.query("members.duplicates", input); }
  listMemberTimeline(memberId: T.UUID, query?: TimelineQuery): Promise<T.Page<T.TimelineEvent>> { return this.query("members.timeline", { memberId, ...(query ?? {}) }); }
  addMemberNote(memberId: T.UUID, input: { body: string }): Promise<T.TimelineEvent> { return this.mutate("members.note", { memberId, ...input }); }
  logMemberContactAttempt(memberId: T.UUID, input: T.ContactAttemptInput): Promise<T.TimelineEvent> { return this.mutate("members.contact", { memberId, ...input }); }

  listPlans(query: PlanListQuery): Promise<T.Page<T.MembershipPlan>> { return this.query("plans.list", query); }
  createPlan(input: T.CreatePlanInput): Promise<T.MembershipPlan> { return this.mutate("plans.create", input); }
  updatePlan(planId: T.UUID, input: T.UpdatePlanInput): Promise<T.MembershipPlan> { return this.mutate("plans.update", { planId, ...input }); }

  getGymPublicProfile(): Promise<T.GymPublicProfile> { return this.query("profiles.gym.get"); }
  subscribeGymPublicProfile(onValue: (profile: T.GymPublicProfile) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("profiles.gym.get", {}, onValue, onError); }
  listGymProfileVersions(): Promise<T.GymProfileVersion[]> { return this.query("profiles.gym.versions"); }
  saveGymPublicProfile(input: T.UpdateGymPublicProfileInput): Promise<T.GymPublicProfile> { return this.mutate("profiles.gym.save", input); }
  publishGymPublicProfile(): Promise<T.GymPublicProfile> { return this.mutate("profiles.gym.publish", {}); }
  unpublishGymPublicProfile(reason: string): Promise<T.GymPublicProfile> { return this.mutate("profiles.gym.unpublish", { reason }); }
  async uploadMediaAsset(input: { ownerType: T.MediaAssetOwnerType; ownerId: T.UUID; altText?: string; file: Blob }): Promise<T.MediaAsset> {
    if (!this.transport || !this.organizationId) throw ApiError.of(ERR.CONFIGURATION, "Select a gym workspace before uploading media.");
    const request = { organizationId: this.organizationId, activeBranchId: this.activeBranchId, correlationId: correlationId(), ownerType: input.ownerType, ownerPublicId: input.ownerId };
    try {
      const uploadUrl = await this.transport.mutation(api.media.generateUploadUrl, request) as string;
      const response = await fetch(uploadUrl, { method: "POST", headers: { "Content-Type": input.file.type || "application/octet-stream" }, body: input.file });
      if (!response.ok) throw ApiError.of(ERR.VALIDATION, "The image upload could not be completed.");
      const payload = await response.json() as { storageId?: string };
      if (!payload.storageId) throw ApiError.of(ERR.VALIDATION, "The image upload did not return a storage identifier.");
      return await this.transport.action(api.media.finalizeUpload, { ...request, altText: input.altText, storageId: payload.storageId }) as T.MediaAsset;
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }
  async discardDraftMediaAsset(assetId: T.UUID): Promise<void> {
    if (!this.transport || !this.organizationId) throw ApiError.of(ERR.CONFIGURATION, "Select a gym workspace before discarding media.");
    try {
      await this.transport.mutation(api.media.discardDraft, { organizationId: this.organizationId, activeBranchId: this.activeBranchId, correlationId: correlationId(), assetId });
    } catch (error) {
      throw error instanceof ApiError ? error : errorFromConvex(error);
    }
  }

  getPtWorkspace(): Promise<T.PtWorkspace> { return this.query("pt.workspace"); }
  subscribePtWorkspace(onValue: (workspace: T.PtWorkspace) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("pt.workspace", {}, onValue, onError); }
  getPtMemberExperience(membershipId: T.UUID): Promise<T.PtMemberExperience> { return this.query("pt.member", { membershipId }); }
  subscribePtMemberExperience(membershipId: T.UUID, onValue: (experience: T.PtMemberExperience) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("pt.member", { membershipId }, onValue, onError); }
  getCustomerPtExperience(membershipId: T.UUID): Promise<T.PtMemberExperience> { return this.query("customer.pt", { membershipId }); }
  subscribeCustomerPtExperience(membershipId: T.UUID, onValue: (experience: T.PtMemberExperience) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("customer.pt", { membershipId }, onValue, onError); }
  upsertPtTrainerProfile(input: T.UpsertPtTrainerProfileInput): Promise<T.PtTrainerProfile> { return this.mutate("pt.trainer.upsert", input); }
  upsertPtPackage(input: T.UpsertPtPackageInput): Promise<T.PtPackage> { return this.mutate("pt.package.upsert", input); }
  deletePtPackage(packageId: T.UUID, reason: string): Promise<void> { return this.mutate("pt.package.delete", { packageId, reason }); }
  replacePtAvailability(input: T.ReplacePtAvailabilityInput): Promise<T.PtTrainerProfile> { return this.mutate("pt.availability.replace", input); }
  listPtAvailableSlots(input: { trainerProfileId: T.UUID; branchId: T.UUID; from: T.ISODate; to: T.ISODate }): Promise<T.PtAvailableSlot[]> { return this.query("pt.slots", input); }
  listCustomerPtAvailableSlots(input: { membershipId: T.UUID; trainerProfileId: T.UUID; branchId: T.UUID; from: T.ISODate; to: T.ISODate }): Promise<T.PtAvailableSlot[]> { return this.query("customer.pt.slots", input); }
  createPtBooking(input: T.CreatePtBookingInput): Promise<T.PtBooking> { return this.mutate("pt.booking.create", input); }
  createCustomerPtBooking(input: T.CreatePtBookingInput): Promise<T.PtBooking> { return this.mutate("customer.pt.booking.create", input); }
  cancelPtBooking(bookingId: T.UUID, input: { reason: string; cancelledByGym?: boolean }): Promise<T.PtBooking> { return this.mutate("pt.booking.cancel", { bookingId, ...input }); }
  cancelCustomerPtBooking(bookingId: T.UUID, reason: string): Promise<T.PtBooking> { return this.mutate("customer.pt.booking.cancel", { bookingId, reason }); }
  reschedulePtBooking(input: T.ReschedulePtBookingInput): Promise<T.PtBooking> { return this.mutate("pt.booking.reschedule", input); }
  rescheduleCustomerPtBooking(input: T.ReschedulePtBookingInput): Promise<T.PtBooking> { return this.mutate("customer.pt.booking.reschedule", input); }
  completePtBooking(bookingId: T.UUID, input: { reason?: string } = {}): Promise<T.PtBooking> { return this.mutate("pt.booking.complete", { bookingId, ...input }); }
  markPtBookingNoShow(bookingId: T.UUID, input: { reason?: string } = {}): Promise<T.PtBooking> { return this.mutate("pt.booking.no_show", { bookingId, ...input }); }
  requestPtPackage(input: T.RequestPtPackageInput): Promise<T.PtPackageOrder> { return this.mutate("pt.package.request", input); }
  requestCustomerPtPackage(input: T.RequestPtPackageInput): Promise<T.PtPackageOrder> { return this.mutate("customer.pt.package.request", input); }
  cancelPtPackageOrder(orderId: T.UUID, input: T.CancelPtPackageInput): Promise<T.PtPackageOrder> { return this.mutate("pt.package.cancel", { orderId, ...input }); }
  refundPtPackage(orderId: T.UUID, input: T.RefundPtPackageInput): Promise<T.PtPackageOrder> { return this.mutate("pt.package.refund", { orderId, ...input }); }
  previewPtIntroductoryCredits(sessionCount = 2): Promise<T.PtIntroductoryCreditPreview> { return this.query("pt.introductory.preview", { sessionCount }); }
  applyPtIntroductoryCredits(input: { sessionCount: number; reason: string; idempotencyKey: string }): Promise<T.PtIntroductoryCreditApplyResult> { return this.mutate("pt.introductory.apply", input); }

  listMemberships(query: MembershipListQuery): Promise<T.Page<T.MembershipSummary>> { return this.query("memberships.list", query); }
  getMembership(membershipId: T.UUID): Promise<T.MembershipDetail> { return this.query("memberships.get", { membershipId }); }
  subscribeMembership(membershipId: T.UUID, onValue: (membership: T.MembershipDetail) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("memberships.get", { membershipId }, onValue, onError); }
  createMembershipSale(input: T.CreateMembershipSaleInput): Promise<T.MembershipSaleResult> { return this.mutate("memberships.sale", input); }
  renewMembership(membershipId: T.UUID, input: T.RenewMembershipInput): Promise<T.MembershipSaleResult> { return this.mutate("memberships.renew", { membershipId, ...input }); }
  changeMembershipPlan(membershipId: T.UUID, input: T.ChangeMembershipPlanInput): Promise<T.MembershipSaleResult> { return this.mutate("memberships.plan_change", { membershipId, ...input }); }
  freezeMembership(membershipId: T.UUID, input: T.FreezeMembershipInput): Promise<T.MembershipDetail> { return this.mutate("memberships.freeze", { membershipId, ...input }); }
  requestMembershipFreeze(input: T.RequestMembershipFreezeInput): Promise<T.MembershipFreezeRequest> { return this.mutate("customer.membership.freezeRequest", input); }
  getCustomerFreezePolicy(membershipId: T.UUID): Promise<T.CustomerFreezePolicy> { return this.query("customer.membership.freezePolicy", { membershipId }); }
  listCustomerFreezeRequests(membershipId: T.UUID): Promise<T.MembershipFreezeRequest[]> { return this.query("customer.membership.freezeRequests", { membershipId }); }
  listFreezeRequests(query: { status?: T.FreezeRequestStatus } = {}): Promise<T.MembershipFreezeRequest[]> { return this.query("memberships.freeze_requests.list", query); }
  decideFreezeRequest(input: T.DecideFreezeRequestInput): Promise<T.MembershipFreezeRequest> { return this.mutate("memberships.freeze_request.decide", input); }
  unfreezeMembership(membershipId: T.UUID, input: { reason: string }): Promise<T.MembershipDetail> { return this.mutate("memberships.unfreeze", { membershipId, ...input }); }
  extendMembership(membershipId: T.UUID, input: T.ExtendMembershipInput): Promise<T.MembershipDetail> { return this.mutate("memberships.extend", { membershipId, ...input }); }
  cancelMembership(membershipId: T.UUID, input: T.CancelMembershipInput): Promise<T.MembershipDetail> { return this.mutate("memberships.cancel", { membershipId, ...input }); }
  transferMembership(membershipId: T.UUID, input: T.TransferMembershipInput): Promise<T.MembershipDetail> { return this.mutate("memberships.transfer", { membershipId, ...input }); }

  listLeads(query: LeadListQuery): Promise<T.Page<T.LeadSummary>> { return this.query("leads.list", query); }
  subscribeLeads(query: LeadListQuery, onValue: (page: T.Page<T.LeadSummary>) => void, onError?: (error: unknown) => void): Promise<() => void> {
    return this.subscribeQuery("leads.list", query, onValue, onError);
  }
  getLead(leadId: T.UUID): Promise<T.LeadDetail> { return this.query("leads.get", { leadId }); }
  subscribeLead(leadId: T.UUID, onValue: (lead: T.LeadDetail) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("leads.get", { leadId }, onValue, onError); }
  createLead(input: T.CreateLeadInput): Promise<T.LeadDetail> { return this.mutate("leads.create", input); }
  updateLead(leadId: T.UUID, input: T.UpdateLeadInput): Promise<T.LeadDetail> { return this.mutate("leads.update", { leadId, ...input }); }
  setLeadContactPreference(leadId: T.UUID, input: { doNotContact: boolean; reason?: string }): Promise<T.LeadDetail> { return this.mutate("leads.contact_preference", { leadId, ...input }); }
  updateLeadContact(leadId: T.UUID, input: T.UpdateLeadContactInput): Promise<T.LeadDetail> { return this.mutate("leads.update_contact", { leadId, ...input }); }
  logContactAttempt(leadId: T.UUID, input: T.ContactAttemptInput): Promise<T.LeadDetail> { return this.mutate("leads.contact", { leadId, ...input }); }
  updateTrialBooking(bookingId: T.UUID, input: { status: Extract<T.TrialBookingStatus, "confirmed" | "completed" | "no_show" | "cancelled">; note?: string }): Promise<T.LeadDetail> { return this.mutate("trials.update", { bookingId, ...input }); }
  scheduleLeadTrial(leadId: T.UUID, input: T.ScheduleLeadTrialInput): Promise<T.LeadDetail> { return this.mutate("trials.schedule_for_lead", { leadId, ...input }); }
  collectDayPassPayment(bookingId: T.UUID, input: T.CollectDayPassPaymentInput): Promise<T.LeadDetail> { return this.mutate("trials.collect_day_pass", { bookingId, ...input }); }
  createOffer(input: CreateOfferInput): Promise<T.Offer> { return this.mutate("offers.create", input); }
  markOfferDelivered(offerId: T.UUID, input: MarkOfferDeliveredInput): Promise<T.Offer> { return this.mutate("offers.deliver", { offerId, ...input }); }
  recordOfferOutcome(offerId: T.UUID, input: RecordOfferOutcomeInput): Promise<T.Offer> { return this.mutate("offers.respond", { offerId, ...input }); }
  listTasks(query: TaskListQuery): Promise<T.Page<T.Task>> { return this.query("tasks.list", query); }
  subscribeTasks(query: TaskListQuery, onValue: (page: T.Page<T.Task>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("tasks.list", query, onValue, onError); }
  createFollowUp(input: T.CreateTaskInput): Promise<T.Task> { return this.mutate("tasks.create", input); }
  completeTask(taskId: T.UUID, input: T.CompleteTaskInput): Promise<T.Task> { return this.mutate("tasks.complete", { taskId, ...input }); }
  completeLeadSale(leadId: T.UUID, input: T.CompleteLeadSaleInput): Promise<T.CompleteLeadSaleResult> { return this.mutate("leads.complete_sale", { leadId, ...input }); }
  listRenewalQueue(query: RenewalQueueQuery): Promise<T.Page<T.RenewalQueueItem>> { return this.query("renewal.queue", query); }
  subscribeRenewalQueue(query: RenewalQueueQuery, onValue: (page: T.Page<T.RenewalQueueItem>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("renewal.queue", query, onValue, onError); }
  listAtRiskMembers(query: T.AtRiskMemberQuery): Promise<T.Page<T.AtRiskMemberItem>> { return this.query("retention.queue", query); }
  subscribeAtRiskMembers(query: T.AtRiskMemberQuery, onValue: (page: T.Page<T.AtRiskMemberItem>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("retention.queue", query, onValue, onError); }
  async snoozeAtRiskMember(input: T.SnoozeAtRiskMemberInput): Promise<void> { await this.mutate("retention.snooze", input); }

  previewCheckIn(input: { branchId: T.UUID; query: string }): Promise<T.CheckInPreview> { return this.query("checkins.preview", input); }
  createCheckIn(input: T.CreateCheckInInput): Promise<T.CheckInResult> { return this.mutate("checkins.create", input); }
  overrideCheckIn(input: T.OverrideCheckInInput): Promise<T.CheckInResult> { return this.mutate("checkins.override", input); }
  listRecentCheckIns(query: RecentCheckInQuery): Promise<T.Page<T.CheckInSummary>> { return this.query("checkins.list", query); }
  subscribeRecentCheckIns(query: RecentCheckInQuery, onValue: (page: T.Page<T.CheckInSummary>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("checkins.list", query, onValue, onError); }
  getOccupancy(branchId: T.UUID): Promise<T.OccupancySnapshot> { return this.query("checkins.occupancy", { branchId }); }
  subscribeOccupancy(branchId: T.UUID, onValue: (occupancy: T.OccupancySnapshot) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("checkins.occupancy", { branchId }, onValue, onError); }

  listTransactions(query: TransactionListQuery): Promise<T.Page<T.TransactionSummary>> { return this.query("transactions.list", query); }
  subscribeTransactions(query: TransactionListQuery, onValue: (page: T.Page<T.TransactionSummary>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("transactions.list", query, onValue, onError); }
  createPayment(input: T.CreatePaymentInput, idempotencyKey: string): Promise<T.ReceiptDetail> { return this.mutate("payments.create", { ...input, idempotencyKey }); }
  refundPayment(paymentId: T.UUID, input: T.RefundPaymentInput): Promise<T.ReceiptDetail> { return this.mutate("payments.refund", { paymentId, ...input }); }
  voidPayment(paymentId: T.UUID, input: T.VoidPaymentInput): Promise<T.ReceiptDetail> { return this.mutate("payments.void", { paymentId, ...input }); }
  getDeskOutcome(input: import("./GymOSApi").DeskLookup): Promise<import("./GymOSApi").DeskOutcome | null> {
    return this.query("desk.outcome", input);
  }
  getReceipt(receiptId: T.UUID): Promise<T.ReceiptDetail> { return this.query("receipts.get", { receiptId }); }
  checkoutRetail(input: T.RetailCheckoutInput): Promise<T.ReceiptDetail & { receiptId: T.UUID; retailSale: T.RetailSale }> { return this.mutate("operations.retail.checkout", input); }
  refundRetailSale(saleId: T.UUID, input: T.RefundRetailSaleInput): Promise<T.ReceiptDetail & { retailSale: T.RetailSale }> { return this.mutate("operations.retail.refund", { saleId, ...input }); }
  voidRetailSale(saleId: T.UUID, input: T.VoidRetailSaleInput): Promise<T.ReceiptDetail & { retailSale: T.RetailSale }> { return this.mutate("operations.retail.void", { saleId, ...input }); }
  openCashShift(input: T.OpenCashShiftInput): Promise<T.CashShift> { return this.mutate("shifts.open", input); }
  async getCurrentCashShift(branchId: T.UUID): Promise<T.CashShift | null> {
    const current = await this.query<{ shift: T.CashShift; totals: T.ShiftTotals } | null>("shifts.current", { branchId });
    return current?.shift ?? null;
  }
  getCurrentShiftTotals(branchId: T.UUID): Promise<{ shift: T.CashShift; totals: T.ShiftTotals } | null> { return this.query("shifts.current", { branchId }); }
  subscribeCurrentShiftTotals(branchId: T.UUID, onValue: (value: { shift: T.CashShift; totals: T.ShiftTotals } | null) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("shifts.current", { branchId }, onValue, onError); }
  closeCashShift(shiftId: T.UUID, input: T.CloseCashShiftInput): Promise<T.CashShift> { return this.mutate("shifts.close", { shiftId, ...input }); }
  listCashShifts(query: { branchId?: T.UUID; page?: number; pageSize?: number }): Promise<T.Page<T.CashShift>> { return this.query("shifts.list", query); }
  subscribeCashShifts(query: { branchId?: T.UUID; page?: number; pageSize?: number }, onValue: (page: T.Page<T.CashShift>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("shifts.list", query, onValue, onError); }
  reviewVariance(shiftId: T.UUID, input: { decision: "approved" | "rejected"; note: string }): Promise<T.CashShift> { return this.mutate("shifts.review", { shiftId, ...input }); }
  getDailyReconciliation(query: { branchId: T.UUID; date: T.ISODate }): Promise<T.ReconciliationReport> { return this.query("reconciliation.daily", query); }

  listAccountingAccounts(query: { search?: string } = {}): Promise<T.AccountingAccount[]> { return this.query("accounting.accounts.list", query); }
  listAccountingPeriods(query: { status?: T.AccountingPeriodStatus } = {}): Promise<T.AccountingPeriod[]> { return this.query("accounting.periods.list", query); }
  listAccountingJournalEntries(query: T.AccountingJournalQuery = {}): Promise<T.Page<T.AccountingJournalEntrySummary>> { return this.query("accounting.journal_entries.list", query); }
  getAccountingJournalEntry(entryId: T.UUID): Promise<T.AccountingJournalEntryDetail> { return this.query("accounting.journal_entries.get", { entryId }); }
  getAccountingTrialBalance(query: { branchId?: T.UUID; periodId?: T.UUID } = {}): Promise<T.AccountingTrialBalance> { return this.query("accounting.trial_balance", query); }
  postManualJournal(input: T.PostManualJournalInput): Promise<T.AccountingJournalEntryDetail> { return this.mutate("accounting.manual_journal.post", input); }
  listAccountingSourcePostings(query: T.AccountingSourcePostingQuery = {}): Promise<T.Page<T.AccountingSourcePosting>> { return this.query("accounting.source_postings.list", query); }
  refreshAccountingSourceQueue(input: T.RefreshAccountingSourceQueueInput = {}): Promise<T.RefreshAccountingSourceQueueResult> { return this.mutate("accounting.source_postings.refresh", input); }
  postAccountingSource(input: T.PostAccountingSourceInput): Promise<T.AccountingSourcePosting> { return this.mutate("accounting.source.post", input); }
  postReadyAccountingSources(input: T.PostReadyAccountingSourcesInput = {}): Promise<T.PostReadyAccountingSourcesResult> { return this.mutate("accounting.source.post_ready", input); }
  excludeAccountingSource(input: T.ReviewAccountingSourceInput): Promise<T.AccountingSourcePosting> { return this.mutate("accounting.source.exclude", input); }
  reconsiderAccountingSource(input: T.ReviewAccountingSourceInput): Promise<T.AccountingSourcePosting> { return this.mutate("accounting.source.reconsider", input); }
  reverseAccountingEntry(entryId: T.UUID, input: { reason: string; idempotencyKey: string }): Promise<T.AccountingJournalEntryDetail> { return this.mutate("accounting.entry.reverse", { entryId, ...input }); }
  closeAccountingPeriod(periodId: T.UUID, reason: string): Promise<T.AccountingPeriod> { return this.mutate("accounting.period.close", { periodId, reason }); }
  reopenAccountingPeriod(periodId: T.UUID, reason: string): Promise<T.AccountingPeriod> { return this.mutate("accounting.period.reopen", { periodId, reason }); }

  getIncomeStatement(input: T.ManagementReportInput): Promise<T.IncomeStatement> { return this.query("reports.income_statement", input); }
  getBalanceSheet(input: T.ManagementReportInput): Promise<T.BalanceSheet> { return this.query("reports.balance_sheet", input); }
  getCashflowStatement(input: T.ManagementReportInput): Promise<T.CashflowStatement> { return this.query("reports.cashflow_statement", input); }
  getGeneralManagerAnalysis(input: T.ManagementReportInput): Promise<T.GeneralManagerAnalysis> { return this.query("reports.gm_analysis", input); }

  getAutomationMonitoringSummary(): Promise<import("@/lib/domain/qol").AutomationMonitoringSummary> { return this.query("automations.monitoring"); }
  listAutomationRules(): Promise<T.AutomationRule[]> { return this.query("automations.rules"); }
  getAutomationRule(id: T.UUID): Promise<T.AutomationRule> { return this.query("automations.rule", { id }); }
  createAutomationRule(input: T.CreateAutomationRuleInput): Promise<T.AutomationRule> { return this.mutate("automations.rule.create", input); }
  updateAutomationRule(id: T.UUID, input: T.UpdateAutomationRuleInput): Promise<T.AutomationRule> { return this.mutate("automations.rule.update", { id, ...input }); }
  listAutomationExecutions(query: ExecutionQuery): Promise<T.Page<T.AutomationExecution>> { return this.query("automations.executions", query); }
  subscribeAutomationExecutions(query: ExecutionQuery, onValue: (page: T.Page<T.AutomationExecution>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("automations.executions", query, onValue, onError); }
  getAutomationExecution(id: T.UUID): Promise<T.AutomationExecutionDetail> { return this.query("automations.execution", { id }); }
  previewAutomationRun(ruleId: T.UUID): Promise<T.AutomationRunPreview> { return this.query("automations.run.preview", { ruleId }); }
  runAutomationRuleNow(ruleId: T.UUID, reason: string): Promise<{ created: number; skippedDuplicates: number }> { return this.mutate("automations.run", { ruleId, reason }); }
  retryAutomationExecution(executionId: T.UUID, reason: string): Promise<T.AutomationExecutionDetail> { return this.mutate("automations.execution.retry", { executionId, reason }); }
  listMessageTemplates(): Promise<T.MessageTemplate[]> { return this.query("automations.templates"); }
  listOperationalEmailDeliveries(query: T.ListQuery = {}): Promise<T.Page<T.OperationalEmailDelivery>> { return this.query("operationalEmails.list", query); }
  subscribeOperationalEmailDeliveries(query: T.ListQuery, onValue: (page: T.Page<T.OperationalEmailDelivery>) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("operationalEmails.list", query, onValue, onError); }
  requestExport(input: import("@/lib/domain/qol").ExportRequestInput): Promise<import("@/lib/domain/qol").ExportJob> { return this.mutate("exports.request", input); }
  listExportJobs(organizationId?: string): Promise<import("@/lib/domain/qol").ExportJob[]> { return this.query("exports.list", organizationId ? { organizationId } : {}); }
  fetchExportPart(input: import("@/lib/domain/qol").ExportPartInput): Promise<import("@/lib/domain/qol").ExportPart> { return this.query("exports.page", input); }
  requestMemberPersonalDataExport(idempotencyKey: string, locale?: "en" | "ar"): Promise<import("@/lib/domain/qol").ExportJob> { return this.mutate("exports.member_personal_data", { idempotencyKey, locale }); }
  searchWorkspace(search: string): Promise<import("@/lib/domain/qol").WorkspaceSearchResult[]> { return this.query("workspace.search", { search }); }
  listRecentWorkspaceItems(): Promise<import("@/lib/domain/qol").RecentWorkspaceItem[]> { return this.query("workspace.recents"); }
  async recordRecentWorkspaceItem(item: Omit<import("@/lib/domain/qol").RecentWorkspaceItem, "viewedAt">): Promise<void> { await this.mutate("workspace.recent.record", item); }
  async clearRecentWorkspaceItems(): Promise<void> { await this.mutate("workspace.recents.clear"); }
  listPinnedWorkspaceItems(): Promise<import("@/lib/domain/qol").PinnedWorkspaceItem[]> { return this.query("workspace.pins"); }
  pinWorkspaceItem(item: Omit<import("@/lib/domain/qol").PinnedWorkspaceItem, "id" | "position" | "createdAt"> & { position?: number }): Promise<import("@/lib/domain/qol").PinnedWorkspaceItem> { return this.mutate("workspace.pin.upsert", item); }
  async unpinWorkspaceItem(id: T.UUID): Promise<void> { await this.mutate("workspace.pin.delete", { id }); }
  listAuditEvents(query: AuditQuery): Promise<T.AuditEventPage> { return this.query("audit.list", query); }

  getOrganizationSettings(): Promise<T.OrganizationSettings> { return this.query("settings.get"); }
  getBrandKit(): Promise<T.BrandKit> { return this.query("settings.brand.get"); }
  updateBrandKit(input: T.UpdateBrandKitInput): Promise<T.BrandKit> { return this.mutate("settings.brand.update", input); }
  getWorkspaceAccess(): Promise<T.WorkspaceAccess> { return this.query("workspace.access"); }
  subscribeWorkspaceAccess(onValue: (access: T.WorkspaceAccess) => void, onError?: (error: unknown) => void): Promise<() => void> { return this.subscribeQuery("workspace.access", {}, onValue, onError); }
  getOrganizationEntitlements(): Promise<T.OrganizationEntitlements> { return this.query("workspace.entitlements"); }
  getWorkspaceModulePreferences(): Promise<T.WorkspaceModulePreferences> { return this.query("workspace.preferences"); }
  getWorkspaceModuleStatus(moduleKey: T.WorkspaceModuleKey): Promise<T.WorkspaceModuleStatus> { return this.query("workspace.module", { moduleKey }); }
  updateWorkspaceModulePreferences(input: T.UpdateWorkspaceModulePreferencesInput): Promise<T.WorkspaceAccess> { return this.mutate("workspace.preferences.update", input); }
  updateOrganizationSettings(input: T.UpdateOrganizationSettingsInput): Promise<T.OrganizationSettings> { return this.mutate("settings.organization.update", input); }
  updatePaymentMethods(input: T.PaymentMethod[]): Promise<T.OrganizationSettings> { return this.mutate("settings.paymentMethods", { paymentMethods: input }); }
  updateNotificationSettings(input: T.NotificationSettings): Promise<T.OrganizationSettings> { return this.mutate("settings.notifications", { notifications: input }); }
  updateOperationalPolicies(input: T.OperationalPolicies): Promise<T.OrganizationSettings> { return this.mutate("settings.operationalPolicies", { operationalPolicies: input }); }
  updateApprovalReview(input: T.ApprovalReviewSetting): Promise<T.OrganizationSettings> { return this.mutate("settings.approvalReview", { required: input.required, reviewerRole: input.reviewerRole }); }
  getOperationalEmailSettings(): Promise<T.OperationalEmailActivationSettings> { return this.query("settings.operationalEmail.get"); }
  updateOperationalEmailSettings(input: { enabledKinds: string[]; reason: string }): Promise<T.OperationalEmailActivationSettings> { return this.mutate("settings.operationalEmail.update", input); }
  listBranches(): Promise<T.Branch[]> { return this.query("branches.list"); }
  upsertBranch(input: { id?: T.UUID; name: string; code: string; address: string; phone: string; capacity: number; status: "active" | "inactive" }): Promise<T.Branch> { return this.mutate("branches.upsert", input); }
  listZones(input: { branchId?: T.UUID; includeArchived?: boolean } = {}): Promise<T.Zone[]> { return this.query("zones.list", input); }
  upsertZone(input: T.UpsertZoneInput): Promise<T.Zone> { return this.mutate("zones.upsert", input); }
  archiveZone(zoneId: T.UUID): Promise<T.Zone> { return this.mutate("zones.archive", { id: zoneId }); }
  listProducts(query: { search?: string; includeArchived?: boolean } = {}): Promise<T.Product[]> { return this.query("operations.products.list", query); }
  upsertProduct(input: T.UpsertProductInput): Promise<T.Product> { return this.mutate("operations.product.upsert", input); }
  deleteProduct(input: T.DeleteProductInput): Promise<T.DeleteProductResult> { return this.mutate("operations.product.delete", input); }
  archiveProduct(productId: T.UUID, reason: string): Promise<T.Product> { return this.mutate("operations.product.archive", { id: productId, reason }); }
  listSuppliers(query: { search?: string; includeArchived?: boolean } = {}): Promise<T.Supplier[]> { return this.query("operations.suppliers.list", query); }
  upsertSupplier(input: T.UpsertSupplierInput): Promise<T.Supplier> { return this.mutate("operations.supplier.upsert", input); }
  archiveSupplier(supplierId: T.UUID, reason: string): Promise<T.Supplier> { return this.mutate("operations.supplier.archive", { id: supplierId, reason }); }
  listInventory(input: { branchId?: T.UUID; productId?: T.UUID } = {}): Promise<T.InventoryBalance[]> { return this.query("operations.inventory.list", input); }
  recordStockMovement(input: Parameters<GymOSApi["recordStockMovement"]>[0]): Promise<T.StockMovement> { return this.mutate("operations.stock_movement.record", input); }
  transferInventory(input: T.InventoryTransferInput): Promise<T.InventoryTransferResult> { return this.mutate("operations.inventory.transfer", input); }
  listStockMovements(query: { branchId?: T.UUID; productId?: T.UUID; page?: number; pageSize?: number } = {}): Promise<T.Page<T.StockMovement>> { return this.query("operations.stock_movements.list", query); }
  listLowStockAlerts(input: { branchId?: T.UUID; includeDismissed?: boolean } = {}): Promise<T.LowStockAlert[]> { return this.query("operations.low_stock.list", input); }
  refreshLowStockAlerts(input: { branchId?: T.UUID } = {}): Promise<T.LowStockAlert[]> { return this.mutate("operations.low_stock.refresh", input); }
  dismissLowStockAlert(input: { alertId: T.UUID; reason: string }): Promise<T.LowStockAlert> { return this.mutate("operations.low_stock.dismiss", input); }
  createPurchaseOrder(input: T.CreatePurchaseOrderInput): Promise<T.PurchaseOrder> { return this.mutate("operations.purchase_order.create", input); }
  updatePurchaseOrderDeliveryDate(input: { purchaseOrderId: T.UUID; expectedDeliveryDate?: string }): Promise<T.PurchaseOrder> { return this.mutate("operations.purchase_order.delivery_date", input); }
  approvePurchaseOrder(purchaseOrderId: T.UUID, reason?: string): Promise<T.PurchaseOrder> { return this.mutate("operations.purchase_order.approve", { id: purchaseOrderId, reason }); }
  listPurchaseOrders(query: { branchId?: T.UUID; status?: T.PurchaseOrderStatus } = {}): Promise<T.PurchaseOrder[]> { return this.query("operations.purchase_orders.list", query); }
  receivePurchaseOrder(input: T.ReceivePurchaseOrderInput): Promise<T.PurchaseOrder> { return this.mutate("operations.purchase_order.receive", input); }
  notifyPurchaseOrderSupplier(input: { purchaseOrderId: T.UUID; channel?: "supplier_email" | "supplier_sms"; reason: string }): Promise<T.SupplierNotificationResult> { return this.mutate("operations.supplier_notification.preview", input); }
  getMessagingStatus(): Promise<T.MessagingStatus> { return this.query("messaging.status", {}); }
  listMessageTemplateCatalogue(): Promise<T.MessageTemplateCatalogueEntry[]> { return this.query("messaging.templates.catalogue", {}); }
  listMyPlatformInvoices(): Promise<PlatformBillingInvoice[]> { return this.query("billing.invoices.list", {}); }
  getSubscriptionAgreementContext(options: { language?: "en" | "ar" } = {}): Promise<T.SubscriptionAgreementContext> { return this.query("legal.agreement.current", options); }
  signSubscriptionAgreement(input: T.SignSubscriptionAgreementInput): Promise<T.SubscriptionAgreement> { return this.mutate("legal.agreement.sign", input); }
  listPlatformAgreements(): Promise<T.PlatformAgreementSummary[]> { return this.query("platform.agreements.list", {}); }
  getPlatformAgreement(agreementId: T.UUID): Promise<T.SubscriptionAgreement> { return this.query("platform.agreement.get", { agreementId }); }
  revealPlatformAgreementId(input: T.RevealAgreementIdInput): Promise<T.RevealAgreementIdResult> { return this.mutate("platform.agreement.reveal_id", input); }
  listPlatformEmailDeliveries(): Promise<T.PlatformEmailDelivery[]> { return this.query("platform.email.deliveries", {}); }
  resendPlatformEmail(deliveryId: T.UUID): Promise<{ id: T.UUID; status: T.PlatformEmailDelivery["status"] }> { return this.mutate("platform.email.resend", { deliveryId }); }
  resendPlatformAgreementCopies(input: T.ResendAgreementCopiesInput): Promise<T.ResendAgreementCopiesResult> { return this.mutate("platform.agreement.resend_copies", input); }
  countersignPlatformAgreement(input: T.CountersignAgreementInput): Promise<T.SubscriptionAgreement> { return this.mutate("platform.agreement.countersign", input); }
  voidPlatformAgreement(input: T.VoidAgreementInput): Promise<T.SubscriptionAgreement> { return this.mutate("platform.agreement.void", input); }
  attachAgreementPrintSignature(input: T.AttachPrintSignatureInput): Promise<T.SubscriptionAgreement> { return this.mutate("legal.agreement.attach_print_signature", input); }
  listPlatformProspects(): Promise<PlatformProspectsView> { return this.query("platform.prospects.list", {}); }
  listPlatformProspectHistory(prospectId: T.UUID): Promise<PlatformProspectHistoryEntry[]> { return this.query("platform.prospect.history", { prospectId }); }
  createPlatformProspect(input: CreatePlatformProspectInput): Promise<PlatformProspect> { return this.mutatePlatform("platform.prospect.create", input); }
  updatePlatformProspect(input: UpdatePlatformProspectInput): Promise<PlatformProspect> { return this.mutatePlatform("platform.prospect.update", input); }
  importAmmanPilotProspects(): Promise<ImportPilotProspectsResult> { return this.mutatePlatform("platform.prospects.import_amman", {}); }
  listPayables(query: T.PayablesQuery = {}): Promise<T.PayablesPage> { return this.query("operations.payables.list", query); }
  exportPayables(query: T.PayablesQuery = {}): Promise<T.PayablesExport> { return this.query("operations.payables.export", query); }
  listPayablesReconciliation(query: { branchId?: T.UUID } = {}): Promise<T.PayablesReconciliation> { return this.query("operations.payables.reconciliation", query); }
  listSupplierPayments(query: T.SupplierPaymentsQuery = {}): Promise<T.Page<T.SupplierPayment>> { return this.query("operations.supplier_payments.list", query); }
  getSupplierPayment(paymentId: T.UUID): Promise<T.SupplierPaymentDetail> { return this.query("operations.supplier_payment.get", { paymentId }); }
  recordSupplierPayment(input: T.RecordSupplierPaymentInput): Promise<T.SupplierPaymentDetail> { return this.mutate("operations.supplier_payment.record", input); }
  reverseSupplierPayment(input: T.ReverseSupplierPaymentInput): Promise<T.SupplierPaymentDetail> { return this.mutate("operations.supplier_payment.reverse", input); }
  listFacilityTasks(query: { branchId?: T.UUID; zoneId?: T.UUID; status?: T.FacilityTaskStatus; kind?: T.FacilityTaskKind } = {}): Promise<T.FacilityTask[]> { return this.query("operations.facility_tasks.list", query); }
  upsertFacilityTask(input: T.UpsertFacilityTaskInput): Promise<T.FacilityTask> { return this.mutate("operations.facility_task.upsert", input); }
  listClassSessions(query: T.ClassSessionQuery): Promise<T.ClassSession[]> { return this.query("classes.sessions.list", query); }
  upsertClassSession(input: T.UpsertClassSessionInput): Promise<T.ClassSession> { return this.mutate("classes.session.upsert", input); }
  deleteClassSession(input: { sessionId: T.UUID; reason: string }): Promise<{ id: T.UUID }> { return this.mutate("classes.session.delete", input); }
  listClassOccurrences(query: T.ClassOccurrenceQuery): Promise<T.ClassOccurrence[]> { return this.query("classes.occurrences.list", query); }
  getClassCalendarBounds(): Promise<{ startHour?: number; endHour?: number }> { return this.query("classes.calendar", {}); }
  getCustomerClassExperience(membershipId: T.UUID): Promise<T.CustomerClassExperience> { return this.query("customer.classes", { membershipId }); }
  bookCustomerClass(input: { membershipId: T.UUID; occurrenceId: T.UUID }): Promise<T.ClassBookingResult> { return this.mutate("customer.classes.book", input); }
  cancelCustomerClass(input: { membershipId: T.UUID; occurrenceId: T.UUID }): Promise<T.ClassBookingResult> { return this.mutate("customer.classes.cancel", input); }
  addClassOccurrenceAttendee(input: T.ClassOccurrenceRosterInput): Promise<T.ClassOccurrence> { return this.mutate("classes.occurrence.roster.add", input); }
  removeClassOccurrenceAttendee(input: { occurrenceId: T.UUID; bookingId: T.UUID; reason?: string }): Promise<T.ClassOccurrence> { return this.mutate("classes.occurrence.roster.remove", input); }
  setClassOccurrenceAttendance(input: T.ClassOccurrenceAttendanceInput): Promise<T.ClassOccurrence> { return this.mutate("classes.occurrence.attendance.set", input); }
  cancelClassOccurrence(input: { occurrenceId: T.UUID; reason: string }): Promise<T.ClassOccurrence> { return this.mutate("classes.occurrence.cancel", input); }
  finalizeClassOccurrenceAttendance(input: { occurrenceId: T.UUID }): Promise<T.ClassOccurrence> { return this.mutate("classes.occurrence.attendance.finalize", input); }
  substituteClassOccurrenceCoach(input: T.SubstituteClassCoachInput): Promise<T.ClassOccurrence> { return this.mutate("classes.occurrence.coach.substitute", input); }
  listClassCoaches(): Promise<T.ClassCoach[]> { return this.query("classes.coaches.list", {}); }
  upsertClassCoach(input: T.UpsertClassCoachInput): Promise<T.ClassCoach> { return this.mutate("classes.coach.upsert", input); }
  removeClassCoach(coachId: T.UUID): Promise<{ id: T.UUID }> { return this.mutate("classes.coach.remove", { coachId }); }
  listEquipmentAssets(query: { branchId?: T.UUID; status?: T.EquipmentAssetStatus } = {}): Promise<T.EquipmentAsset[]> { return this.query("operations.equipment_assets.list", query); }
  upsertEquipmentAsset(input: T.UpsertEquipmentAssetInput): Promise<T.EquipmentAsset> { return this.mutate("operations.equipment_asset.upsert", input); }
  reportEquipmentIssue(input: Parameters<GymOSApi["reportEquipmentIssue"]>[0]): Promise<T.EquipmentIssue> { return this.mutate("operations.equipment_issue.report", input); }
  updateEquipmentIssue(issueId: T.UUID, input: T.UpdateEquipmentIssueInput): Promise<T.EquipmentIssue> { return this.mutate("operations.equipment_issue.update", { id: issueId, ...input }); }
  listEquipmentIssues(query: { branchId?: T.UUID; assetId?: T.UUID; status?: T.EquipmentIssueStatus } = {}): Promise<T.EquipmentIssue[]> { return this.query("operations.equipment_issues.list", query); }
  upsertEquipmentWorkOrder(input: T.UpsertEquipmentWorkOrderInput): Promise<T.EquipmentWorkOrder> { return this.mutate("operations.equipment_work_order.upsert", input); }
  listEquipmentWorkOrders(query: { branchId?: T.UUID; assetId?: T.UUID; status?: T.EquipmentWorkOrder["status"] } = {}): Promise<T.EquipmentWorkOrder[]> { return this.query("operations.equipment_work_orders.list", query); }
  getEquipmentRecommendation(assetId: T.UUID): Promise<T.EquipmentRecommendation> { return this.query("operations.equipment.recommendation", { id: assetId }); }
  getMyProfile(): Promise<T.UserProfile> { return this.query("users.profile.get"); }
  updateMyProfile(input: T.UpdateUserProfileInput): Promise<T.UserProfile> { return this.mutate("users.profile.update", input); }
  listUsers(query: UserListQuery): Promise<T.Page<T.StaffUser>> { return this.query("users.list", query); }
  previewMemberImport(input: MemberImportPreviewInput): Promise<MemberImportPreview> { return this.mutate("members.import.preview", input); }
  getMemberFollowUpContext(memberId: T.UUID): Promise<T.MemberFollowUpContext> { return this.query("members.followup_context", { memberId }); }
  commitMemberImport(input: MemberImportCommitInput): Promise<MemberImportCommitResult> { return this.mutate("members.import.commit", input); }
  listMemberImports(): Promise<MemberImportSummary[]> { return this.query("members.import.list"); }
  getMemberImport(importId: T.UUID): Promise<MemberImportPreview> { return this.query("members.import.get", { importId }); }
  undoMemberImport(input: MemberImportUndoInput): Promise<MemberImportUndoResult> { return this.mutate("members.import.undo", input); }
  inviteUser(input: T.InviteUserInput): Promise<T.StaffUser> { return this.action(api.invitations.send, input); }
  updateUserAccess(userId: T.UUID, input: T.UpdateUserAccessInput): Promise<T.StaffUser> { return this.mutate("users.update", { userId, ...input }); }
  updateRolePermissions(role: T.RoleKey, input: T.UpdateRolePermissionsInput): Promise<T.RoleDefinition> { return this.mutate("roles.update", { role, ...input }); }
  listPendingApprovals(): Promise<T.AuditEvent[]> { return this.query("approvals.list"); }
  async reviewApproval(auditEventId: T.UUID, input: { decision: "approved" | "rejected"; note?: string }): Promise<void> { await this.mutate("approvals.review", { auditEventId, ...input }); }

  /** Demo data exists only in the mock API; the server has nothing to reset. */
  async resetDemo(): Promise<void> { throw ApiError.of(ERR.CONFIGURATION, "Demo reset is available only in explicit mock mode."); }
  setBehavior(_behavior: Partial<MockBehavior>): void {
    // Convex owns latency, failure injection and persistence. Demo controls are
    // intentionally unavailable outside MockGymOSApi.
  }
}

export function dataMode(): "mock" | "convex" {
  const configured = process.env.NEXT_PUBLIC_DATA_MODE;
  const isTestRuntime = process.env.NODE_ENV === "test" || process.env.VITEST === "true" || Boolean(process.env.VITEST_WORKER_ID);
  const deploymentClass = process.env.NEXT_PUBLIC_RIVET_DEPLOYMENT_CLASS;
  const approvedPreview = deploymentClass === "preview" && process.env.VERCEL_ENV !== "production";
  const isProductionDeployment = process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production" || deploymentClass === "production";
  // A mock adapter is useful for local visual review and unit tests, but it is
  // not a safe production fallback. Fail closed even when a deployment has a
  // stale NEXT_PUBLIC_DATA_MODE=mock value; otherwise a production bundle can
  // silently expose seeded tenant data.
  if (configured === "mock") {
    if (isProductionDeployment && !isTestRuntime && !approvedPreview) {
      throw new Error("RIVET production runtime cannot use mock data mode.");
    }
    return "mock";
  }
  if (configured === "convex") return "convex";
  if (process.env.NODE_ENV === "production") return "convex";
  // The preview auth bypass and mock adapter are one explicit test contract.
  // Treat the bypass as the stronger selector so the first dev-bundle request
  // cannot transiently construct a fail-closed Convex client before the public
  // data-mode variable is available to Next's client compilation.
  if (process.env.NEXT_PUBLIC_RIVET_DEMO_AUTH === "1") return "mock";
  return "mock";
}

export function isConvexMode(): boolean {
  return dataMode() === "convex";
}
