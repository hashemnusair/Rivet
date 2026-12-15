import { createContext, useContext } from "react";
import type { PublicViewer } from "@/lib/auth/public-viewer";

// One subscription for the landing page's account links and calls to action.
export const LandingViewer = createContext<PublicViewer>({ status: "loading" });

export function useLandingViewer() {
  return useContext(LandingViewer);
}
