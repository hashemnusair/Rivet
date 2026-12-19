import { BetaBadge } from "@/components/shared/beta-badge";
import { useRef, useState, type FormEvent } from "react";
import { getApi } from "@/lib/api/client";
import { isApiError } from "@/lib/api/errors";
import type { DemoRequest } from "@/lib/api/GymOSApi";
import { useLocale } from "@/lib/i18n/provider";
import { RIVET_CONTACT } from "@/lib/rivet-contact";
import { Icon, useCopy } from "./story";
import dynamic from "next/dynamic";
import { turnstileSiteKey } from "@/components/public/turnstile-site-key";

// The widget is fetched only when a site key is set and the visitor has first
// touched the form. The home's first load never includes it.
const TurnstileChallenge = dynamic(() => import("@/components/public/turnstile-challenge").then((module) => module.TurnstileChallenge), { ssr: false });

const fields = ["name", "gym", "email"] as const;
type Field = (typeof fields)[number];
type Errors = Partial<Record<Field, string>>;

export function Enquiry() {
  const { t, locale } = useLocale();
  const c = useCopy(),
    f = c.form;
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState<"idle" | "sending" | "error" | "received" | "preview">("idle");
  const panel = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const [armed, setArmed] = useState(false);
  const [challengeReset, setChallengeReset] = useState(0);
  const [note, setNote] = useState<string>();
  const token = useRef<string | undefined>(undefined);
  const busy = status === "sending";
  const done = status === "received";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    const invalid: Errors = {};
    for (const key of fields) if (!read(key)) invalid[key] = f.required;
    if (
      read("email") &&
      (!/^\S+@[^\s.]+(?:\.[^\s.]+)+$/.test(read("email")) ||
        !form.querySelector<HTMLInputElement>("#field-email")?.validity.valid)
    )
      invalid.email = f.emailError;
    setErrors(invalid);
    const first = fields.find((key) => invalid[key]);
    if (first) {
      form.querySelector<HTMLInputElement>("#field-" + first)?.focus();
      return;
    }
    // Only when the site key is set; the widget loads when the form is first used.
    if (turnstileSiteKey() && !token.current) {
      setNote(t("publicCompletion.signup.challengeMissing"));
      return;
    }
    setNote(undefined);
    const challengeToken = token.current;
    lock.current = true;
    setStatus("sending");
    try {
      const result = await getApi().requestDemo({
        name: read("name"),
        gym: read("gym"),
        email: read("email"),
        interest: read("interest") as DemoRequest["interest"],
        website: read("website"),
        language: locale,
        ...(challengeToken ? { challengeToken } : {}),
      });
      setStatus(result);
      if (result === "received") {
        form.reset();
        requestAnimationFrame(() => {
          if (panel.current) {
            panel.current.scrollTop = 0;
            panel.current.querySelector<HTMLElement>("#demo-title")?.focus({ preventScroll: true });
          }
        });
      }
    } catch (error) {
      const reason = isApiError(error) ? error.details?.reason : undefined;
      if (reason === "challenge_failed") setNote(t("publicCompletion.signup.challengeFailed"));
      if (reason === "challenge_unavailable") setNote(t("publicCompletion.signup.challengeUnavailable"));
      setStatus("error");
    } finally {
      setChallengeReset((n) => n + 1);
      lock.current = false;
    }
  }
  return (
    <dialog
      id="enquiry"
      className="overlay"
      aria-labelledby="demo-title"
      aria-describedby="demo-notice"
      onClose={() => {
        if (done) setStatus("idle");
      }}
    >
      <div className="enquiry-panel" ref={panel}>
        <div className="panel-top">
          <span className="brand-pair">
            {/* eslint-disable-next-line @next/next/no-img-element -- Same local brand file as the masthead. */}
            <img src="/marketing/images/rivet-lockup.png" alt="RIVET" width="684" height="174" />
            <BetaBadge />
          </span>
          <button className="dismiss" data-close>
            {c.close}
            <Icon name="close" />
          </button>
        </div>
        <div className="request">
          <h2 id="demo-title" tabIndex={-1}>
            {done ? c.received : c.demo}
          </h2>
          <p id="demo-notice">{done ? c.outcome : c.demoIntro}</p>
          <form hidden={done} noValidate onSubmit={submit} aria-busy={busy} onFocusCapture={() => setArmed(true)} onPointerDownCapture={() => setArmed(true)}>
            <input hidden name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
            {fields.map((key) => (
              <div className="field" key={key}>
                <label htmlFor={"field-" + key}>{f[key]}</label>
                <input
                  id={"field-" + key}
                  name={key}
                  type={key === "email" ? "email" : "text"}
                  autoComplete={key === "gym" ? "organization" : key}
                  dir={key === "email" ? "ltr" : "auto"}
                  required
                  maxLength={key === "email" ? 254 : 100}
                  disabled={busy}
                  aria-invalid={!!errors[key]}
                  aria-describedby={errors[key] ? "error-" + key : undefined}
                  onChange={() => {
                    if (errors[key]) setErrors({ ...errors, [key]: undefined });
                  }}
                />
                {errors[key] && (
                  <span role="alert" className="error" id={"error-" + key}>
                    {errors[key]}
                  </span>
                )}
              </div>
            ))}
            <div className="field">
              <label htmlFor="interest">{f.interest}</label>
              <div className="select-box">
                <select id="interest" name="interest" disabled={busy}>
                  {Object.entries(f.options).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <svg
                  viewBox="0 0 20 20"
                  aria-hidden="true"
                  width="20"
                  height="20"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  fill="none"
                >
                  <path d="m5 8 5 5 5-5" />
                </svg>
              </div>
            </div>
            {turnstileSiteKey() && armed && !done && <TurnstileChallenge active locale={locale} resetKey={challengeReset} onToken={(value) => { token.current = value; }} />}
            {note && <p role="alert" className="error">{note}</p>}
            <a className="text-link" href="/privacy" target="_blank" rel="noreferrer">
              {t("auth.chrome.privacy")}
            </a>
            <button type="submit" className="action primary" disabled={busy}>
              {busy ? c.sending : c.send}
              <Icon name="right" className="forward" />
            </button>
            {(status === "error" || status === "preview") && (
              <p
                role="alert"
                className="error"
                ref={(node) => {
                  node?.scrollIntoView?.({ block: "nearest" });
                }}
              >
                {status === "preview" ? c.preview : c.error}{" "}
                {status === "error" && (
                  <a className="text-link" href={RIVET_CONTACT.whatsappHref}>
                    {t("publicCompletion.footer.whatsappLink")}
                  </a>
                )}
              </p>
            )}
          </form>
          <button hidden={!done} className="action primary" data-finish>
            {f.done}
            <Icon name="check" />
          </button>
        </div>
      </div>
    </dialog>
  );
}
