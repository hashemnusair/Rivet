"use client";

import { FormattingProvider } from "@/lib/i18n/format";
import { useLocale } from "@/lib/i18n/provider";

import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { RefreshCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getApi } from "@/lib/api/client";
import { bumpApiScope } from "@/lib/api/scope";
import { isConvexMode } from "@/lib/api/ConvexGymOSApi";
import { ERR, isApiError } from "@/lib/api/errors";
import type { MockBehavior } from "@/lib/api/GymOSApi";
import { DEFAULT_BEHAVIOR } from "@/lib/api/GymOSApi";
import { qk } from "@/lib/api/keys";
import type { RoleKey, Session, UUID } from "@/lib/domain/types";
import { useRivetIdentity, type RivetMembership } from "@/lib/auth/rivet-identity";
import { UnsavedChangesProvider } from "@/lib/providers/unsaved-changes-provider";
import { getAppQueryDefaults } from "@/lib/providers/query-policy";
import { AppContext } from "@/lib/providers/app-context";

/** Error codes where retrying cannot change the outcome. */
const TERMINAL_ERROR_CODES: string[] = [
  ERR.FORBIDDEN,
  ERR.NOT_FOUND,
  ERR.VALIDATION,
  ERR.UNAUTHENTICATED,
  ERR.ORGANIZATION_SELECTION_REQUIRED,
  ERR.INVITATION_NOT_ACCEPTED,
  ERR.INVITATION_REVOKED,
  ERR.IDENTITY_EMAIL_CONFLICT,
  ERR.AGREEMENT_REQUIRED,
];

export interface AppContextValue {
  session: Session | undefined;
  organizations: RivetMembership[];
  sessionLoading: boolean;
  signedIn: boolean;
  signIn: (
    role: RoleKey,
    branchId?: UUID,
    identity?: { name: string; email: string },
  ) => Promise<void>;
  signOut: () => Promise<void>;
  switchRole: (role: RoleKey) => Promise<void>;
  setBranch: (branchId: UUID | undefined) => Promise<void>;
  selectOrganization: (organizationId: UUID) => Promise<void>;
  refreshSession: () => Promise<void>;
  behavior: MockBehavior;
  setBehavior: (b: Partial<MockBehavior>) => void;
  resetDemo: () => Promise<void>;
  dir: "ltr" | "rtl";
  setDir: (dir: "ltr" | "rtl") => void;
  toggleDir: () => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
}


const STORAGE_KEYS = {
  persona: "rivet.demo.persona",
  branch: "rivet.demo.branch",
  sidebar: "rivet.demo.sidebar",
} as const;

const PERSONA_DEFAULT_BRANCH: Partial<Record<RoleKey, UUID>> = {};

export function AppProviders({ children }: { children: ReactNode }) {
  const convexMode = isConvexMode();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            ...getAppQueryDefaults(convexMode),
            // Deterministic rejections (permissions, missing records, bad input)
            // will never succeed on a retry — surface them immediately.
            retry: (failureCount, error) => {
              if (isApiError(error) && TERMINAL_ERROR_CODES.includes(error.code)) return false;
              return failureCount < 1;
            },
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <UnsavedChangesProvider>
        <SessionProvider>{children}</SessionProvider>
        <QueryRefreshNotice />
      </UnsavedChangesProvider>
    </QueryClientProvider>
  );
}

function QueryRefreshNotice() {
  const queryClient = useQueryClient();
  const [staleCount, setStaleCount] = useState(0);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const update = () => {
      const count = queryClient
        .getQueryCache()
        .getAll()
        .filter(
          (query) =>
            query.isActive() && query.state.data !== undefined && query.state.error != null,
        ).length;
      setStaleCount(count);
    };
    update();
    return queryClient.getQueryCache().subscribe(update);
  }, [queryClient]);

  if (staleCount === 0) return null;

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await queryClient.refetchQueries({ type: "active" });
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      className="fixed inset-x-0 top-0 z-[70] flex items-center justify-center gap-2 border-b border-warning/30 bg-warning-bg px-4 py-2 text-center text-[12px] text-warning-deep shadow-sm"
      role="status"
      aria-live="polite"
    >
      <span>Some live RIVET data is stale. Your last loaded data is still shown.</span>
      <button
        type="button"
        onClick={() => void retry()}
        className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:no-underline"
        disabled={retrying}
      >
        <RefreshCcw className={retrying ? "size-3 animate-spin" : "size-3"} aria-hidden />
        {retrying ? "Retrying…" : "Retry now"}
      </button>
    </div>
  );
}

