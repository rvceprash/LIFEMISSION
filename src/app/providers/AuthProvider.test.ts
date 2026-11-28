import { describe, expect, it } from "vitest";
import { displayName } from "./AuthProvider";

describe("displayName", () => {
  it("prefers the profile name", () => {
    expect(displayName({ displayName: "Ada Lovelace", email: "ada@example.com" })).toBe("Ada Lovelace");
  });
  it("falls back to the email local part", () => {
    expect(displayName({ displayName: null, email: "ada@example.com" })).toBe("ada");
  });
  it("ignores a blank profile name", () => {
    expect(displayName({ displayName: "  ", email: "ada@example.com" })).toBe("ada");
  });
  it("handles a user with neither", () => {
    expect(displayName({ displayName: null, email: null })).toBe("Signed in");
  });
});
