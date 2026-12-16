import { BetaBadge } from "@/components/shared/beta-badge";
import { useRef, useState, type FormEvent } from "react";
import { getApi } from "@/lib/api/client";
import type { DemoRequest } from "@/lib/api/GymOSApi";
import { useLocale } from "@/lib/i18n/provider";
import { RIVET_CONTACT } from "@/lib/rivet-contact";
import { Icon, useCopy } from "./story";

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
    } catch {
      setStatus("error");
    } finally {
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
          <form hidden={done} noValidate onSubmit={submit} aria-busy={busy}>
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
