/**
 * The public Turnstile site key, kept apart from the widget so a page that
 * only needs to know whether the check is on (the public home) does not pull
 * the widget into its first load.
 */

/** The site key is public by design. Empty means the check is off. */
export function turnstileSiteKey(): string {
  if (process.env.NEXT_PUBLIC_DATA_MODE === "mock") return "";
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
}
