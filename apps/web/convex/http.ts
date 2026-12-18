import { httpRouter } from "convex/server";
import { Webhook } from "svix";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { parsePolarEvent, POLAR_ENV } from "./polarModel";
import { polarSigningKeys, verifyStandardWebhook } from "./webhookSignature";

type ResendEvent = {
  type?: string;
  created_at?: string;
  data?: { email_id?: string; created_at?: string; to?: string[]; bounce?: { type?: string } };
};

const http = httpRouter();

http.route({
  path: "/webhooks/resend",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    if (!secret) return new Response("Webhook is not configured", { status: 503 });
    const webhookId = request.headers.get("svix-id");
    const timestamp = request.headers.get("svix-timestamp");
    const signature = request.headers.get("svix-signature");
    if (!webhookId || !timestamp || !signature) return new Response("Missing signature", { status: 400 });
    const payload = await request.text();
    let event: ResendEvent;
    try {
      event = new Webhook(secret).verify(payload, {
        "svix-id": webhookId,
        "svix-timestamp": timestamp,
        "svix-signature": signature,
      }) as ResendEvent;
    } catch {
      return new Response("Invalid signature", { status: 400 });
    }
    const eventType = event.type?.trim();
    if (!eventType) return new Response("Invalid event", { status: 400 });
    const occurredAt = Date.parse(event.created_at ?? event.data?.created_at ?? "");
    await ctx.runMutation(internal.operationalEmail.recordWebhook, {
      webhookId,
      providerId: event.data?.email_id,
      eventType,
      occurredAt: Number.isFinite(occurredAt) ? occurredAt : Date.now(),
      recipientEmails: Array.isArray(event.data?.to) ? event.data.to.filter((value): value is string => typeof value === "string") : [],
      bounceType: event.data?.bounce?.type,
    });
    return new Response("ok", { status: 200 });
  }),
});

/**
 * Polar (card auto-pay). Standard Webhooks signature over the raw body with
 * a five-minute timestamp tolerance; only then are the few fields RIVET
 * needs handed to one idempotent mutation (`polar.applyWebhookEvent`).
 * Answers 503 until `POLAR_WEBHOOK_SECRET` is set, like the Resend route.
 * A thrown mutation answers 500 so Polar delivers the event again.
 */
http.route({
  path: "/webhooks/polar",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env[POLAR_ENV.webhookSecret]?.trim();
    if (!secret) return new Response("Webhook is not configured", { status: 503 });
    const headers = {
      id: request.headers.get("webhook-id") ?? "",
      timestamp: request.headers.get("webhook-timestamp") ?? "",
      signature: request.headers.get("webhook-signature") ?? "",
    };
    if (!headers.id || !headers.timestamp || !headers.signature) return new Response("Missing signature", { status: 400 });
    const payload = await request.text();
    const body = verifyStandardWebhook(payload, headers, polarSigningKeys(secret));
    if (body === undefined) return new Response("Invalid signature", { status: 403 });
    const event = parsePolarEvent(body);
    if (!event) return new Response("Invalid event", { status: 400 });
    const result = await ctx.runMutation(internal.polar.applyWebhookEvent, {
      webhookId: headers.id.slice(0, 200),
      eventType: event.type,
      receivedAt: Date.now(),
      ...(event.kind === "order" ? { order: event.order } : {}),
      ...(event.kind === "subscription" ? { subscription: event.subscription } : {}),
    });
    return new Response(result.outcome, { status: 200 });
  }),
});

export default http;
