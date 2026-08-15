/**
 * Marcade app shell. Once the rust-sdk WASM bindings load, the user signs in via
 * QR (MSC4108) and lands in a tabbed workspace: their rooms, the app catalog,
 * and market wishes. Signing in is the entry gate — until then the Rooms tab
 * hosts the QR login. A TEST-ONLY ?restore path bypasses the grant for e2e.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { loadFfi, type Ffi, type RoomInterface } from "./matrix/ffi";
import {
  buildClient,
  clearPersistedSession,
  clearRecoveryDismissed,
  consumeWipeOnBoot,
  hasPersistedSession,
  isRecoveryDismissed,
  markRecoveryDismissed,
  persistSession,
  requestWipeOnBoot,
  restoreFromToken,
  restorePersistedSession,
  startQrLogin,
  wipeMatrixStores,
  type QrPhase,
} from "./matrix/login";
import { getRoomWhenReady, startSync } from "./matrix/room";
import {
  addWidgetToRoom,
  createRoom,
  fetchRoomWidgets,
  getSessionInfo,
  listRooms,
  listRoomsViaSync,
  type RoomSummary,
  type SessionInfo,
} from "./matrix/api";
// Rooms load progressively (accounts can have thousands of rooms); track how many.
import { resolveWidgetUrl } from "./widget/template";
import type { WidgetApp } from "./apps/catalog";
import type { DiscoveredWidget } from "./widget/discovery";
import { RoomWidget } from "./widget/RoomWidget";
import { RoomsTab } from "./tabs/RoomsTab";
import { AppsTab } from "./tabs/AppsTab";
import { WishesTab } from "./tabs/WishesTab";
import { HOMESERVER } from "./config";
import { loginWithOidcPopup, handleOidcPopupCallback } from "./matrix/oidc";
import { getEncryption, readEncryptionStatus, isDeviceUsable } from "./matrix/recovery";
import { RecoveryDialog } from "./ui/RecoveryDialog";
import "./App.css";
type Tab = "rooms" | "apps" | "wishes";
const TABS: { id: Tab; label: string }[] = [
  { id: "rooms", label: "Rooms" },
  { id: "apps", label: "Apps" },
  { id: "wishes", label: "Wishes" },
];

/**
 * Turn a thrown error into a human-readable string for the login UI.
 *
 * The rust-sdk FFI errors are non-flat uniffi enums: the JS `Error.message` is
 * only the variant TAG (e.g. `HumanQrLoginError.Unknown`) and the actual detail
 * payload lives on a frozen `inner` tuple (patch 0004 makes `Unknown` carry the
 * Debug repr of the underlying `QRCodeLoginError`). The previous display joined
 * name/message/stack and so dropped `inner`, hiding the real cause. Read it.
 */
export function formatLoginError(e: unknown): string {
  const err = e as any;
  const parts: string[] = [];
  if (err?.message) parts.push(String(err.message));
  const inner = err?.inner;
  if (Array.isArray(inner)) {
    for (const v of inner) {
      const s = typeof v === "string" ? v : String(v);
      if (s && !parts.includes(s)) parts.push(s);
    }
  } else if (inner != null) {
    parts.push(String(inner));
  }
  if (err?.cause != null) parts.push(`cause: ${String(err.cause)}`);
  if (parts.length === 0) parts.push(String(err ?? "Unknown error"));
  if (err?.stack) parts.push(String(err.stack));
  return parts.join("\n");
}

/** The TEST-ONLY `#restore=…` token path is active (see the effect below). */
function isRestoreUrl(): boolean {
  return new URLSearchParams(window.location.hash.slice(1)).has("restore");
}

/** A widget deep-link: `?widget=<url>&room=<roomId>` (query or hash form). */
export interface WidgetDeepLink {
  url: string;
  /** Target room; when absent the fast path creates a fresh room. */
  roomId?: string;
}

/**
 * Read a widget deep-link off the current URL. This is Marcade's primary entry:
 * a widget URL (and optionally a room) handed in so the app can drop it into a
 * room immediately once the session is ready — no room-list scan required.
 */
