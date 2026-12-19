/**
 * Which backend functions this commit expects. Raise it by one in any commit
 * whose web app starts calling a Convex function or field the previous
 * backend does not have, so the order check can tell a frontend that went
 * live before its backend (`/api/health` reports `deployOrder`, and the live
 * document check fails on `backend_behind`). Convex's `health:check` returns
 * the same constant from the backend that is actually deployed.
 */
export const BACKEND_VERSION = 1;

export type DeployOrder = "in_step" | "backend_behind" | "backend_ahead";

/** A backend that reports no version is older than this check, so it is behind. */
export function deployOrder(backendVersion: unknown, expected: number = BACKEND_VERSION): DeployOrder {
  if (typeof backendVersion !== "number") return "backend_behind";
  if (backendVersion < expected) return "backend_behind";
  return backendVersion > expected ? "backend_ahead" : "in_step";
}
