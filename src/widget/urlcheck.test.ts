import { describe, expect, it } from "vitest";
import { widgetUrlProblem } from "./urlcheck";

const APP = "https://marcade.app";

describe("widgetUrlProblem (iframe-src admission)", () => {
  it("accepts a normal https widget URL", () => {
    expect(widgetUrlProblem("https://marcade.store/apps/x/latest/", APP)).toBeNull();
  });

  it("accepts localhost http for development", () => {
    expect(widgetUrlProblem("http://localhost:5273/", APP)).toBeNull();
    expect(widgetUrlProblem("http://127.0.0.1:8080/w", APP)).toBeNull();
  });

  it("rejects javascript: URLs (XSS via iframe src)", () => {
    expect(widgetUrlProblem("javascript:alert(document.cookie)", APP)).toMatch(/https/);
  });

  it("rejects data: and blob: URLs", () => {
    expect(widgetUrlProblem("data:text/html,<script>1</script>", APP)).toMatch(/https/);
    expect(widgetUrlProblem("blob:https://x/abc", APP)).toMatch(/https/);
  });

  it("rejects plain http on non-localhost hosts", () => {
    expect(widgetUrlProblem("http://evil.example/w", APP)).toMatch(/https/);
  });

  it("rejects the app's own origin (session-token isolation)", () => {
    expect(widgetUrlProblem("https://marcade.app/steal", APP)).toMatch(/own origin/);
  });

  it("rejects garbage and relative URLs", () => {
    expect(widgetUrlProblem("not a url", APP)).toMatch(/valid URL/);
    expect(widgetUrlProblem("/relative/path", APP)).toMatch(/valid URL/);
    expect(widgetUrlProblem("", APP)).toMatch(/valid URL/);
  });
});
