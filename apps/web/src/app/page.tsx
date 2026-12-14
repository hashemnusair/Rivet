import type { Metadata, Viewport } from "next";
import { Landing } from "@/components/marketing/landing";
import { getRequestLocale } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/core";
import { RIVET_HOSTS } from "@/lib/routing/host-routing";
import { RIVET_CONTACT } from "@/lib/rivet-contact";
import { ARABIC_ENABLED } from "@/lib/i18n/config";

const home = `https://${RIVET_HOSTS.public}/`;
export const viewport: Viewport = { themeColor: "#f7f7f3" };

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  const t = createTranslator(locale);
  const title = t("landing.pageTitle");
  const description = t("landing.description");
  const url = locale === "ar" ? home + "ar" : home;
  const preview = home + "brand/rivet-social-preview.png";
  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: url,
      languages: ARABIC_ENABLED ? { en: home, ar: home + "ar", "x-default": home } : undefined,
    },
    openGraph: {
      title,
      description,
      url,
      siteName: "RIVET",
      type: "website",
      locale: locale === "ar" ? "ar_JO" : "en_JO",
      alternateLocale: locale === "ar" ? "en_JO" : "ar_JO",
      images: [{ url: preview, width: 1200, height: 630, alt: t("publicDocuments.socialAlt") }],
    },
    twitter: { card: "summary_large_image", title, description, images: [preview] },
  };
}
export default async function LandingPage() {
  const locale = await getRequestLocale();
  const schema = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "RIVET",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: locale === "ar" ? home + "ar" : home,
    inLanguage: locale,
    description: createTranslator(locale)("landing.description"),
    publisher: {
      "@type": "Organization",
      name: RIVET_CONTACT.legalName,
      url: home,
      email: RIVET_CONTACT.email,
      telephone: RIVET_CONTACT.phoneE164,
      sameAs: [RIVET_CONTACT.instagramHref],
    },
  };
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, "\\u003c") }}
      />
      <Landing />
    </>
  );
}
