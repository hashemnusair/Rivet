// Server rendering, Convex and tests always have synchronous access to all messages.
export { en as english } from "./messages/en";
export function prepareEnglish(): Promise<void> | undefined {
  return undefined;
}
