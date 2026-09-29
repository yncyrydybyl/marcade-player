import { describe, expect, it } from "vitest";
import { mxcToThumbnailUrl, widgetFaviconUrl, widgetIconSources } from "./icon";

const HS = "https://matrix.example";

describe("mxcToThumbnailUrl", () => {
  it("resolves an mxc URI to the v3 thumbnail endpoint (cropped, small)", () => {
    expect(mxcToThumbnailUrl("mxc://hs.example/MediaId42", HS)).toBe(
      "https://matrix.example/_matrix/media/v3/thumbnail/hs.example/MediaId42?width=64&height=64&method=crop",
    );
  });

  it("strips a trailing slash off the base URL", () => {
    expect(mxcToThumbnailUrl("mxc://hs/x", "https://matrix.example/")).toContain(
      "https://matrix.example/_matrix/",
    );
  });

  it("percent-encodes hostile server/media parts instead of path-injecting", () => {
    const url = mxcToThumbnailUrl("mxc://hs/abc%2F..%2Fescape", HS)!;
    expect(url).toContain("abc%252F..%252Fescape"); // the raw % is re-encoded
    expect(url).not.toContain("/../");
  });

  it("rejects anything that is not a plain mxc://server/mediaId", () => {
    expect(mxcToThumbnailUrl("https://x/y", HS)).toBeNull();
    expect(mxcToThumbnailUrl("mxc://only-server", HS)).toBeNull();
    expect(mxcToThumbnailUrl("mxc://hs/a/b", HS)).toBeNull();
    expect(mxcToThumbnailUrl("", HS)).toBeNull();
    expect(mxcToThumbnailUrl("mxc://hs/x", "")).toBeNull();
  });
});

describe("widgetFaviconUrl", () => {
  it("derives https://<origin>/favicon.ico from the widget URL", () => {
    expect(widgetFaviconUrl("https://board.example/apps/x/latest/?a=$b#/route")).toBe(
      "https://board.example/favicon.ico",
    );
  });

  it("returns null for non-https or unparseable URLs", () => {
    expect(widgetFaviconUrl("http://insecure.example/w")).toBeNull();
    expect(widgetFaviconUrl("not a url")).toBeNull();
    expect(widgetFaviconUrl("")).toBeNull();
  });
});

describe("widgetIconSources", () => {
  it("orders avatar thumbnail before origin favicon", () => {
    const s = widgetIconSources(
      { rawUrl: "https://board.example/w", avatarUrl: "mxc://hs/abc" },
      HS,
    );
    expect(s).toEqual([
      "https://matrix.example/_matrix/media/v3/thumbnail/hs/abc?width=64&height=64&method=crop",
      "https://board.example/favicon.ico",
    ]);
  });

  it("falls back to favicon only, and to [] when nothing is derivable", () => {
    expect(widgetIconSources({ rawUrl: "https://board.example/w" }, HS)).toEqual([
      "https://board.example/favicon.ico",
    ]);
    expect(widgetIconSources({ rawUrl: "not a url" }, HS)).toEqual([]);
  });
});

describe("mxcToAuthedThumbnailUrl / widgetHost", () => {
  it("targets the authenticated v1 media endpoint and validates mxc", async () => {
    const { mxcToAuthedThumbnailUrl, widgetHost } = await import("./icon");
    expect(mxcToAuthedThumbnailUrl("mxc://hs.example/abc", "https://hs.example/")).toBe(
      "https://hs.example/_matrix/client/v1/media/thumbnail/hs.example/abc?width=64&height=64&method=crop",
    );
    expect(mxcToAuthedThumbnailUrl("https://evil.example/x", "https://hs.example")).toBeNull();
    expect(mxcToAuthedThumbnailUrl("mxc://hs.example/abc", "")).toBeNull();
    expect(widgetHost("https://neoboard.example/#/?x=$matrix_widget_id")).toBe("neoboard.example");
    expect(widgetHost("not a url")).toBe("");
  });
});
