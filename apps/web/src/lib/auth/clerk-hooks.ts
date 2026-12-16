"use client";

import { useAuth as useClerkAuth, useClerk as useClerkInstance, useUser as useClerkUser } from "@clerk/nextjs";
import { createContext, useContext } from "react";

/**
 * Clerk's hooks, usable where Clerk has not been started yet.
 *
 * The public home does not load Clerk for a visitor who has never signed in
 * (see `DeferredClerkProvider`). Under that gate these hooks answer "signed
 * out" without touching Clerk. Everywhere else they are Clerk's own hooks.
 *
 * The gate replaces its whole subtree when Clerk starts, so a mounted
 * component always takes the same branch below. That is what keeps the
 * conditional hook call safe.
 */
export const ClerkDeferredContext = createContext(false);

type AuthState = ReturnType<typeof useClerkAuth>;
type UserState = ReturnType<typeof useClerkUser>;
type SignOut = ReturnType<typeof useClerkInstance>["signOut"];

const notStarted = (): never => {
  throw new Error("Clerk has not been started on this page.");
};

const SIGNED_OUT_AUTH: AuthState = {
  isLoaded: true,
  isSignedIn: false,
  sessionId: null,
  sessionClaims: null,
  userId: null,
  actor: null,
  orgId: null,
  orgRole: null,
  orgSlug: null,
  has: () => false,
  signOut: async () => undefined,
  getToken: async () => null,
};

const SIGNED_OUT_USER: UserState = { isLoaded: true, isSignedIn: false, user: null };

const signOutBeforeStart: SignOut = notStarted;

export function useAuth(): AuthState {
  if (useContext(ClerkDeferredContext)) return SIGNED_OUT_AUTH;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- constant per mounted component, see above
  return useClerkAuth();
}

export function useUser(): UserState {
  if (useContext(ClerkDeferredContext)) return SIGNED_OUT_USER;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- constant per mounted component, see above
  return useClerkUser();
}

/** Clerk's sign-out. Before Clerk starts nobody is signed in, so it is never called. */
export function useClerkSignOut(): SignOut {
  if (useContext(ClerkDeferredContext)) return signOutBeforeStart;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- constant per mounted component, see above
  return useClerkInstance().signOut;
}