/**
 * The `parentUrl` handed to widgets: the client's origin + path only, never the
 * full href. A widget deep-link's href carries a huge, percent-encoded `widget=`
 * query (and a `#restore` hash in tests); passing that as parentUrl breaks strict
 * widget-toolkit parsers (NeoBoard threw "Missing parameter widgetId" / showed
 * the mobile-unsupported screen). Origin+path is all the widget needs for origin
 * matching.
 */
function cleanParentUrl(): string {
  return window.location.origin + window.location.pathname;
}

export function readWidgetDeepLink(): WidgetDeepLink | null {
  try {
    const q = new URLSearchParams(window.location.search);
    const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const url = q.get("widget") ?? h.get("widget");
    if (!url) return null;
    const roomId = (q.get("room") ?? h.get("room") ?? "").trim();
    return { url, roomId: roomId || undefined };
  } catch {
    return null;
  }
}

export function App() {
  const [bindings, setBindings] = useState<"loading" | "ready" | "missing">("loading");
  const [error, setError] = useState<string>("");
  const [tab, setTab] = useState<Tab>("rooms");
  // If this page was opened as the OIDC callback popup, hand the URL back to the
  // opener and close — computed once so the render can short-circuit (see below).
  const [oidcPopup] = useState(() => handleOidcPopupCallback());

  // Login flow state.
  const [phase, setPhase] = useState<QrPhase | "">("");
  const [qrImage, setQrImage] = useState<string>("");
  const [submitCode, setSubmitCode] = useState<((code: number) => Promise<void>) | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [codeStatus, setCodeStatus] = useState<"" | "sending" | "sent" | "error">("");
  const [userCode, setUserCode] = useState<string>("");
  const codeInputRef = useRef<HTMLInputElement>(null);
  const autoSubmitted = useRef<string>("");

  // Session + workspace state.
  const [client, setClient] = useState<any>(null);
  // Show the recovery/verification dialog after a non-QR login whose device can't
  // yet decrypt E2EE (ADR 0011). QR logins transfer these secrets and skip it.
  const [showRecovery, setShowRecovery] = useState(false);
  // Recovery is surfaced as a non-blocking banner first so the room list stays
  // visible; the modal key dialog only opens when the user chooses to enter it.
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [session, setSession] = useState<string>("");
  // Guards against a second login run while one is already in flight. A repeated
  // click would build a second client against the same IndexedDB store while the
  // first still holds it open, which can deadlock the store open (the popup then
  // hangs on its placeholder). One login at a time.
  const [loggingIn, setLoggingIn] = useState(false);
  // True while we attempt to restore a persisted session on startup (G1) — keeps
  // the login card from flashing before restore resolves.
  const [restoring, setRestoring] = useState<boolean>(() => {
    try {
      return hasPersistedSession() && !isRestoreUrl();
    } catch {
      return false;
    }
  });
  const [sessionInfo, setSessionInfo] = useState<SessionInfo | null>(null);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsProgress, setRoomsProgress] = useState<{ total: number; loaded: number }>({
    total: 0,
    loaded: 0,
  });
  const [widget, setWidget] = useState<{ ffi: Ffi; room: RoomInterface; widgetId: string; url: string; initAfterContentLoad: boolean } | null>(null);
  // Primary entry: a widget URL (+ optional room) handed in via the URL, loaded
  // as soon as the session is ready. Also drivable from the in-app quick form.
  const [pendingWidget, setPendingWidget] = useState<WidgetDeepLink | null>(() =>
    readWidgetDeepLink(),
  );
  const [quickUrl, setQuickUrl] = useState("");
  const [quickRoom, setQuickRoom] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);

  // TEST-ONLY restore path (ADR 0008 keeps production QR-only).
  useEffect(() => {
    if (bindings !== "ready") return;
    const p = new URLSearchParams(window.location.hash.slice(1));
    if (!p.get("restore")) return;
    (async () => {
      const userId = p.get("user") ?? "";
      const deviceId = p.get("device") ?? "";
      const c = await restoreFromToken({
        accessToken: p.get("token") ?? "",
        userId,
        deviceId,
        homeserverUrl: HOMESERVER,
      });
      setSession(String((await c.userId?.()) ?? userId));
      // Persist so a subsequent reload (without the #restore hash) exercises the
      // real localStorage restore path (G1 / e2e).
      void persistSession(c);
      setClient(c);

      const roomId = p.get("roomId");
      const widgetUrl = p.get("widgetUrl");
      if (roomId && widgetUrl) {
        const ffi = await loadFfi();
        await startSync(c);
        const room = await getRoomWhenReady(c, roomId);
        const widgetId = "m1-widget";
        const resolved = resolveWidgetUrl(widgetUrl, { widgetId, userId, roomId, deviceId, baseUrl: HOMESERVER });
        const url = `${resolved}&parentUrl=${encodeURIComponent(cleanParentUrl())}`;
        // Honor the widget's declared waitForIframeLoad (toolkit widgets = false).
        const initAfterContentLoad = p.get("waitForIframeLoad") !== "false";
        setWidget({ ffi, room, widgetId, url, initAfterContentLoad });
      }
    })().catch((e) => setError(String((e as Error)?.stack ?? e)));
  }, [bindings]);

  // Restore a persisted session on startup so a reload keeps the user signed in
  // (G1). Skips the TEST-ONLY #restore path (it builds its own client) and any
  // already-authenticated state. Clears `restoring` when done so the login card
  // shows only when there is genuinely no session to restore.
  useEffect(() => {
    if (bindings !== "ready") return;
    if (isRestoreUrl() || client || !hasPersistedSession()) {
      setRestoring(false);
      return;
    }
    let cancelled = false;
    (async () => {
      const c = await restorePersistedSession();
      if (cancelled) return;
      if (c) {
        setSession(String((await c.userId?.()) ?? ""));
        setClient(c);
        // A restored SSO session may still be an unverified device that can't
        // decrypt E2EE — re-surface the recovery banner unless dismissed here.
        try {
          const dev = c.deviceId?.() ?? "";
          if (!isDeviceUsable(readEncryptionStatus(getEncryption(c))) && !isRecoveryDismissed(dev)) {
            setShowRecovery(true);
          }
        } catch {
          /* recovery gating is best-effort */
        }
      }
      setRestoring(false);
    })().catch(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindings]);

  const login = async () => {
    if (loggingIn) return;
    setLoggingIn(true);
    setError("");
    setUserCode("");
    try {
      // Start each QR login from a clean crypto store — otherwise a stale Olm
      // account makes `activate(.., Some(account))` fail with MismatchedAccount
      // (surfaced as the opaque HumanQrLoginError.Unknown). See wipeMatrixStores.
      await wipeMatrixStores();
      // Replacing any previous identity — drop its persisted session too.
      clearPersistedSession();
      const c = await buildClient(HOMESERVER);
      await startQrLogin(
        c,
        {
          clientName: "Marcade",
          redirectUri: `${window.location.origin}/callback`,
          clientUri:
            window.location.protocol === "https:" ? window.location.origin : "https://marcade.app",
        },
        {
          onPhase: setPhase,
          onCheckCodeRequired: (submit) => setSubmitCode(() => submit),
          onUserCode: setUserCode,
          onQrReady: async (bytes) => {
            const dataUrl = await QRCode.toDataURL([{ data: bytes, mode: "byte" }], {
              errorCorrectionLevel: "M",
              margin: 2,
              width: 320,
            });
            setQrImage(dataUrl);
          },
        },
      );
      // Grant completed: persist the session (reload-survival, G1) and enter the
      // workspace.
      await persistSession(c);
      setSession(String((await c.userId?.()) ?? ""));
      setClient(c);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("QR login failed:", e);
      setError(formatLoginError(e));
    } finally {
      setLoggingIn(false);
    }
  };

  // SSO/OIDC login (ADR 0011) — a popup flow against MAS. Unlike QR, this yields a
  // fresh, unverified device with no cross-signing/backup secrets, so we gate the
  // recovery dialog afterwards when the device can't yet decrypt E2EE.
  const loginSso = async () => {
    if (loggingIn) return;
    setLoggingIn(true);
    setError("");
    setUserCode("");
    try {
      // loginWithOidcPopup starts from a clean store + cleared session itself.
      const c = await loginWithOidcPopup({
        clientName: "Marcade",
        redirectUri: `${window.location.origin}/callback`,
        clientUri:
          window.location.protocol === "https:" ? window.location.origin : "https://marcade.app",
      });
      await persistSession(c);
      setSession(String((await c.userId?.()) ?? ""));
      setClient(c);
      try {
        const dev = c.deviceId?.() ?? "";
        if (!isDeviceUsable(readEncryptionStatus(getEncryption(c))) && !isRecoveryDismissed(dev)) {
          setShowRecovery(true);
        }
      } catch {
        // Recovery gating is best-effort; never block a successful login on it.
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("SSO login failed:", e);
      setError(formatLoginError(e));
    } finally {
      setLoggingIn(false);
    }
  };

  useEffect(() => {
    loadFfi().then(
      () => setBindings("ready"),
      (e) => {
        setBindings("missing");
        setError(String(e?.stack ?? e));
        // eslint-disable-next-line no-console
        console.error("loadFfi failed:", e);
      },
    );
  }, []);

  // Complete a pending logout: if the previous session requested a crypto-store
  // wipe before reloading (see `logout`), run it now that no client holds the
  // IndexedDB handles open. No-op on a normal boot.
  useEffect(() => {
    void consumeWipeOnBoot();
  }, []);

  // Sign out (issue #6): revoke the session server-side (best-effort, so the
  // device is dropped and doesn't count toward the MAS device limit), forget the
  // persisted session + recovery flag, then reload with a deferred store wipe.
  // The reload releases the crypto/state IndexedDB the live client holds open so
  // the wipe (and the next login) start from a genuinely clean store.
  const logout = useCallback(async () => {
    try {
      await client?.logout?.();
    } catch (e) {
      // Offline or an already-expired token still logs out locally.
      // eslint-disable-next-line no-console
      console.warn("server logout failed; signing out locally anyway:", e);
    }
    clearPersistedSession();
    clearRecoveryDismissed();
    requestWipeOnBoot();
    window.location.reload();
  }, [client]);

  // Load the room list. Deliberately OFF the critical path (see the mount effect
  // below): the top goal is loading a widget into a room fast, so we don't scan
  // an account's (possibly thousands of) rooms until the Rooms tab is actually
  // opened. One filtered `/sync` gets every room's name + widgets at once; on a
  // server that rejects the filter we fall back to the per-room scan.
  const roomsLoadStarted = useRef(false);
  const refreshRooms = useCallback(async () => {
    if (!client || !sessionInfo) return;
    roomsLoadStarted.current = true;
    setRoomsLoading(true);
    setRoomsProgress({ total: 0, loaded: 0 });
    const onProgress = (p: { total: number; loaded: number; rooms: RoomSummary[] }) => {
      setRooms(p.rooms);
      setRoomsProgress({ total: p.total, loaded: p.loaded });
    };
    try {
      try {
        setRooms(await listRoomsViaSync(sessionInfo, onProgress));
      } catch {
        // Filtered /sync unsupported/failed — fall back to the per-room scan.
        await listRooms(sessionInfo, onProgress);
      }
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setRoomsLoading(false);
    }
  }, [client, sessionInfo]);

  // Critical path: as soon as we have a client, resolve the session and start
  // sync (needed for decryption + the widget driver). Room listing is NOT done
  // here — it's deferred to when the user opens the Rooms tab (see below).
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    (async () => {
      const info = await getSessionInfo(client, HOMESERVER);
      if (cancelled) return;
      setSessionInfo(info);
      void startSync(client).catch(() => {});
    })().catch((e) => setError(String((e as Error)?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [client]);

  // Lazily load rooms the first time the Rooms tab is opened (deferred unit).
  useEffect(() => {
    if (tab === "rooms" && sessionInfo && !roomsLoadStarted.current) {
      void refreshRooms();
    }
  }, [tab, sessionInfo, refreshRooms]);

  // Open a discovered widget from a room through the driver.
  const openWidget = useCallback(
    async (roomId: string, w: DiscoveredWidget) => {
      if (!client || !sessionInfo) return;
      setError("");
      try {
        const ffi = await loadFfi();
        await startSync(client).catch(() => {});
        const room = await getRoomWhenReady(client, roomId);
        const resolved = resolveWidgetUrl(w.rawUrl, {
          widgetId: w.widgetId,
          userId: sessionInfo.userId,
          roomId,
          deviceId: sessionInfo.deviceId,
          baseUrl: HOMESERVER,
          clientTheme: "dark",
        });
        // Append widgetId + parentUrl to the query (parity with Element). The
        // matrix-widget-toolkit reads BOTH only from window.location.search, so
        // the widget URL must carry them as query params (a query-form template,
        // not a `#/?…` hash one). Use `?` when the URL has no query yet, else `&`.
        const sep = resolved.includes("?") ? "&" : "?";
        const url =
          `${resolved}${sep}widgetId=${encodeURIComponent(w.widgetId)}` +
          `&parentUrl=${encodeURIComponent(cleanParentUrl())}`;
        setWidget({ ffi, room, widgetId: w.widgetId, url, initAfterContentLoad: w.waitForIframeLoad });
      } catch (e) {
        setError(String((e as Error)?.message ?? e));
      }
    },
    [client, sessionInfo],
  );

  // The core flow: place a widget (given by URL) into a room and render it. The
  // target room comes from the link; when absent we create a fresh room so the
  // widget can load without touching the (deferred) room list. Persists the
  // widget as room state (so it's a real, shareable widget) then opens it.
  const loadWidgetByUrl = useCallback(
    async (rawUrl: string, roomId?: string) => {
      if (!client || !sessionInfo) return;
      setError("");
      setQuickBusy(true);
      try {
        const target = roomId?.trim() || (await createRoom(sessionInfo, "Widget"));
        const app: WidgetApp = {
          id: "url",
          name: "Widget",
          tagline: "",
          category: "Utility",
          emoji: "🔧",
          url: "",
          type: "m.custom",
          custom: true,
        };
        await addWidgetToRoom(sessionInfo, target, app, rawUrl);
        const widgets = await fetchRoomWidgets(sessionInfo, target);
        const w = widgets[widgets.length - 1];
        if (w) await openWidget(target, w);
        setTab("rooms");
      } catch (e) {
        setError(String((e as Error)?.message ?? e));
      } finally {
        setQuickBusy(false);
      }
    },
    [client, sessionInfo, openWidget],
  );

  // Fire a pending deep-link widget once the session is ready (immediately on a
  // restored session; right after login otherwise). Runs once.
  useEffect(() => {
    if (pendingWidget && client && sessionInfo) {
      const dl = pendingWidget;
      setPendingWidget(null);
      void loadWidgetByUrl(dl.url, dl.roomId);
    }
  }, [pendingWidget, client, sessionInfo, loadWidgetByUrl]);

  const handleSubmitCode = useCallback(async () => {
    if (!submitCode) return;
    if (codeStatus === "sending" || codeStatus === "sent") return;
    if (codeInput.length === 0) return;
    setCodeStatus("sending");
    setError("");
    try {
      await submitCode(parseInt(codeInput, 10));
      setCodeStatus("sent");
    } catch (e) {
      setCodeStatus("error");
      // eslint-disable-next-line no-console
      console.error("check code / login failed:", e);
      const err = e as any;
      setError(
        [err?.name, err?.message, err?.toString?.(), err?.cause && `cause: ${String(err.cause)}`, err?.stack]
          .filter(Boolean)
          .join("\n"),
      );
    }
  }, [submitCode, codeInput, codeStatus]);

  const codeInputVisible = Boolean(submitCode) && codeStatus !== "sent";
  useEffect(() => {
    if (codeInputVisible) codeInputRef.current?.focus();
  }, [codeInputVisible]);
  useEffect(() => {
    if (
      codeInput.length === 2 &&
      submitCode &&
      codeStatus !== "sending" &&
      codeStatus !== "sent" &&
      autoSubmitted.current !== codeInput
    ) {
      autoSubmitted.current = codeInput;
      void handleSubmitCode();
    }
  }, [codeInput, submitCode, codeStatus, handleSubmitCode]);

  const bindingsLabel =
    bindings === "loading" ? "checking…" : bindings === "ready" ? "ready" : "not built yet (Step 1)";

  const loginCard = (
    <div className="mc-card mc-login" data-testid="login-card">
      <div className="mc-brand">
        <span className="mc-logo" aria-hidden="true" />
        <h1 className="mc-title">Welcome to Marcade</h1>
      </div>
      <p className="mc-tagline">
        Sign in with your Matrix account to see your rooms and add collaborative apps.
      </p>

      {bindings === "ready" ? (
        <div>
          <button
            type="button"
            className="mc-btn mc-btn-primary"
            data-testid="qr-login"
            onClick={login}
            disabled={loggingIn}
          >
            Log in with QR code
          </button>
          <button
            type="button"
            className="mc-btn mc-btn-secondary"
            data-testid="sso-login"
            onClick={loginSso}
            disabled={loggingIn}
          >
            {loggingIn ? "Signing in…" : "Log in with SSO"}
          </button>
          <span className="mc-phase" data-testid="qr-phase">
            {phase}
          </span>
          {qrImage && (
            <p className="mc-hint" data-testid="qr-ready">
              Scan with Element X on your phone
            </p>
          )}
        </div>
      ) : (
        <p className="mc-muted">Loading the Matrix engine…</p>
      )}

      {qrImage && (
        <div className="mc-qr">
          <div className="mc-qr-frame">
            <img data-testid="qr-image" src={qrImage} alt="Login QR code" width={320} height={320} />
          </div>

          {submitCode && codeStatus !== "sent" && (
            <div className="mc-block">
              <p className="mc-block-label">Enter the code shown on your other device:</p>
              <div className="mc-pin-row">
                <input
                  ref={codeInputRef}
                  className="mc-pin-input"
                  data-testid="check-code-input"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, "").slice(0, 2))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSubmitCode();
                  }}
                  inputMode="numeric"
                  maxLength={2}
                  placeholder="00"
                />
                <button
                  type="button"
                  className="mc-btn mc-btn-secondary"
                  data-testid="check-code-submit"
                  disabled={codeStatus === "sending" || codeInput.length === 0}
                  onClick={() => void handleSubmitCode()}
                >
                  Confirm
                </button>
                <span className="mc-code-status" data-testid="check-code-status">
                  {codeStatus}
                </span>
              </div>
            </div>
          )}

          {codeStatus === "sent" && (
            <p className="mc-sent" data-testid="check-code-status">
              Code sent — completing login…
            </p>
          )}

          {userCode && (
            <div className="mc-usercode" data-testid="user-code">
              <p>Verify this code matches the one your phone shows, then approve the sign-in there:</p>
              <strong className="mc-usercode-value">{userCode}</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );

  // OIDC callback popup: it already posted its URL to the opener and is closing —
  // render a minimal placeholder instead of the full app.
  if (oidcPopup) {
    return (
      <main className="mc-app">
        <p className="mc-muted">Signing you in…</p>
      </main>
    );
  }

  return (
    <main className="mc-app">
      <header className="mc-topbar">
        <div className="mc-brand mc-brand-sm">
          <span className="mc-logo" aria-hidden="true" />
          <span className="mc-title mc-title-sm">Marcade</span>
        </div>

        <nav className="mc-tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`mc-tabbtn ${tab === t.id ? "is-active" : ""}`}
              data-testid={`tab-${t.id}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="mc-topbar-right">
          <span className={`mc-dot is-${bindings}`} aria-hidden="true" />
          <span className="mc-bindings" data-testid="bindings-status">
            {bindingsLabel}
          </span>
          {session && (
            <>
              <span className="mc-user" title={session} data-testid="session-user">
                {session}
              </span>
              <button
                type="button"
                className="mc-btn mc-btn-secondary mc-btn-inline"
                data-testid="logout"
                onClick={() => void logout()}
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </header>

      <div className="mc-body">
        {client && (
          <div
            className="mc-card"
            data-testid="quick-widget"
            style={{
              display: "flex",
              gap: "0.5rem",
              flexWrap: "wrap",
              alignItems: "center",
              marginBottom: "1rem",
            }}
          >
            <span style={{ fontWeight: 600 }}>Load a widget</span>
            <input
              className="mc-input"
              style={{ flex: "2 1 16rem" }}
              placeholder="Widget URL (https://…)"
              value={quickUrl}
              onChange={(e) => setQuickUrl(e.target.value)}
              data-testid="quick-widget-url"
            />
            <input
              className="mc-input"
              style={{ flex: "1 1 10rem" }}
              placeholder="Room ID (optional — new room if empty)"
              value={quickRoom}
              onChange={(e) => setQuickRoom(e.target.value)}
              data-testid="quick-widget-room"
            />
            <button
              type="button"
              className="mc-btn mc-btn-primary mc-btn-inline"
              disabled={quickBusy || !/^https?:\/\//.test(quickUrl.trim())}
              onClick={() => void loadWidgetByUrl(quickUrl.trim(), quickRoom)}
              data-testid="quick-widget-load"
            >
              {quickBusy ? "Loading…" : "Load"}
            </button>
          </div>
        )}

        {showRecovery && client && !recoveryOpen && (
          <div
            className="mc-card"
            data-testid="recovery-banner"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              flexWrap: "wrap",
              marginBottom: "1rem",
            }}
          >
            <span className="mc-dot is-missing" aria-hidden="true" />
            <span style={{ flex: 1, minWidth: "12rem" }}>
              You signed in with SSO — this session can’t read your encrypted messages yet.
            </span>
            <button
              type="button"
              className="mc-btn mc-btn-primary"
              data-testid="recovery-open"
              onClick={() => setRecoveryOpen(true)}
            >
              Set up recovery key
            </button>
            <button
              type="button"
              className="mc-btn mc-btn-secondary"
              data-testid="recovery-dismiss"
              onClick={() => {
                try {
                  markRecoveryDismissed(client?.deviceId?.() ?? "");
                } catch {
                  /* ignore */
                }
                setShowRecovery(false);
              }}
            >
              Later
            </button>
          </div>
        )}

        {tab === "rooms" &&
          (client ? (
            <RoomsTab
              rooms={rooms}
              loading={roomsLoading}
              total={roomsProgress.total}
              loaded={roomsProgress.loaded}
              onRefresh={refreshRooms}
              onOpen={openWidget}
            />
          ) : restoring ? (
            <div className="mc-card" data-testid="restoring">
              <p className="mc-muted">Restoring your session…</p>
            </div>
          ) : (
            loginCard
          ))}

        {tab === "apps" && <AppsTab session={sessionInfo} rooms={rooms} onAdded={refreshRooms} />}

        {tab === "wishes" && <WishesTab />}

        {widget && (
          <section className="mc-widget-host">
            <RoomWidget
              ffi={widget.ffi}
              room={widget.room}
              widgetId={widget.widgetId}
              resolvedUrl={widget.url}
              initAfterContentLoad={widget.initAfterContentLoad}
            />
          </section>
        )}

        {error && (
          <pre className="mc-error" data-testid="bindings-error">
            {error}
          </pre>
        )}

        {recoveryOpen && client && (
          <RecoveryDialog
            client={client}
            onVerified={() => {
              clearRecoveryDismissed();
              setRecoveryOpen(false);
              setShowRecovery(false);
            }}
            onSkip={() => setRecoveryOpen(false)}
          />
        )}
      </div>
    </main>
  );
}
