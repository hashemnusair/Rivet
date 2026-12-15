import type { Messages } from "./messages/en";
import { apiErrors } from "./messages/en/apiErrors";
import { auth } from "./messages/en/auth";
import { authErrors } from "./messages/en/authErrors";
import { common } from "./messages/en/common";
import { customerPortal } from "./messages/en/customerPortal";
import { errorValues } from "./messages/en/errorValues";
import { landing } from "./messages/en/landing";
import { marketing } from "./messages/en/marketing";
import { nav } from "./messages/en/nav";
import { publicCompletion } from "./messages/en/publicCompletion";
import { publicDocuments } from "./messages/en/publicDocuments";
import { settingsDetails } from "./messages/en/settingsDetails";

// Includes the shared layout, signed-in destinations and public error messages.
// Keep the object identity so existing translators see new namespaces on navigation.
export const english: Partial<Messages> = {
  apiErrors, auth, authErrors, common, customerPortal, errorValues,
  landing, marketing, nav, publicCompletion, publicDocuments,
  settingsDetails, // The global unsaved-changes dialog reads its labels even when closed.
};

let complete = false;
let pending: Promise<void> | undefined;
export function prepareEnglish(): Promise<void> | undefined {
  if (complete) return;
  pending ??= import(/* webpackChunkName: "i18n-en-workspace" */ "./messages/en").then(
    ({ en }) => {
      Object.assign(english, en);
      complete = true;
    },
    (error: unknown) => {
      pending = undefined;
      throw error;
    },
  );
  return pending;
}
