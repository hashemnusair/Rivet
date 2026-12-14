import type { ReactNode } from "react";
import { DocumentHeader } from "./document-header";
import styles from "./document-header.module.css";
import { PublicFooter } from "@/components/public/public-footer";
import { SignedInGuard } from "@/components/public/signed-in-guard";
import { NightChrome } from "@/components/public/use-night-chrome";
import { cn } from "@/lib/utils/cn";

/**
 * Signup keeps the dark account chrome. Legal pages use the paper theme.
 * Both reserve space for the fixed bar and dim the sheet behind the menu.
 */
export function PublicDocumentPage({
  path,
  audience = "gym",
  tone = "paper",
  signedOutOnly = false,
  children,
}: {
  path: string;
  audience?: "gym" | "member";
  tone?: "paper" | "night";
  signedOutOnly?: boolean;
  children: ReactNode;
}) {
  const night = tone === "night";
  return (
    <div data-night-page={night ? "" : undefined} className={cn(styles.pageShell, night && [styles.nightPage, "night-tokens marketing-body"], "min-h-screen bg-paper text-ink")}>
      {signedOutOnly ? <SignedInGuard /> : null}
      {night ? <NightChrome /> : null}
      <DocumentHeader currentPath={path} audience={audience} tone={tone} />
      <div data-document-sheet className={styles.pageSheet}>
        <main className={styles.documentMain}>{children}</main>
        <PublicFooter />
      </div>
    </div>
  );
}
