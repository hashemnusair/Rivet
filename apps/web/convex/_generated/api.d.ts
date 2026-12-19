/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accessMaintenance from "../accessMaintenance.js";
import type * as accounting from "../accounting.js";
import type * as accountingLedger from "../accountingLedger.js";
import type * as ai from "../ai.js";
import type * as aiActions from "../aiActions.js";
import type * as aiChat from "../aiChat.js";
import type * as aiChatModel from "../aiChatModel.js";
import type * as aiChatOps from "../aiChatOps.js";
import type * as aiEvaluation from "../aiEvaluation.js";
import type * as aiModelCall from "../aiModelCall.js";
import type * as aiPlaybooks from "../aiPlaybooks.js";
import type * as aiPolicy from "../aiPolicy.js";
import type * as aiRuns from "../aiRuns.js";
import type * as analyticsReports from "../analyticsReports.js";
import type * as arabicReview from "../arabicReview.js";
import type * as arabicReviewModel from "../arabicReviewModel.js";
import type * as automations from "../automations.js";
import type * as branchChecklists from "../branchChecklists.js";
import type * as branchOpsAssist from "../branchOpsAssist.js";
import type * as brand from "../brand.js";
import type * as brandAssets from "../brandAssets.js";
import type * as brandTokens from "../brandTokens.js";
import type * as classes from "../classes.js";
import type * as crons from "../crons.js";
import type * as customer from "../customer.js";
import type * as demoSeedGuard from "../demoSeedGuard.js";
import type * as documentPdf from "../documentPdf.js";
import type * as domain from "../domain.js";
import type * as emailMode from "../emailMode.js";
import type * as emailTemplate from "../emailTemplate.js";
import type * as firstPayment from "../firstPayment.js";
import type * as followupAssist from "../followupAssist.js";
import type * as gymApplicationEmail from "../gymApplicationEmail.js";
import type * as gymApplications from "../gymApplications.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as identity from "../identity.js";
import type * as invariants from "../invariants.js";
import type * as invitations from "../invitations.js";
import type * as jobHeartbeat from "../jobHeartbeat.js";
import type * as launchCatalogue from "../launchCatalogue.js";
import type * as legalAgreement from "../legalAgreement.js";
import type * as legalAgreementArabic from "../legalAgreementArabic.js";
import type * as legalAgreementEmail from "../legalAgreementEmail.js";
import type * as legalAgreementPdf from "../legalAgreementPdf.js";
import type * as legalAgreementText from "../legalAgreementText.js";
import type * as managementReports from "../managementReports.js";
import type * as marketing from "../marketing.js";
import type * as media from "../media.js";
import type * as mediaSanitizer from "../mediaSanitizer.js";
import type * as membershipJobs from "../membershipJobs.js";
import type * as messagingMode from "../messagingMode.js";
import type * as messagingQueue from "../messagingQueue.js";
import type * as messagingTemplates from "../messagingTemplates.js";
import type * as messagingWorker from "../messagingWorker.js";
import type * as navigationCatalogue from "../navigationCatalogue.js";
import type * as notificationDelivery from "../notificationDelivery.js";
import type * as onboardingBilling from "../onboardingBilling.js";
import type * as operatingBrief from "../operatingBrief.js";
import type * as operationalEmail from "../operationalEmail.js";
import type * as operations from "../operations.js";
import type * as payables from "../payables.js";
import type * as pdfArabicFonts from "../pdfArabicFonts.js";
import type * as pdfDocument from "../pdfDocument.js";
import type * as pdfFonts from "../pdfFonts.js";
import type * as pdfUnicode from "../pdfUnicode.js";
import type * as permissions from "../permissions.js";
import type * as planCapacity from "../planCapacity.js";
import type * as planCatalogue from "../planCatalogue.js";
import type * as platformCommerce from "../platformCommerce.js";
import type * as platformGymDetail from "../platformGymDetail.js";
import type * as platformInvoiceDocument from "../platformInvoiceDocument.js";
import type * as platformInvoicePdf from "../platformInvoicePdf.js";
import type * as platformOverview from "../platformOverview.js";
import type * as platformPlanCatalog from "../platformPlanCatalog.js";
import type * as platformProspects from "../platformProspects.js";
import type * as platformProvisioning from "../platformProvisioning.js";
import type * as platformProvisioningAction from "../platformProvisioningAction.js";
import type * as polar from "../polar.js";
import type * as polarModel from "../polarModel.js";
import type * as ptJobs from "../ptJobs.js";
import type * as publicAbuse from "../publicAbuse.js";
import type * as publicChallenge from "../publicChallenge.js";
import type * as qolMaintenance from "../qolMaintenance.js";
import type * as reconciliation from "../reconciliation.js";
import type * as renewalInvoice from "../renewalInvoice.js";
import type * as renewalJobs from "../renewalJobs.js";
import type * as renewalPolicy from "../renewalPolicy.js";
import type * as security from "../security.js";
import type * as seed from "../seed.js";
import type * as subscriptionAddOns from "../subscriptionAddOns.js";
import type * as subscriptionInvoiceProtection from "../subscriptionInvoiceProtection.js";
import type * as subscriptionReconciliation from "../subscriptionReconciliation.js";
import type * as subscriptionTerm from "../subscriptionTerm.js";
import type * as systemMessages from "../systemMessages.js";
import type * as telemetry from "../telemetry.js";
import type * as tenantPurge from "../tenantPurge.js";
import type * as users from "../users.js";
import type * as webhookSignature from "../webhookSignature.js";
import type * as workspaceModules from "../workspaceModules.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accessMaintenance: typeof accessMaintenance;
  accounting: typeof accounting;
  accountingLedger: typeof accountingLedger;
  ai: typeof ai;
  aiActions: typeof aiActions;
  aiChat: typeof aiChat;
  aiChatModel: typeof aiChatModel;
  aiChatOps: typeof aiChatOps;
  aiEvaluation: typeof aiEvaluation;
  aiModelCall: typeof aiModelCall;
  aiPlaybooks: typeof aiPlaybooks;
  aiPolicy: typeof aiPolicy;
  aiRuns: typeof aiRuns;
  analyticsReports: typeof analyticsReports;
  arabicReview: typeof arabicReview;
  arabicReviewModel: typeof arabicReviewModel;
  automations: typeof automations;
  branchChecklists: typeof branchChecklists;
  branchOpsAssist: typeof branchOpsAssist;
  brand: typeof brand;
  brandAssets: typeof brandAssets;
  brandTokens: typeof brandTokens;
  classes: typeof classes;
  crons: typeof crons;
  customer: typeof customer;
  demoSeedGuard: typeof demoSeedGuard;
  documentPdf: typeof documentPdf;
  domain: typeof domain;
  emailMode: typeof emailMode;
  emailTemplate: typeof emailTemplate;
  firstPayment: typeof firstPayment;
  followupAssist: typeof followupAssist;
  gymApplicationEmail: typeof gymApplicationEmail;
  gymApplications: typeof gymApplications;
  health: typeof health;
  http: typeof http;
  identity: typeof identity;
  invariants: typeof invariants;
  invitations: typeof invitations;
  jobHeartbeat: typeof jobHeartbeat;
  launchCatalogue: typeof launchCatalogue;
  legalAgreement: typeof legalAgreement;
  legalAgreementArabic: typeof legalAgreementArabic;
  legalAgreementEmail: typeof legalAgreementEmail;
  legalAgreementPdf: typeof legalAgreementPdf;
  legalAgreementText: typeof legalAgreementText;
  managementReports: typeof managementReports;
  marketing: typeof marketing;
  media: typeof media;
  mediaSanitizer: typeof mediaSanitizer;
  membershipJobs: typeof membershipJobs;
  messagingMode: typeof messagingMode;
  messagingQueue: typeof messagingQueue;
  messagingTemplates: typeof messagingTemplates;
  messagingWorker: typeof messagingWorker;
  navigationCatalogue: typeof navigationCatalogue;
  notificationDelivery: typeof notificationDelivery;
  onboardingBilling: typeof onboardingBilling;
  operatingBrief: typeof operatingBrief;
  operationalEmail: typeof operationalEmail;
  operations: typeof operations;
  payables: typeof payables;
  pdfArabicFonts: typeof pdfArabicFonts;
  pdfDocument: typeof pdfDocument;
  pdfFonts: typeof pdfFonts;
  pdfUnicode: typeof pdfUnicode;
  permissions: typeof permissions;
  planCapacity: typeof planCapacity;
  planCatalogue: typeof planCatalogue;
  platformCommerce: typeof platformCommerce;
  platformGymDetail: typeof platformGymDetail;
  platformInvoiceDocument: typeof platformInvoiceDocument;
  platformInvoicePdf: typeof platformInvoicePdf;
  platformOverview: typeof platformOverview;
  platformPlanCatalog: typeof platformPlanCatalog;
  platformProspects: typeof platformProspects;
  platformProvisioning: typeof platformProvisioning;
  platformProvisioningAction: typeof platformProvisioningAction;
  polar: typeof polar;
  polarModel: typeof polarModel;
  ptJobs: typeof ptJobs;
  publicAbuse: typeof publicAbuse;
  publicChallenge: typeof publicChallenge;
  qolMaintenance: typeof qolMaintenance;
  reconciliation: typeof reconciliation;
  renewalInvoice: typeof renewalInvoice;
  renewalJobs: typeof renewalJobs;
  renewalPolicy: typeof renewalPolicy;
  security: typeof security;
  seed: typeof seed;
  subscriptionAddOns: typeof subscriptionAddOns;
  subscriptionInvoiceProtection: typeof subscriptionInvoiceProtection;
  subscriptionReconciliation: typeof subscriptionReconciliation;
  subscriptionTerm: typeof subscriptionTerm;
  systemMessages: typeof systemMessages;
  telemetry: typeof telemetry;
  tenantPurge: typeof tenantPurge;
  users: typeof users;
  webhookSignature: typeof webhookSignature;
  workspaceModules: typeof workspaceModules;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
