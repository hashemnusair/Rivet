import Link from "next/link";
import Image from "next/image";
import { ArrowRightLeft, Banknote, CreditCard } from "lucide-react";
import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { SheetLink } from "@/components/motion/page-sheet";
import { formatPublicJod, publicPlanDetails, publicDestinationCopy } from "@/components/public/public-plan-copy";
import { useOfferCopy } from "@/components/public/website-offer";
import { usePublicViewer } from "@/lib/auth/public-viewer";
import { useExperience, useMarketplaceGyms } from "@/lib/providers/experience-provider";
import { useFormat } from "@/lib/i18n/format";
import { useLocale } from "@/lib/i18n/provider";
import {
  ANNUAL_DISCOUNT_PERCENT,
  calculatePlanPrice,
  pricingSignupHref,
  resolvePublicPricingPlans,
  type BillingInterval,
} from "@/lib/public/pricing";
import { RIVET_HOSTS } from "@/lib/routing/host-routing";
import { RIVET_CONTACT } from "@/lib/rivet-contact";
import { Icon, useCopy } from "./story";

function Kicker({ children }: { children: string }) {
  return (
    <p className="kicker">
      <span className="selector" aria-hidden="true" />
      {children}
    </p>
  );
}
const tenders = [
  ["cash", Banknote],
  ["card", CreditCard],
  ["cliq", ArrowRightLeft],
] as const;

function OwnerDiagram({ kind }: { kind: "audit" | "branches" | "region" }) {
  return (
    <svg
      className="owner-diagram"
      viewBox="0 0 80 60"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {kind === "audit" && (
        <g transform="rotate(-35 40 30)">
          <path d="M10 13h38L67 30 48 47H10z M16 20v20 M21 20v20 M26 20v20 M38 13v34" />
          <circle cx="52" cy="30" r="4" stroke="var(--signal)" strokeWidth="2.5" />
        </g>
      )}
      {kind === "branches" && (
        <>
          <path d="M39 17v12M12 42V29h54v13 M39 29v13" />
          <circle cx="39" cy="11" r="6" stroke="var(--signal)" strokeWidth="2.5" />
          {[12, 39, 66].map((x) => (
            <circle cx={x} cy="48" r="6" key={x} />
          ))}
        </>
      )}
      {kind === "region" && (
        <g transform="rotate(-23 39 30)">
          <circle cx="39" cy="30" r="25" />
          <ellipse cx="39" cy="30" rx="11" ry="25" />
          <path d="M14 30h50 M18 17h42 M18 43h42" />
          <circle cx="48.5" cy="17" r="4" fill="var(--signal)" stroke="var(--signal)" />
        </g>
      )}
    </svg>
  );
}

