import "@/app/globals.css";
import type { Metadata } from "next";
import { CustomerShell } from "@/components/public/public-shell";
import { MEMBER_APP_METADATA } from "@/lib/pwa/member-manifest";

// Member pages are the only ones that offer the member app.
export const metadata: Metadata = MEMBER_APP_METADATA;

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  return <CustomerShell>{children}</CustomerShell>;
}
