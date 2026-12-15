"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { use, type ReactNode } from "react";
import { prepareEnglish } from "./english-catalogue";

// Next preloads the full catalogue alongside the scripts on direct visits
// outside the home page. Client navigations share the same import.
const Preload = dynamic(() =>
  import(/* webpackChunkName: "i18n-en-workspace" */ "./messages/en").then(() => function Loaded() {
    return null;
  }),
);

export function EnglishCatalogue({ children }: { children: ReactNode }) {
  const path = usePathname();
  const home = path === "/" || path === "/ar";
  if (!home) {
    const loading = prepareEnglish();
    if (loading) use(loading);
  }
  return (
    <>
      {!home && <Preload />}
      {children}
    </>
  );
}
