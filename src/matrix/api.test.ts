/**
 * Unit tests for the typed auth-death error: dead sessions must be recognized
 * by TYPE, never by message text (a hostile homeserver can put arbitrary prose
 * — including "session has expired" — into response bodies that get
 * interpolated into other error messages).
 */
import { describe, expect, it } from "vitest";
import { AuthExpiredError, isAuthExpiredError } from "./api";

describe("isAuthExpiredError", () => {
  it("recognizes the thrown class", () => {
    expect(isAuthExpiredError(new AuthExpiredError())).toBe(true);
  });

  it("recognizes a cross-realm/bundled copy via the code field", () => {
    expect(isAuthExpiredError({ code: "auth-expired", message: "…" })).toBe(true);
  });

  it("does NOT match on message text (hostile server body must not force logout)", () => {
    expect(
      isAuthExpiredError(new Error("createRoom failed: 403 Your session has expired")),
    ).toBe(false);
  });

  it("rejects null/undefined/foreign codes", () => {
    expect(isAuthExpiredError(null)).toBe(false);
    expect(isAuthExpiredError(undefined)).toBe(false);
    expect(isAuthExpiredError({ code: "other" })).toBe(false);
  });
});
