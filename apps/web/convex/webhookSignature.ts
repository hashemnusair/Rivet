/**
 * Standard Webhooks signature checks (`webhook-id`, `webhook-timestamp`,
 * `webhook-signature`), the scheme both Resend (through Svix) and Polar use.
 * Reuses the `svix` dependency the Resend route already relies on: it
 * verifies the HMAC-SHA256 in constant time and enforces a five-minute
 * timestamp tolerance.
 *
 * The signing key is where the two providers differ. Svix secrets are
 * `whsec_` followed by base64 of the key bytes. Polar's SDK
 * (`@polar-sh/sdk` 1.9.0, `webhooks.validateEvent`) accepts two keys: the
 * UTF-8 bytes of the whole secret string as Polar shows it (its original
 * scheme, `whsec_` prefix included) and the Standard Webhooks key (base64
 * decode of what follows `whsec_`). `polarSigningKeys` returns the same two.
 */
import { Webhook } from "svix";

export interface WebhookHeaders {
  id: string;
  timestamp: string;
  signature: string;
}

/** A signing key's raw bytes as a binary string (one character per byte), the form `svix` takes with `format: "raw"`. */
export type SigningKey = { raw: string };

function binaryString(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

/** The keys Polar's own SDK accepts for this secret, in the order it tries them. */
export function polarSigningKeys(secret: string): SigningKey[] {
  const utf8 = binaryString(new TextEncoder().encode(secret));
  const keys: SigningKey[] = [{ raw: utf8 }];
  const remainder = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(remainder) && remainder.length % 4 === 0) {
    const decoded = atob(remainder);
    if (decoded.length > 0 && decoded !== utf8) keys.push({ raw: decoded });
  }
  return keys;
}

/**
 * Verifies a raw body against the headers with any of the keys. Returns the
 * parsed JSON body, or undefined when no key matches, the headers are
 * missing, or the timestamp is outside the tolerance.
 */
export function verifyStandardWebhook(payload: string, headers: WebhookHeaders, keys: SigningKey[]): unknown {
  if (!headers.id || !headers.timestamp || !headers.signature) return undefined;
  for (const key of keys) {
    try {
      const webhook = new Webhook(key.raw, { format: "raw" });
      return webhook.verify(payload, { "webhook-id": headers.id, "webhook-timestamp": headers.timestamp, "webhook-signature": headers.signature });
    } catch {
      // Try the next key; a wrong key, a bad signature and a stale timestamp all land here.
    }
  }
  return undefined;
}
