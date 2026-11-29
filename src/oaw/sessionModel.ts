import type { OawModelConfig } from "./lifemissionOaw";

/**
 * The OAW runtime model the user chose on the LifeMission page, kept ONLY in this module's memory for the
 * page session so later OAW tasks don't ask again. Never written to localStorage/sessionStorage/cookies,
 * never sent to LifeMission's server, never put in URLs, mission records or Agent Activity. A reload clears it.
 */
let current: OawModelConfig | null = null;
export const getSessionOawModel = (): OawModelConfig | null => current;
export const setSessionOawModel = (m: OawModelConfig | null) => {
  current = m;
};
