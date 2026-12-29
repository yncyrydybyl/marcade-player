/**
 * Widget URL template substitution — clean-room, per ADR 0007.
 *
 * The rust-sdk's generateWebviewUrl only substitutes a limited placeholder set
 * ($widgetId, $parentUrl, $userId, $lang, $fontScale, $analyticsID). Real-world
 * widgets (expenses-matrix-widget, Nordeck widget-toolkit) use the Element/spec
 * placeholder set instead. We do this substitution ourselves in TS.
 *
 * Written from the Matrix widget spec + observed widget requirements — NOT copied
 * from aurora (AGPL) or Element Web. See ADR 0009.
 */

export interface TemplateContext {
  widgetId: string;
  userId: string;
  roomId: string;
  deviceId: string;
  baseUrl: string;
  displayName?: string;
  avatarUrl?: string;
  lang?: string;
  clientId?: string;
  clientTheme?: string;
  clientLanguage?: string;
}

/**
 * Placeholder → value map for the Element/spec widget template variables.
 * Both bare (`$matrix_user_id`) and MSC-namespaced variants are produced, since
 * different widgets request different ones.
 */
export function templateValues(ctx: TemplateContext): Record<string, string> {
  const v: Record<string, string> = {
    matrix_user_id: ctx.userId,
    matrix_room_id: ctx.roomId,
    matrix_widget_id: ctx.widgetId,
    matrix_display_name: ctx.displayName ?? "",
    matrix_avatar_url: ctx.avatarUrl ?? "",
    // MSC-namespaced variants used by many current widgets:
    "org.matrix.msc4039.matrix_base_url": ctx.baseUrl,
    "org.matrix.msc3819.matrix_device_id": ctx.deviceId,
    // Client hints:
    "org.matrix.msc2873.client_id": ctx.clientId ?? "io.element.marcade",
    "org.matrix.msc2873.client_theme": ctx.clientTheme ?? "light",
    "org.matrix.msc2873.client_language": ctx.clientLanguage ?? ctx.lang ?? "en",
  };
  return v;
}

/**
 * Substitute `$name` and `$org.example.name` placeholders in a widget URL.
 * A placeholder token matches the longest key present in `values`, so
 * dotted MSC keys resolve before their prefix. Unknown placeholders are left
 * untouched (surfacing them is useful for probe mode, ADR 0006).
 */
export function substituteWidgetUrl(
  rawUrl: string,
  values: Record<string, string>,
): string {
  // Match $ followed by a template key: word chars plus dots (for MSC keys).
  return rawUrl.replace(/\$([A-Za-z0-9_.]+)/g, (whole, token: string) => {
    // Longest-prefix match: try the full token, then trim trailing `.segment`.
    let key = token;
    while (key.length > 0) {
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        const suffix = token.slice(key.length); // leftover after the matched key
        return encodeURIComponent(values[key]) + suffix;
      }
      const lastDot = key.lastIndexOf(".");
      if (lastDot === -1) break;
      key = key.slice(0, lastDot);
    }
    return whole; // unknown placeholder — leave as-is
  });
}

/** Convenience: resolve a widget URL from a raw template + context. */
export function resolveWidgetUrl(rawUrl: string, ctx: TemplateContext): string {
  return substituteWidgetUrl(rawUrl, templateValues(ctx));
}

/**
 * The user's language for `$org.matrix.msc2873.client_language`, as a BCP 47 tag
 * ("de-DE", "en"): the browser's first preferred language. Without it every
 * widget was told "en", so a German player got English games.
 */
export function browserLanguage(nav: { languages?: readonly string[]; language?: string } | undefined =
  typeof navigator === "undefined" ? undefined : navigator): string {
  const tag = nav?.languages?.find((l) => typeof l === "string" && l.trim()) ?? nav?.language;
  return tag?.trim() || "en";
}