function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [signedIn, setSignedIn] = useState(false);
  const [behavior, setBehaviorState] = useState<MockBehavior>({ ...DEFAULT_BEHAVIOR });
  const { dir, setLocale } = useLocale();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [session, setSession] = useState<Session | undefined>(undefined);
  const [sessionLoading, setSessionLoading] = useState(true);
  const demoBootstrapped = useRef(false);
  const convexSessionKey = useRef<string | undefined>(undefined);
  const convexMode = isConvexMode();
  const identity = useRivetIdentity();
  const workspacePresent = Boolean(session?.workspace);

  // UI preferences are local presentation state in both modes. Identity and
  // workspace sessions are deliberately not restored from browser storage in
  // Convex mode.
  useEffect(() => {
    const collapsed = window.localStorage.getItem(STORAGE_KEYS.sidebar);
    if (collapsed === "1") setSidebarCollapsed(true);
  }, []);

  // Bootstrap from sessionStorage only for explicit preview/test mode.
  useEffect(() => {
    if (convexMode || demoBootstrapped.current) return;
    demoBootstrapped.current = true;
    const persona = window.sessionStorage.getItem(STORAGE_KEYS.persona) as RoleKey | null;
    const branch = window.sessionStorage.getItem(STORAGE_KEYS.branch) as UUID | null;
    if (persona) {
      const api = getApi();
      api
        .switchDemoRole(persona, branch ?? undefined)
        .then((s) => {
          setSession(s);
          setSignedIn(true);
        })
        .catch(() => undefined)
        .finally(() => setSessionLoading(false));
    } else {
      setSessionLoading(false);
    }
  }, [convexMode]);

  // In production Clerk is the identity provider and Convex is the source of
  // authorization plus the active tenant session. This call is the only place
  // the app session is hydrated; pages never manufacture a role locally.
  useEffect(() => {
    if (!convexMode) return;
    if (identity.status === "loading" || identity.status === "pending") return;
    if (identity.status === "anonymous" || identity.status === "error") {
      convexSessionKey.current = undefined;
      setSession(undefined);
      setSignedIn(false);
      setSessionLoading(false);
      return;
    }
    if (identity.status !== "ready") return;
    if (identity.exportAccess?.length && identity.memberships.length === 0) {
      setSession(undefined); setSignedIn(false); setSessionLoading(false);
      return;
    }

    const key = `${identity.userId ?? identity.email ?? "unknown"}:${identity.memberships.map((membership) => `${membership.organizationId}:${membership.role}`).join(",")}:${identity.platformAdmin}`;
    if (convexSessionKey.current === key) return;
    convexSessionKey.current = key;
    setSessionLoading(true);

    const api = getApi();
    const rememberedBranch = window.sessionStorage.getItem(STORAGE_KEYS.branch) as UUID | null;
    const loadSession = async () => {
      if (!rememberedBranch) return await api.getSession();
      try {
        // The branch is presentation context, never an authorization claim.
        // Convex validates it against the signed-in membership on every call.
        return await api.setActiveBranch(rememberedBranch);
      } catch (error) {
        if (!isApiError(error) || (error.code !== ERR.FORBIDDEN && error.code !== ERR.NOT_FOUND)) throw error;
        window.sessionStorage.removeItem(STORAGE_KEYS.branch);
        return await api.getSession();
      }
    };

    void loadSession()
      .then((nextSession) => {
        setSession(nextSession);
        setSignedIn(true);
        bumpApiScope();
      })
      .catch(() => {
        setSession(undefined);
        setSignedIn(false);
      })
      .finally(() => setSessionLoading(false));
  }, [convexMode, identity.email, identity.memberships, identity.platformAdmin, identity.status, identity.userId, identity.exportAccess]);

  // A platform subscription mutation updates the tenant organization and its
  // entitlement snapshot. Keep the active gym session in sync with that
  // server-owned projection so plan changes unlock/lock navigation and
  // feature requests immediately without a full reload. Convex uses its
  // native query watch; the mock emits the same event after each mutation.
  useEffect(() => {
    if (!signedIn || !workspacePresent) return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    const api = getApi();
    if (typeof api.subscribeWorkspaceAccess !== "function") return;
    const handleError = () => {
      // Preserve the last known session/workspace while a background watch is
      // unavailable. The existing stale-data notice covers query failures.
    };
    void api.subscribeWorkspaceAccess((workspace) => {
      if (cancelled) return;
      setSession((current) => current ? { ...current, workspace } : current);
      queryClient.setQueryData(qk.workspaceAccess, workspace);
      queryClient.invalidateQueries({ queryKey: qk.settings });
    }, handleError).then((disposer) => {
      if (cancelled) disposer();
      else unsubscribe = disposer;
    }).catch(handleError);
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [queryClient, session?.organization.id, signedIn, workspacePresent]);

  const setBehavior = useCallback((b: Partial<MockBehavior>) => {
    setBehaviorState((prev) => {
      const next = { ...prev, ...b };
      getApi().setBehavior(next);
      return next;
    });
  }, []);

  const signIn = useCallback(
    async (role: RoleKey, branchId?: UUID, identity?: { name: string; email: string }) => {
      if (convexMode) {
        // A selected-branch membership must carry its concrete branch into
        // the first session query. Calling getSession() with no branch would
        // correctly fail closed for a multi-branch selected-scope user, but
        // the login handoff would then remain stuck on the transition screen.
        // All-branch memberships intentionally omit this value: their initial
        // all-branches session is read-only until the user chooses a branch
        // from the shell selector.
        const s = branchId ? await getApi().setActiveBranch(branchId) : await getApi().getSession();
        setSession(s);
        setSignedIn(true);
        queryClient.clear();
        bumpApiScope();
        return;
      }
      const api = getApi();
      const branch = branchId ?? PERSONA_DEFAULT_BRANCH[role];
      const s = await api.switchDemoRole(role, branch, identity);
      window.sessionStorage.setItem(STORAGE_KEYS.persona, role);
      if (branch) window.sessionStorage.setItem(STORAGE_KEYS.branch, branch);
      else window.sessionStorage.removeItem(STORAGE_KEYS.branch);
      setSession(s);
      setSignedIn(true);
      queryClient.clear();
      bumpApiScope();
    },
    [convexMode, queryClient],
  );

  const signOut = useCallback(async () => {
    await getApi().signOut();
    window.sessionStorage.removeItem(STORAGE_KEYS.persona);
    window.sessionStorage.removeItem(STORAGE_KEYS.branch);
    setSignedIn(false);
    setSession(undefined);
    queryClient.clear();
    bumpApiScope();
  }, [queryClient]);

  const switchRole = useCallback(
    async (role: RoleKey) => {
      if (convexMode) throw new Error("Role switching is available only in explicit mock mode.");
      const api = getApi();
      const s = await api.switchDemoRole(role);
      window.sessionStorage.setItem(STORAGE_KEYS.persona, role);
      window.sessionStorage.removeItem(STORAGE_KEYS.branch);
      setSession(s);
      queryClient.clear();
      bumpApiScope();
      router.push(role === "receptionist" ? "/reception" : "/dashboard");
    },
    [convexMode, queryClient, router],
  );

  const setBranch = useCallback(
    async (branchId: UUID | undefined) => {
      const s = await getApi().setActiveBranch(branchId);
      if (branchId) window.sessionStorage.setItem(STORAGE_KEYS.branch, branchId);
      else window.sessionStorage.removeItem(STORAGE_KEYS.branch);
      setSession(s);
      // Screens not on display drop what they read under the previous branch,
      // so a return visit cannot draw it before its refresh lands (cached
      // screens are kept for QUERY_GC_TIME_MS). The screen on display keeps
      // its rows until its refresh replaces them, as before.
      queryClient.removeQueries({ type: "inactive" });
      queryClient.invalidateQueries();
      bumpApiScope();
    },
    [queryClient],
  );

  const selectOrganization = useCallback(async (organizationId: UUID) => {
    if (!convexMode) return;
    const nextSession = await getApi().selectOrganization(organizationId);
    window.sessionStorage.removeItem(STORAGE_KEYS.branch);
    setSession(nextSession);
    queryClient.clear();
    bumpApiScope();
  }, [convexMode, queryClient]);

  const refreshSession = useCallback(async () => {
    if (!signedIn) return;
    const nextSession = await getApi().getSession();
    setSession(nextSession);
    queryClient.setQueryData(qk.session, nextSession);
  }, [queryClient, signedIn]);

  // The server refuses a gym that has not signed the RIVET agreement. Reading
  // the session again shows the signing step (the app shell opens it).
  const refreshingForAgreement = useRef(false);
  useEffect(() => {
    const onRefused = (error: unknown) => {
      if (!isApiError(error) || error.code !== ERR.AGREEMENT_REQUIRED || refreshingForAgreement.current) return;
      refreshingForAgreement.current = true;
      void refreshSession().catch(() => undefined).finally(() => { refreshingForAgreement.current = false; });
    };
    const stopQueries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "error") onRefused(event.action.error);
    });
    const stopMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "error") onRefused(event.action.error);
    });
    return () => { stopQueries(); stopMutations(); };
  }, [queryClient, refreshSession]);

  const resetDemo = useCallback(async () => {
    if (convexMode) throw new Error("Demo reset is available only in explicit mock mode.");
    await getApi().resetDemo();
    const s = await getApi().getSession();
    setSession(s);
    queryClient.clear();
    bumpApiScope();
    queryClient.invalidateQueries({ queryKey: qk.session });
  }, [convexMode, queryClient]);

  // Compatibility for existing preview controls: direction always follows the
  // single UI locale and must never overwrite the server's first-paint choice.
  const setDir = useCallback((next: "ltr" | "rtl") => setLocale(next === "rtl" ? "ar" : "en"), [setLocale]);
  const toggleDir = useCallback(() => setLocale(dir === "rtl" ? "en" : "ar"), [dir, setLocale]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem(STORAGE_KEYS.sidebar, next ? "1" : "0");
      return next;
    });
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      session,
      organizations: identity.memberships,
      sessionLoading,
      signedIn,
      signIn,
      signOut,
      switchRole,
      setBranch,
      selectOrganization,
      refreshSession,
      behavior,
      setBehavior,
      resetDemo,
      dir,
      setDir,
      toggleDir,
      sidebarCollapsed,
      toggleSidebar,
    }),
    [session, identity.memberships, sessionLoading, signedIn, signIn, signOut, switchRole, setBranch, selectOrganization, refreshSession, behavior, setBehavior, resetDemo, dir, setDir, toggleDir, sidebarCollapsed, toggleSidebar],
  );

  return (
    <AppContext.Provider value={value}>
      <FormattingProvider timeZone={session?.organization.timezone}>{children}</FormattingProvider>
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProviders");
  return ctx;
}

export function useSession(): Session {
  const { session } = useApp();
  if (!session) throw new Error("No active session");
  return session;
}

export function usePermissions() {
  const { session } = useApp();
  const sessionPermissions = session?.permissions;
  const roles = session?.roles;
  return useMemo(() => {
    const permissions = sessionPermissions ?? [];
    return {
      permissions,
      can: (p: string) => permissions.includes(p),
      canAny: (ps: string[]) => ps.some((p) => permissions.includes(p)),
      role: roles?.[0],
    };
  }, [sessionPermissions, roles]);
}