export function DailyClose() {
  const c = useCopy();
  const { locale } = useLocale();
  const fmt = useFormat();
  const [method, setMethod] = useState<"cash" | "card" | "cliq">("cash");
  const cash = method === "cash";
  const rows = [
    [c.charged, 90000],
    [c.paid, 60000],
    [c.owed, 30000],
    [c.drawer, cash ? 60000 : 0],
  ] as const;
  return (
    <section id="accountability" tabIndex={-1} className="closeout" aria-labelledby="close-title">
      <div className="wrap">
        <div className="reconcile">
          <div className="close-copy">
            <Kicker>{c.owner}</Kicker>
            <h2 id="close-title" className="display">
              {c.ownerTitle}
            </h2>
            <p className="lead">{c.ownerIntro}</p>
            <div role="group" aria-label={c.method} className="tenders">
              {tenders.map(([key, TenderIcon]) => (
                <button key={key} type="button" aria-pressed={key === method} onClick={() => setMethod(key)}>
                  <TenderIcon aria-hidden="true" strokeWidth={1.65} size={22} />
                  <bdi>{c[key]}</bdi>
                </button>
              ))}
            </div>
            <p className="method-note" aria-live="polite">
              {tenders.map(([key]) => (
                <span key={key} aria-hidden={key !== method}>
                  {c[`${key}Note`]}
                </span>
              ))}
            </p>
          </div>
          <div className="printer">
            <div className="printer-mouth" aria-hidden="true" />
            <div className="tally" aria-live="polite" aria-atomic="true">
              <div className="slip" key={method}>
                <div className="tally-head">
                  <Image src="/marketing/images/rivet-lockup.png" width={684} height={174} unoptimized alt="RIVET" />
                  <span>{c.exampleLabel}</span>
                </div>
                <div className="payment-line">
                  <span>{c.method}</span>
                  <bdi>{c[method]}</bdi>
                </div>
                <dl>
                  {rows.map(([label, value], i) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>
                        <bdi dir="ltr">{formatPublicJod(value, fmt, locale)}</bdi>
                        {i === rows.length - 1 && (
                          <svg
                            viewBox="0 0 290 88"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                            fill="none"
                            stroke="var(--signal-text)"
                            strokeLinecap="round"
                            strokeWidth="3"
                          >
                            <path
                              pathLength="1"
                              d="M217 11C174 2 48 6 15 32C-17 58 47 85 150 80C225 77 291 66 283 38C274 7 172 4 106 13"
                            />
                          </svg>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </div>
        <div className="owner-notes">
          {(
            [
              ["audit", c.review, c.reviewText],
              ["branches", c.branches, c.branchesText],
              ["region", c.local, c.localText],
            ] as const
          ).map(([kind, heading, text]) => (
            <div id={kind === "region" ? "region" : undefined} key={kind}>
              <OwnerDiagram kind={kind} />
              <h3>{heading}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Members() {
  const c = useCopy();
  const { t, locale } = useLocale();
  const f = useFormat();
  const viewer = usePublicViewer();
  const { experienceStatus } = useExperience();
  const gyms = useMarketplaceGyms();
  const member = viewer.status !== "signed-in" || viewer.destination.area === "member";
  return (
    <section id="member" className="wrap directory" tabIndex={-1} aria-labelledby="member-title">
      <div className="member-intro">
        <div>
          <Kicker>{c.navigation.member}</Kicker>
          <h2 className="display" id="member-title">
            {c.memberTitle}
          </h2>
          <p className="lead">{c.memberBody}</p>
          <p className="lead">{c.memberMore}</p>
          <div className="member-actions">
            {viewer.status === "signed-in" ? (
              <Link className="action ink-action" href={viewer.destination.href}>
                {publicDestinationCopy(viewer.destination.area, t).action}
                <Icon name="upRight" className="diagonal" />
              </Link>
            ) : (
              <Link href="/login/member/create" className="action ink-action">
                {t("marketing.actions.createFreeAccount")}
                <Icon name="upRight" className="diagonal" />
              </Link>
            )}
            {member && (
              <Link className="text-link" href="/customer/discover">
                {t("marketing.actions.findGym")}
              </Link>
            )}
            {viewer.status === "signed-out" && (
              <Link href="/login/member" className="text-link">
                {c.memberLogin}
              </Link>
            )}
          </div>
        </div>
        <figure className="directory-code">
          <div className="viewfinder">
            <QRCodeSVG
              value={`https://${RIVET_HOSTS.member}/customer/discover`}
              size={216}
              level="M"
              bgColor="#f7f7f3"
              fgColor="#141513"
              aria-label={c.scanHelp}
              role="img"
            />
          </div>
          <figcaption>{c.scan}</figcaption>
        </figure>
      </div>
      {member && experienceStatus === "ready" && gyms.length > 0 && (
        <div className="listings">
          <div className="listing-title">
            <h3>{t("publicCompletion.landing.member.liveGyms")}</h3>
            <Link className="text-link" href="/customer/discover">
              {t("publicCompletion.landing.member.seeEveryGym")}
            </Link>
          </div>
          {gyms.slice(0, 4).map((gym) => (
            <Link key={gym.id} href={`/customer/gyms/${gym.id}`}>
              <span>
                <bdi>{gym.name}</bdi>
                <small dir="auto">{gym.tagline}</small>
              </span>
              <span>
                <bdi>{gym.areas.join(" · ")}</bdi>
                <small dir="auto">{gym.category}</small>
              </span>
              <span>
                {t("publicCompletion.landing.pricing.trainerCount", {
                  count: gym.trainers?.length ?? 0,
                  formatted: f.number(gym.trainers?.length ?? 0),
                })}
              </span>
              <span>
                {t("publicCompletion.landing.pricing.fromPrice", {
                  amount: formatPublicJod(gym.fromPriceMinor, f, locale),
                })}
              </span>
              <Icon name="upRight" className="diagonal" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

function WebsiteOffer() {
  const { offer, places, claimed, title, body, status } = useOfferCopy();
  if (!offer?.enabled) return null;
  return (
    <div className="site-offer" data-testid="website-offer">
      <div>
        <h3>{title}</h3>
        <p>{body}</p>
      </div>
      <div>
        <div className="places" aria-hidden="true">
          {Array.from({ length: places }, (_, i) => (
            <span key={i} data-taken={i < claimed ? "" : undefined} />
          ))}
        </div>
        <p aria-live="polite">{status}</p>
      </div>
    </div>
  );
}

export function Pricing() {
  const c = useCopy();
  const { t, locale, isolateLtr } = useLocale();
  const f = useFormat();
  const viewer = usePublicViewer();
  const { saasPlans, experienceStatus, retryExperience } = useExperience();
  const plans = resolvePublicPricingPlans(saasPlans);
  const [interval, setIntervalChoice] = useState<BillingInterval>("monthly");
  const percent = f.number(ANNUAL_DISCOUNT_PERCENT);
  const money = (n: number) => isolateLtr(formatPublicJod(n, f, locale));
  return (
    <section id="pricing" tabIndex={-1} className="pricing" aria-labelledby="pricing-title">
      <div className="wrap">
        <div className="terms-head">
          <div>
            <Kicker>{c.navigation.pricing}</Kicker>
            <h2 id="pricing-title" className="display">
              {c.pricingTitle}
            </h2>
            <p className="lead">{c.pricingLead}</p>
          </div>
          <div role="tablist" className="intervals" aria-label={t("publicCompletion.landing.pricing.billingInterval")}>
            {(["monthly", "annual"] as const).map((value) => (
              <button
                id={value}
                key={value}
                role="tab"
                aria-selected={interval === value}
                tabIndex={interval === value ? 0 : -1}
                aria-controls="pricing-plans"
                onClick={() => setIntervalChoice(value)}
                onKeyDown={(e) => {
                  if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
                    e.preventDefault();
                    const next =
                      e.key === "Home"
                        ? "monthly"
                        : e.key === "End"
                          ? "annual"
                          : value === "monthly"
                            ? "annual"
                            : "monthly";
                    setIntervalChoice(next);
                    document.getElementById(next)?.focus();
                  }
                }}
              >
                {value === "monthly"
                  ? t("publicCompletion.landing.pricing.monthly")
                  : t("publicCompletion.landing.pricing.annualSave", { percent })}
              </button>
            ))}
          </div>
        </div>
        {experienceStatus === "error" && (
          <p role="alert">
            {t("publicCompletion.landing.pricing.launchDescription")}{" "}
            <button type="button" className="text-link" onClick={retryExperience}>
              {t("publicCompletion.signup.retryPrices")}
            </button>
          </p>
        )}
        {experienceStatus === "loading" && <p role="status">{t("publicCompletion.signup.pricingLoadingFallback")}</p>}
        <div id="pricing-plans" role="tabpanel" aria-labelledby={interval}>
          {plans.map((plan) => {
            const price = calculatePlanPrice(plan, interval);
            const { limits, modules } = publicPlanDetails(plan, f, t);
            return (
              <article className="rate" key={plan.name} data-plan={plan.name}>
                <div className="rate-intro">
                  <div className="rate-art" aria-hidden="true">
                    <Image
                      unoptimized
                      width={920}
                      height={920}
                      src={plan.name === "Pro" ? "/marketing/images/pro.webp" : "/marketing/images/basic.webp"}
                      alt=""
                    />
                  </div>
                  <div className="rate-copy">
                    <h3>
                      <bdi dir="ltr">{plan.name}</bdi>
                    </h3>
                    <p className="plan-use">{plan.name === "Pro" ? c.pro : c.basic}</p>
                    <p key={interval} className="cost">
                      <bdi dir="ltr">{money(price.effectiveMonthlyMinor)}</bdi>{" "}
                      <small>{t("marketing.pricing.perMonth")}</small>
                    </p>
                    {interval === "annual" ? (
                      <p>
                        <bdi dir="ltr">{money(price.annualTotalMinor)}</bdi>{" "}
                        {t("publicCompletion.landing.pricing.billedAnnually")} ·{" "}
                        <strong>{t("publicCompletion.landing.pricing.savePercent", { percent })}</strong>
                      </p>
                    ) : (
                      <p>{t("publicCompletion.landing.pricing.billedMonthlyCancel")}</p>
                    )}
                  </div>
                </div>
                <div className="allowances">
                  <ul>
                    {limits.map((feature) => (
                      <li key={feature}>
                        <Icon name="check" />
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <ul className="modules">
                    {modules.map((feature) => (
                      <li key={feature}>{feature}</li>
                    ))}
                  </ul>
                </div>
                <div className="subtotal">
                  <p>
                    {t("publicCompletion.landing.pricing.oneTimeOnboarding", {
                      amount: money(price.onboardingFeeMinor ?? 0),
                    })}
                  </p>
                  <p>
                    {t("publicCompletion.landing.pricing.firstPayment", { amount: money(price.firstPaymentMinor) })}
                  </p>
                  {viewer.status !== "signed-in" && (
                    <SheetLink
                      className={"action " + (plan.name === "Pro" ? "primary" : "ink-action")}
                      href={pricingSignupHref(plan.name, interval)}
                    >
                      {t("marketing.actions.applyShort")}
                      <Icon name="upRight" className="diagonal" />
                    </SheetLink>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        <div className="pricing-notes">
          <p>{t("publicCompletion.landing.pricing.activeMemberAllowanceNote")}</p>
          <p>
            {c.pricingMail}{" "}
            <a className="text-link" href={RIVET_CONTACT.whatsappHref} target="_blank" rel="noreferrer">
              {c.capacity}
            </a>
          </p>
        </div>
        <WebsiteOffer />
      </div>
    </section>
  );
}

export function Questions() {
  const c = useCopy();
  const { t } = useLocale();
  return (
    <section id="faq" tabIndex={-1} className="wrap faq" aria-labelledby="questions-title">
      <div>
        <Kicker>{c.faq}</Kicker>
        <h2 id="questions-title" className="display">
          {c.faqTitle}
        </h2>
        <a className="text-link" href={RIVET_CONTACT.whatsappHref} target="_blank" rel="noreferrer">
          {t("publicCompletion.footer.whatsapp")}
        </a>
      </div>
      <div className="questions">
        {(["start", "migration", "hardware", "payments", "help"] as const).map((key) => (
          <details key={key}>
            <summary>
              {c[key]}
              <span className="toggle-mark" aria-hidden="true" />
            </summary>
            <p>{c[`${key}Text`]}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
