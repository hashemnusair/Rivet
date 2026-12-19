/** DORMANT (19 Dec 2026): retired WhatsApp/SMS messaging scaffolding (compatibility only, nothing sends). Not reachable by gyms. Kept on purpose by the owners; do not delete or wire in without their decision. See docs/12 "Dormant code". */
import { v } from "convex/values";
import { internalAction } from "./_generated/server";

/** Compatibility target for already scheduled invocations. The provider sender
 * has been removed, so retained settings/queued history cannot send anything. */
export const processDue = internalAction({
  args: {},
  returns: v.object({ processed: v.number(), disabled: v.boolean() }),
  handler: async () => ({ processed: 0, disabled: true }),
});
