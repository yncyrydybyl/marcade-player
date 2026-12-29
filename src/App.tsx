/**
 * Marcade app shell. Once the rust-sdk WASM bindings load, the user signs in via
 * QR (MSC4108) and lands in a tabbed workspace: their rooms, the app catalog,
 * and market wishes. Signing in is the entry gate — until then the Rooms tab
 * hosts the QR login. A TEST-ONLY ?restore path bypasses the grant for e2e.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { loadFfi, type Ffi, type RoomInterface } from "./matrix/ffi";
import {
  attachAuthErrorDelegate,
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
import { getRoomWhenReady, startSync, syncStatus } from "./matrix/room";
import { sendReport } from "./report";
import { PlayJoin } from "./v2/guest/PlayJoin";
import { AccountChip, isUnkeptGuest, markSaveOffered, SaveAccountDialog, saveOfferDue } from "./v2/guest/AccountChip";
import {
  appIdOfWidget,
  createGuestRoom,
  GUEST_SERVER,
  guestErrorText,
  inviterFromLocation,
  playerName,
  provisionGuest,
  withInviter,
  type GuestPhase,
} from "./v2/guest/guest";
import { acquireTabLock, stealTabLock } from "./matrix/tabLock";
import {
  addWidgetToRoom,
  createRoom,
  fetchRoomWidgets,
  getRtcTransports,
  getSessionInfo,
  isAuthExpiredError,
  listRooms,
  listRoomsViaSync,
  joinRoom,
  joinVia,
  currentRoomState,
  myDisplayName,
  roomHomeServer,
  roomName as fetchRoomName,
  type RoomSummary,
  type SessionInfo,
} from "./matrix/api";
// Rooms load progressively (accounts can have thousands of rooms); track how many.
import { browserLanguage, resolveWidgetUrl } from "./widget/template";
import { ensureWidgetTemplate, type WidgetApp, catalogAppForWidget } from "./apps/catalog";
import { widgetDisplayName, type DiscoveredWidget } from "./widget/discovery";
import { RoomWidget } from "./widget/RoomWidget";
import { widgetUrlProblem } from "./widget/urlcheck";
import { type Tab, isNavEntry, navAction, navEntry, navUrl, tabFromSearch } from "./nav";
import { RoomsTab } from "./tabs/RoomsTab";
// Stale-while-revalidate room list: the last scan is cached locally per user.
import { clearRoomsCache, createThrottledRoomsSaver, loadRoomsCache } from "./tabs/roomsCache";
import { mxcToAuthedThumbnailUrl, widgetIconSources } from "./widget/icon";
import { WidgetIcon } from "./ui/WidgetIcon";
import { AppsTab } from "./tabs/AppsTab";
import { WishesTab } from "./tabs/WishesTab";
import {
  HOMESERVER,
  HOMESERVER_PLACEHOLDER,
  clientHomeserver,
  getHomeserver,
  getSavedHomeserver,
  setHomeserver,
} from "./config";
import { discoverHomeserver, type DiscoveredHomeserver } from "./matrix/wellKnown";
import { SignInScreen, type SignInMethod } from "./ui/SignInScreen";
import { UnlockScreen } from "./ui/UnlockScreen";
import { loginWithOidcPopup, handleOidcPopupCallback } from "./matrix/oidc";
import {
  getEncryption,
  isDeviceUsable,
  onVerificationChange,
  readEncryptionStatus,
  waitForE2eeInit,
} from "./matrix/recovery";
import { RecoveryDialog } from "./ui/RecoveryDialog";
import { VerifyDeviceDialog } from "./ui/VerifyDeviceDialog";
import {
  createVerificationService,
  type IncomingVerificationRequest,
  type VerificationService,
} from "./matrix/verification";
import { HelpDialog } from "./ui/HelpDialog";
import { SettingsDialog, applyThemePref, loadThemePref } from "./ui/SettingsDialog";
import "./App.css";
import { V2Workspace, linkFor } from "./v2/V2Workspace";
import { ShareDialog } from "./v2/ui";
import { parseRoute, routePath, serverOf, type Route } from "./v2/routes";

// Apply the persisted theme before first paint (module scope, not an effect —
// avoids a dark→light flash).
applyThemePref(loadThemePref());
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

/**
 * The TEST-ONLY `#restore=…` token path is active (see the effect below).
 * SECURITY: hard-gated out of production builds — an ungated token path is a
 * login-CSRF vector (a crafted link could silently sign the browser into an
 * attacker's account and persist it). E2E builds opt in via VITE_E2E=1.
 */
/**
 * The TEST-ONLY `#restore=…` parameters, captured ONCE at module load. The
 * address-bar sync effect rewrites the URL to the bare path as soon as the app
 * mounts with no widget open, which used to wipe the hash before the bindings
 * were ready and the restore effect got to read it (every token-restore e2e
 * then sat on the login card). Reading it here, before React mounts, makes the
 * restore immune to later URL rewrites. Build-gated as before.
 */
const RESTORE_PARAMS: URLSearchParams | null = (() => {
  if (!import.meta.env.DEV && !import.meta.env.VITE_E2E) return null;
  if (typeof window === "undefined") return null;
  const p = new URLSearchParams(window.location.hash.slice(1));
  return p.has("restore") ? p : null;
})();

function isRestoreUrl(): boolean {
  return RESTORE_PARAMS !== null;
}

/**
 * Renew an unscanned login QR this often. Stock Synapse forgets a rendezvous
 * session 60 s after creation (fixed, not refreshed by polling), so 45 s keeps
 * a comfortable margin: the phone always finds a session that has at least
 * 15 s left when it scans, and the post-scan steps run against a fresh one.
 */
const QR_REFRESH_MS = 45_000;
/** Give up renewing after this many QRs (~10 min) instead of polling forever. */
const QR_MAX_REFRESHES = 13;

/** A widget deep-link: `?widget=<url>&room=<roomId>` (query or hash form). */
export interface WidgetDeepLink {
  url: string;
  /** Target room; when absent the fast path creates a fresh room. */
  roomId?: string;
}

/** One open widget (room·widget). Several can be open at once, tab-switched. */
interface OpenWidgetState {
  /** Stable identity: `${roomId}::${widgetId}` — used for tab keys + dedupe. */
  key: string;
  ffi: Ffi;
  room: RoomInterface;
  roomId: string;
  widgetId: string;
  /** Resolved iframe URL. */
  url: string;
  /** Raw (template) URL — what the shareable deep-link carries. */
  rawUrl: string;
  /** Tab label: the widget's own name (widgetDisplayName). */
  name: string;
  /** The room's name (falling back to its id), shown in the tab's tooltip. */
  roomName: string;
  /** mxc:// icon from the widget event (data.avatar_url), for the tab strip. */
  avatarUrl?: string;
  /** Raw `waitForIframeLoad` from the widget event — diagnostic only (driver.ts). */
  waitForIframeLoad: boolean;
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

/** Displayable origin of an untrusted URL (never throws, never echoes paths). */
function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "(invalid URL)";
  }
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

/** Set before signing out from the B4 page (ADR 0035 amd. 2): show the Matrix sign-in after the reload. */
const MATRIX_SIGNIN_KEY = "marcade.signin-matrix";

export function App({ variant = "v1" }: { variant?: "v1" | "v2" } = {}) {
  const v2 = variant === "v2";
  // v2: the path is the route (ADR 0021). Navigation pushes a history entry.
  const [v2Route, setV2Route] = useState<Route>(() => parseRoute(window.location.pathname));
  const navigateV2 = useCallback((r: Route) => {
    const path = routePath(r);
    if (window.location.pathname !== path) window.history.pushState({ marcadeV2: 1 }, "", path);
    setV2Route(r);
  }, []);
  const [v2Share, setV2Share] = useState<null | {
    url: string;
    title: string;
    invite?: "anyone" | { matrixOnly: string; onPlayWithAnyone(): void };
  }>(null);
  // ADR 0035 amd. 2 (A4): the one-time "Come back as …?" sheet.
  const [saveOffer, setSaveOffer] = useState(false);
  // A restore that hangs (engine download on a slow line, a store held by a frozen
  // tab) must not leave an eternal spinner: after 15 s offer Retry / Sign in again.
  const [restoreSlow, setRestoreSlow] = useState(false);
  const [bindings, setBindings] = useState<"loading" | "ready" | "missing">("loading");
  const [error, setError] = useState<string>("");
  // `?tab=` restores the section on reload (the history sync below writes it).
  const [tab, setTab] = useState<Tab>(() => tabFromSearch(window.location.search));
  // If this page was opened as the OIDC callback popup, hand the URL back to the
  // opener and close — computed once so the render can short-circuit (see below).
  const [oidcPopup] = useState(() => handleOidcPopupCallback());
  // Single-active-tab guard (persistent login): MAS refresh tokens are
  // single-use, so two tabs each running an SDK client would rotate the same
  // token against each other and one of them would kill the session. Only the
  // lock-holding tab builds a client; others show a takeover screen.
  const [tabLockState, setTabLockState] = useState<"checking" | "active" | "blocked">("checking");
  // Guards the takeover button: a second click while the steal is pending would
  // issue a second {steal:true} request that aborts our OWN freshly-held lock
  // (→ spurious reload of the tab the user just claimed).
  const [takingOver, setTakingOver] = useState(false);
  // The session is dead (refresh token revoked/expired) — surfaced by the SDK's
  // ClientDelegate.didReceiveAuthError or the csFetch 401 backstop. Rendered as
  // an explicit re-login prompt instead of an eternal red error blob.
  const [authExpired, setAuthExpired] = useState<null | { soft: boolean }>(null);

  // Login flow state. The homeserver is the user's pick on the login card
  // (remembered per browser); an empty field means the deployment default,
  // which the field shows as its placeholder (a pre-filled value got typed
  // into). The QR rendezvous session is created THERE, so it must be right
  // before scanning.
  const [homeserverInput, setHomeserverInput] = useState<string>(() => getSavedHomeserver());
  const homeserverTarget = homeserverInput.trim() || HOMESERVER;
  // Sign-in screen step (ADR 0012) + QR cancel/restart plumbing: aborting the
  // pending generate() is how "back" and "use another server" work.
  // v2: the entry is "Play" (ADR 0035 amd. 2); signing in with Matrix is the link below it.
  const [signInMethod, setSignInMethod] = useState<SignInMethod>(() => {
    if (variant !== "v2") return "choose";
    // "Sign in with Matrix" (B4) signs out and reloads: land on the Matrix sign-in then.
    try {
      if (sessionStorage.getItem(MATRIX_SIGNIN_KEY)) {
        sessionStorage.removeItem(MATRIX_SIGNIN_KEY);
        return "choose";
      }
    } catch {
      /* ignore */
    }
    return "guest";
  });
  const [qrShowHomeserver, setQrShowHomeserver] = useState(false);
  const [qrRestart, setQrRestart] = useState(false);
  const qrAbortRef = useRef<AbortController | null>(null);
  const qrUserCancelled = useRef(false);
  // Discovery result for the CURRENT input (well-known → API base URL). Cleared
  // whenever the input changes, so a login always resolves what is in the box.
  const [hsResolved, setHsResolved] = useState<(DiscoveredHomeserver & { input: string }) | null>(null);
  const [hsStatus, setHsStatus] = useState<{ kind: "checking" | "error"; text: string } | null>(null);
  const hsDiscovery = useRef<Promise<DiscoveredHomeserver> | null>(null);
  const resolveHomeserver = useCallback(async (): Promise<DiscoveredHomeserver> => {
    const input = homeserverTarget;
    if (hsResolved && hsResolved.input === input) return hsResolved;
    if (!hsDiscovery.current) {
      setHsStatus({ kind: "checking", text: "Looking up homeserver…" });
      hsDiscovery.current = discoverHomeserver(input)
        .then((r) => {
          setHsResolved({ ...r, input });
          setHsStatus(null);
          return r;
        })
        .catch((e: Error) => {
          setHsStatus({ kind: "error", text: e.message });
          throw e;
        })
        .finally(() => {
          hsDiscovery.current = null;
        });
    }
    return hsDiscovery.current;
  }, [homeserverTarget, hsResolved]);
  const loginHomeserver = hsResolved && hsResolved.input === homeserverTarget ? hsResolved.baseUrl : "";
  // Look the typed (or picked) server up shortly after typing stops, so the
  // card shows where it resolves to — or why not — before the user commits.
  useEffect(() => {
    if (!homeserverInput.trim()) return;
    const t = setTimeout(() => void resolveHomeserver().catch(() => {}), 700);
    return () => clearTimeout(t);
  }, [homeserverInput, resolveHomeserver]);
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
  // After login the client's own homeserver is authoritative (a QR grant may
  // even have switched it to the granting account's server).
  const sessionHomeserver = useMemo(
    () => clientHomeserver(client, loginHomeserver),
    [client, loginHomeserver],
  );
  // Show the recovery/verification dialog after a non-QR login whose device can't
  // yet decrypt E2EE (ADR 0011). QR logins transfer these secrets and skip it.
  const [showRecovery, setShowRecovery] = useState(false);
  // Recovery is surfaced as a non-blocking banner first so the room list stays
  // visible; the modal key dialog only opens when the user chooses to enter it.
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  // Interactive device verification (SAS). The service exists for the whole
  // client lifetime — the FFI drops incoming requests when no controller is
  // registered, so it cannot be created lazily by the dialog.
  const [verifySvc, setVerifySvc] = useState<VerificationService | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  // A pending incoming request (from another of the user's devices). Kept
  // separate from verifyOpen: the dialog shows an explicit accept step for it.
  const [incomingVerify, setIncomingVerify] = useState<IncomingVerificationRequest | null>(null);
  // Mirror of "a crypto dialog is on screen" for the incoming-request callback
  // (which lives in an effect and must not read stale closure state). An
  // incoming request must NEVER displace an open dialog — swapping the modal
  // under the user's cursor turns a reflexive click into consent.
  const cryptoModalBusyRef = useRef(false);
  cryptoModalBusyRef.current = verifyOpen || recoveryOpen;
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
  // The account's display name from its profile, for the name in the top bar: a
  // fresh browser profile has no local name, so it showed the full mxid.
  const [myName, setMyName] = useState<string | null>(null);
  useEffect(() => {
    setMyName(null);
    if (!sessionInfo) return;
    let cancelled = false;
    void myDisplayName(sessionInfo)
      .then((n) => !cancelled && setMyName(n))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionInfo]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsProgress, setRoomsProgress] = useState<{ total: number; loaded: number }>({
    total: 0,
    loaded: 0,
  });
  // Multiple widgets can be open at once (one per room·widget), shown one at a
  // time behind a tab strip. Keeping them all mounted (hidden, not unmounted)
  // keeps each pump/iframe alive so switching tabs doesn't re-handshake.
  const [openWidgets, setOpenWidgets] = useState<OpenWidgetState[]>([]);
  const [activeWidgetKey, setActiveWidgetKey] = useState<string | null>(null);
  // While a widget is being opened: what we're waiting on, so the user always
  // sees progress instead of a frozen page (sync start / room wait / handshake).
  const [opening, setOpening] = useState<{ roomId: string; phase: string } | null>(null);
  const activeOpenWidget = openWidgets.find((o) => o.key === activeWidgetKey) ?? null;
  const widgetViewShown = !!activeWidgetKey || !!opening;
  // (assigned every render — see cryptoModalBusyRef above)
  // Help + settings dialogs (topbar).
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Primary entry: a widget URL (+ optional room) handed in via the URL, loaded
  // as soon as the session is ready. Also drivable from the in-app quick form.
  const [pendingWidget, setPendingWidget] = useState<WidgetDeepLink | null>(() =>
    readWidgetDeepLink(),
  );
  const [quickUrl, setQuickUrl] = useState("");
  const [quickRoom, setQuickRoom] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);

  // TEST-ONLY restore path (ADR 0008 keeps production QR-only). Build-gated —
  // see isRestoreUrl.
  useEffect(() => {
    if (bindings !== "ready") return;
    // Even the test path respects the single-active-tab lock — a blocked tab
    // must never run a second token-rotating client behind the takeover screen.
    if (tabLockState !== "active") return;
    const p = RESTORE_PARAMS;
    if (!p) return;
    (async () => {
      const userId = p.get("user") ?? "";
      const deviceId = p.get("device") ?? "";
      const c = await restoreFromToken({
        accessToken: p.get("token") ?? "",
        userId,
        deviceId,
        homeserverUrl: (await discoverHomeserver(getHomeserver())).baseUrl,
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
        const resolved = resolveWidgetUrl(widgetUrl, {
          widgetId,
          userId,
          roomId,
          deviceId,
          baseUrl: sessionHomeserver,
          clientTheme: loadThemePref(),
          clientLanguage: browserLanguage(),
        });
        const url = `${resolved}&parentUrl=${encodeURIComponent(cleanParentUrl())}`;
        const waitForIframeLoad = p.get("waitForIframeLoad") !== "false";
        const key = `${roomId}::${widgetId}`;
        setOpenWidgets([
          {
            key,
            ffi,
            room,
            roomId,
            widgetId,
            url,
            rawUrl: widgetUrl,
            name: widgetDisplayName({ widgetId, rawUrl: widgetUrl }),
            roomName: roomId,
            waitForIframeLoad,
          },
        ]);
        setActiveWidgetKey(key);
      }
    })().catch((e) => setError(String((e as Error)?.stack ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindings, tabLockState]);

  // Restore a persisted session on startup so a reload keeps the user signed in
  // (G1). Skips the TEST-ONLY #restore path (it builds its own client) and any
  // already-authenticated state. Clears `restoring` when done so the login card
  // shows only when there is genuinely no session to restore.
  useEffect(() => {
    if (bindings !== "ready") return;
    // Only the active tab builds a client (see the tab-lock effect); while the
    // lock outcome is pending we keep `restoring` up so the login card doesn't
    // flash, and a blocked tab never restores at all.
    if (tabLockState !== "active") {
      if (tabLockState === "blocked") setRestoring(false);
      return;
    }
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
        // The state read is only meaningful AFTER the SDK's E2EE init task
        // (network-bound): a synchronous read right after restoreSession says
        // "unknown" even for fully verified (QR) sessions and pinned a false
        // banner on them.
        void (async () => {
          try {
            const enc = getEncryption(c);
            await waitForE2eeInit(enc);
            if (cancelled) return;
            const dev = c.deviceId?.() ?? "";
            if (!isDeviceUsable(readEncryptionStatus(enc)) && !isRecoveryDismissed(dev)) {
              setShowRecovery(true);
            }
          } catch {
            /* recovery gating is best-effort */
          }
        })();
      }
      setRestoring(false);
    })().catch(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindings, tabLockState]);

  // Clear the recovery banner the moment this device reads verified — from
  // recovery, SAS, or any out-of-band verification. Without this the banner
  // could only be cleared by walking the dialog.
  useEffect(() => {
    if (!client) return;
    let handle: { cancel(): void } | null = null;
    try {
      handle = onVerificationChange(getEncryption(client), (v) => {
        if (v === "verified") setShowRecovery(false);
      });
    } catch {
      /* best-effort */
    }
    return () => handle?.cancel();
  }, [client]);

  // Stand up the verification service as soon as a client + user id exist —
  // incoming `m.key.verification.request`s that arrive while no controller is
  // registered are dropped by the SDK, so this must not wait for a dialog.
  // Failure is non-fatal (e.g. an account with no cross-signing identity yet):
  // the recovery dialog then simply doesn't offer the device path.
  useEffect(() => {
    if (!client || !session) return;
    let cancelled = false;
    let svc: VerificationService | null = null;
    createVerificationService(client, session)
      .then((s) => {
        if (cancelled) {
          s.dispose();
          return;
        }
        svc = s;
        s.onIncomingRequest = (req) => {
          // Drop requests while a crypto dialog is open or a flow is active —
          // never swap the modal under the user (a hostile co-session could
          // time a request to steal a reflexive click), never abandon a
          // running flow. The sender can simply re-request.
          const phase = s.currentPhase;
          const flowActive = phase !== "idle" && phase !== "verified" && phase !== "cancelled" && phase !== "failed";
          if (cryptoModalBusyRef.current || flowActive) {
            console.warn("[verify] ignoring incoming verification request while busy");
            return;
          }
          setIncomingVerify(req);
          setVerifyOpen(true);
        };
        setVerifySvc(s);
      })
      .catch((e) => {
        console.warn("[verify] verification service unavailable:", String((e as Error)?.message ?? e));
      });
    return () => {
      cancelled = true;
      svc?.dispose();
      setVerifySvc(null);
      setVerifyOpen(false);
      setIncomingVerify(null);
    };
  }, [client, session]);

  // Emoji verification is the PRIMARY way to make a non-QR session readable
  // (#10 §2, #15): once the verification service is up, find out whether the
  // account has another cross-signed device so the unlock screen / Settings can
  // offer it. The recovery key stays the fallback (unlock screen, Settings, and
  // the "keys pending" branch of the verify dialog).
  const [canVerifyWithDevice, setCanVerifyWithDevice] = useState(false);
  const [canVerifyChecked, setCanVerifyChecked] = useState(false);
  useEffect(() => {
    if (!client || !verifySvc) {
      setCanVerifyWithDevice(false);
      setCanVerifyChecked(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      let ok = false;
      try {
        ok = await getEncryption(client).hasDevicesToVerifyAgainst();
      } catch {
        ok = false;
      }
      if (cancelled) return;
      setCanVerifyWithDevice(ok);
      setCanVerifyChecked(true);
    })();
    return () => {
      cancelled = true;
    };
    // Re-run when the banner appears (post-login gating) or the service is (re)built.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, verifySvc, showRecovery]);

  const resetQrUi = () => {
    setPhase("");
    setQrImage("");
    setSubmitCode(null);
    setCodeInput("");
    setCodeStatus("");
    setUserCode("");
  };
  /** Abort a running QR login on the user's behalf (no error shown). */
  const cancelQr = () => {
    if (qrAbortRef.current) {
      qrUserCancelled.current = true;
      qrAbortRef.current.abort();
    }
  };
  // "Use this server" on the QR step: cancel, then start again once the
  // previous attempt has fully unwound (loggingIn drops in its finally).
  useEffect(() => {
    if (qrRestart && !loggingIn) {
      setQrRestart(false);
      void login();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrRestart, loggingIn]);

  const login = async () => {
    // Only the active tab may build a client (token-rotation single-writer).
    if (loggingIn || tabLockState !== "active") return;
    setLoggingIn(true);
    setError("");
    setUserCode("");
    let c: any = null;
    try {
      const hs = (await resolveHomeserver()).baseUrl;
      setHomeserver(homeserverInput);
      // Start each QR login from a clean crypto store — otherwise a stale Olm
      // account makes `activate(.., Some(account))` fail with MismatchedAccount
      // (surfaced as the opaque HumanQrLoginError.Unknown). See wipeMatrixStores.
      await wipeMatrixStores();
      // Replacing any previous identity — drop its persisted session too, and
      // its cached room list (must never be shown to the next account).
      clearPersistedSession();
      clearRoomsCache();
      c = await buildClient(hs);
      const oidc = {
        clientName: "Marcade",
        redirectUri: `${window.location.origin}/callback`,
        clientUri:
          window.location.protocol === "https:" ? window.location.origin : "https://marcade.app",
      };
      // The rendezvous session is created when generate() starts and lives a
      // FIXED time on the server (60 s on stock Synapse, not extended by
      // activity). Reaching for the phone and scanning easily eats half of
      // that, so an unscanned QR is renewed every QR_REFRESH_MS: abort the
      // pending generate (cancels the Rust future + rendezvous) and start a new
      // one on the same client. Once the phone has scanned we never abort.
      for (let attempt = 0; ; attempt++) {
        const ac = new AbortController();
        qrAbortRef.current = ac;
        let scanned = false;
        const timer = window.setTimeout(() => {
          if (!scanned) ac.abort();
        }, QR_REFRESH_MS);
        try {
          await startQrLogin(
            c,
            oidc,
            {
              onPhase: (ph) => {
                if (ph !== "starting" && ph !== "qr-ready") scanned = true;
                setPhase(ph);
              },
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
            { signal: ac.signal },
          );
          break;
        } catch (e) {
          if (qrUserCancelled.current) {
            // "Back" / "use another server": drop the half-built client (its
            // open IndexedDB handles would block the next wipe) and reset the
            // QR UI silently — no error, this was the user's own action.
            qrUserCancelled.current = false;
            try {
              (c as { destroy?: () => void })?.destroy?.();
              (c as { uniffiDestroy?: () => void })?.uniffiDestroy?.();
            } catch {
              /* already freed */
            }
            c = null;
            resetQrUi();
            return;
          }
          if (ac.signal.aborted && !scanned && attempt + 1 < QR_MAX_REFRESHES) {
            // eslint-disable-next-line no-console
            console.debug(`QR not scanned within ${QR_REFRESH_MS / 1000}s — renewing (${attempt + 1})`);
            continue;
          }
          if (ac.signal.aborted && !scanned) {
            throw new Error("Nobody scanned the QR code for a while — click “Log in with QR code” to get a new one.");
          }
          throw e;
        } finally {
          window.clearTimeout(timer);
          qrAbortRef.current = null;
        }
      }
      // Grant completed: persist the session (reload-survival, G1) and enter the
      // workspace.
      await persistSession(c);
      setSession(String((await c.userId?.()) ?? ""));
      setClient(c);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("QR login failed:", e);
      setError(formatLoginError(e));
      // Free the half-built client: its open IndexedDB handles would make the
      // NEXT login's wipeMatrixStores resolve on `onblocked` without deleting
      // anything, reproducing the MismatchedAccount failure forever.
      try {
        (c as { destroy?: () => void })?.destroy?.();
        (c as { uniffiDestroy?: () => void })?.uniffiDestroy?.();
      } catch {
        /* already freed */
      }
    } finally {
      setLoggingIn(false);
    }
  };

  // SSO/OIDC login (ADR 0011) — a popup flow against MAS. Unlike QR, this yields a
  // fresh, unverified device with no cross-signing/backup secrets, so we gate the
  // recovery dialog afterwards when the device can't yet decrypt E2EE.
  const loginSso = async () => {
    if (loggingIn || tabLockState !== "active") return;
    setLoggingIn(true);
    setError("");
    setUserCode("");
    try {
      const hs = (await resolveHomeserver()).baseUrl;
      setHomeserver(homeserverInput);
      // loginWithOidcPopup starts from a clean store + cleared session itself.
      const c = await loginWithOidcPopup({
        clientName: "Marcade",
        redirectUri: `${window.location.origin}/callback`,
        clientUri:
          window.location.protocol === "https:" ? window.location.origin : "https://marcade.app",
        homeserverUrl: hs,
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

  // Guest sign-in (ADR 0035): a throwaway marcade.app account from the cabinet
  // provisioner. The device is the account's only one, so there is nothing to
  // verify against: skip the unlock step for it.
  const [guestPhase, setGuestPhase] = useState<GuestPhase | null>(null);
  const loginGuest = async (displayName: string) => {
    if (loggingIn || tabLockState !== "active") return;
    setLoggingIn(true);
    setError("");
    try {
      const g = await provisionGuest(displayName, setGuestPhase);
      clearPersistedSession();
      await wipeMatrixStores();
      const c = await restoreFromToken(g);
      await persistSession(c);
      markRecoveryDismissed(g.deviceId);
      setSession(g.userId);
      setClient(c);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("guest login failed:", e);
      setError(guestErrorText(e));
    } finally {
      setGuestPhase(null);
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

  // Become (or fail to become) the active tab. The OIDC popup is excluded — it
  // only posts its callback URL back to the opener and closes. If another tab
  // steals the lock later, reload: the fresh page fails to reacquire and lands
  // on the takeover screen — crucially WITHOUT a live SDK client that would
  // keep rotating the (single-use) refresh token behind the active tab's back.
  useEffect(() => {
    if (oidcPopup) return;
    let disposed = false;
    void acquireTabLock(() => window.location.reload()).then((r) => {
      if (!disposed) setTabLockState(r.state === "blocked" ? "blocked" : "active");
    });
    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A dead session (typically: MAS refused the refresh token — revoked, or
  // rotated away by another client) → explicit re-login prompt. Soft logout
  // keeps the device + E2EE identity server-side, so we must NOT wipe the
  // crypto store for it; the hard case only clears the token snapshot (the
  // login flows manage their own store wipes).
  const onSessionDead = useCallback((soft: boolean) => {
    if (!soft) clearPersistedSession();
    setAuthExpired({ soft });
  }, []);

  // Register the SDK-level auth-error listener for every client we adopt
  // (QR, SSO, restore, #restore) — attachAuthErrorDelegate dedupes per client,
  // so StrictMode's double effect run is harmless.
  useEffect(() => {
    if (!client) return;
    attachAuthErrorDelegate(client, onSessionDead);
  }, [client, onSessionDead]);

  // Route errors from CS-API calls: the csFetch session-expired sentinel turns
  // into the re-login prompt (backstop for the delegate above); everything else
  // stays a plain error message.
  const surfaceError = useCallback(
    (e: unknown) => {
      // Typed check, NOT a message-substring match: server response bodies get
      // interpolated into other errors, so matching prose would let a hostile
      // response force clearPersistedSession (security review, 2026-09-02).
      if (isAuthExpiredError(e)) {
        onSessionDead(false);
      } else {
        setError(String((e as Error)?.message ?? e));
      }
    },
    [onSessionDead],
  );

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
    // The cached room list is account data — it must not survive a sign-out.
    clearRoomsCache();
    requestWipeOnBoot();
    window.location.reload();
  }, [client]);

  // Load the room list. Deliberately OFF the critical path (see the mount effect
  // below): the top goal is loading a widget into a room fast, so we don't scan
  // an account's (possibly thousands of) rooms until the Rooms tab is actually
  // opened. One filtered `/sync` gets every room's name + widgets at once; on a
  // server that rejects the filter we fall back to the per-room scan.
  const roomsLoadStarted = useRef(false);
  // True while the list on screen is the persisted cache of a previous scan
  // (stale-while-revalidate): partial progress from the running scan must not
  // REPLACE it (a full cached list shrinking to 5 streamed rooms reads as data
  // loss) — only the completed result does.
  const roomsFromCache = useRef(false);
  // Abortable: a re-run (or unmount) cancels the previous multi-minute scan so
  // it can't keep hammering the server or setState after teardown.
  const roomsAbort = useRef<AbortController | null>(null);
  const refreshRooms = useCallback(async () => {
    if (!client || !sessionInfo) return;
    roomsLoadStarted.current = true;
    roomsAbort.current?.abort();
    const ac = new AbortController();
    roomsAbort.current = ac;
    setRoomsLoading(true);
    setRoomsProgress({ total: 0, loaded: 0 });
    // Persist what the scan has so far (throttled) so even an interrupted scan
    // leaves the next boot something to show; the completed list writes forced.
    const saveCache = createThrottledRoomsSaver(sessionInfo.userId);
    const onProgress = (p: { total: number; loaded: number; rooms: RoomSummary[] }) => {
      if (ac.signal.aborted) return;
      if (!roomsFromCache.current) setRooms(p.rooms);
      setRoomsProgress({ total: p.total, loaded: p.loaded });
      if (p.rooms.length > 0) saveCache(p.rooms);
    };
    try {
      let fresh: RoomSummary[];
      try {
        fresh = await listRoomsViaSync(sessionInfo, onProgress, ac.signal);
      } catch (e) {
        if (ac.signal.aborted) return;
        // Filtered /sync unsupported/failed — fall back to the per-room scan.
        console.debug("[rooms] sync scan failed, falling back:", e);
        fresh = await listRooms(sessionInfo, onProgress, ac.signal);
      }
      if (!ac.signal.aborted) {
        roomsFromCache.current = false; // the fresh scan supersedes the cache
        setRooms(fresh);
        saveCache(fresh, true);
      }
    } catch (e) {
      if (!ac.signal.aborted) surfaceError(e);
    } finally {
      if (!ac.signal.aborted || roomsAbort.current === ac) setRoomsLoading(false);
    }
  }, [client, sessionInfo, surfaceError]);

  // MSC4143 transport discovery for call widgets (Element Call) — answered at
  // the pump level because the vendored rust machine predates upstream #6791.
  const rtcTransports = useCallback(
    () => (sessionInfo ? getRtcTransports(sessionInfo) : Promise.resolve([])),
    [sessionInfo],
  );

  // Cancel any in-flight room scan on unmount.
  useEffect(() => () => roomsAbort.current?.abort(), []);

  // Critical path: as soon as we have a client, resolve the session and start
  // sync (needed for decryption + the widget driver). Room listing is NOT done
  // here — it's deferred to when the user opens the Rooms tab (see below).
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    (async () => {
      const info = await getSessionInfo(client, sessionHomeserver);
      if (cancelled) return;
      setSessionInfo(info);
      void startSync(client).catch(() => {});
      // The auth-death sentinel most likely fires HERE (first csFetch on a
      // stale restored session) — route through surfaceError so it becomes the
      // re-login modal even if the SDK delegate failed to attach.
    })().catch(surfaceError);
    return () => {
      cancelled = true;
    };
  }, [client, surfaceError]);

  // Stale-while-revalidate: as soon as the session's userId is known, show the
  // previous scan's cached room list (same user ONLY — loadRoomsCache clears a
  // mismatched cache itself) while the real scan runs/awaits the Rooms tab.
  // Never overwrites rooms that a scan already delivered.
  useEffect(() => {
    // roomsLoadStarted also covers "a scan already put live data on screen".
    if (!sessionInfo || roomsLoadStarted.current) return;
    const cached = loadRoomsCache(sessionInfo.userId);
    if (cached && cached.length > 0) {
      roomsFromCache.current = true;
      setRooms(cached);
      setRoomsProgress({ total: cached.length, loaded: cached.length });
    }
  }, [sessionInfo]);

  // Lazily load rooms the first time the Rooms tab is opened (deferred unit).
  useEffect(() => {
    if (tab === "rooms" && sessionInfo && !roomsLoadStarted.current) {
      void refreshRooms();
    }
  }, [tab, sessionInfo, refreshRooms]);

  // Open a discovered widget from a room through the driver. Multiple widgets
  // can be open at once; re-opening an already-open one just activates its tab.
  const openWidget = useCallback(
    async (roomId: string, w: DiscoveredWidget) => {
      if (!client || !sessionInfo) return;
      setError("");
      const key = `${roomId}::${w.widgetId}`;
      // Already open → just switch to its tab, no re-handshake.
      if (openWidgets.some((o) => o.key === key)) {
        setActiveWidgetKey(key);
        return;
      }
      try {
        setOpening({ roomId, phase: "Loading engine + starting sync…" });
        // Independent work in parallel: WASM/FFI load alongside sync + room wait.
        const [ffi, room] = await Promise.all([
          loadFfi(),
          (async () => {
            // A sync that cannot start would only show up as a 30 s room timeout.
            await startSync(client).catch((e) => {
              throw new Error(`sync could not start: ${String((e as Error)?.message ?? e)}`);
            });
            setOpening({
              roomId,
              phase: "Waiting for the room to sync… (large accounts can take up to 30s)",
            });
            return getRoomWhenReady(client, roomId);
          })(),
        ]);
        setOpening({ roomId, phase: "Launching the widget…" });
        const resolved = resolveWidgetUrl(w.rawUrl, {
          widgetId: w.widgetId,
          userId: sessionInfo.userId,
          roomId,
          deviceId: sessionInfo.deviceId,
          baseUrl: sessionHomeserver,
          // The theme the user picked in Settings, and the browser's language
          // (was a fixed "dark" and no language, so the template said "en").
          clientTheme: loadThemePref(),
          clientLanguage: browserLanguage(),
        });
        // Refuse dangerous URLs before they reach an iframe src (javascript:,
        // data:, same-origin — the sandbox has allow-same-origin).
        const problem = widgetUrlProblem(resolved);
        if (problem) throw new Error(problem);
        // Append widgetId + parentUrl to the QUERY (parity with Element). The
        // matrix-widget-toolkit reads BOTH only from window.location.search — and
        // for hash-routed widgets (`…/#/?theme=…`) a naive "does it contain ?"
        // check would append them into the FRAGMENT where the toolkit never
        // looks. Use a URL object so searchParams land before the hash.
        const u = new URL(resolved);
        u.searchParams.set("widgetId", w.widgetId);
        u.searchParams.set("parentUrl", cleanParentUrl());
        const url = u.toString();
        // Label the tab with the WIDGET: two widgets of one room must not share
        // a label; the room name goes in the tooltip.
        const name = widgetDisplayName(w, catalogAppForWidget(w)?.name);
        // The room list loads lazily (v2 never needs it), so ask the server when
        // it has not: the bar showed the raw room id.
        const roomName =
          rooms.find((r) => r.id === roomId)?.name ||
          (await fetchRoomName(sessionInfo, roomId).catch(() => roomId));
        setOpenWidgets((prev) =>
          prev.some((o) => o.key === key)
            ? prev
            : [
                ...prev,
                {
                  key,
                  ffi,
                  room,
                  roomId,
                  widgetId: w.widgetId,
                  url,
                  rawUrl: w.rawUrl,
                  name,
                  roomName,
                  avatarUrl: w.avatarUrl,
                  waitForIframeLoad: w.waitForIframeLoad,
                },
              ],
        );
        setActiveWidgetKey(key);
      } catch (e) {
        // ADR 0036 amendment: widget-open failures report themselves too.
        sendReport("widget-open", `Could not open an app: ${String((e as Error)?.message ?? e)}`, {
          widget: widgetDisplayName(w),
          sync: syncStatus(),
          guest: String(/^@guest_/.test(sessionInfo.userId)),
        });
        surfaceError(e);
      } finally {
        setOpening(null);
      }
    },
    [client, sessionInfo, rooms, openWidgets, surfaceError],
  );

  // Close one widget tab (its RoomWidget unmounts, which disposes the pump).
  const closeWidgetTab = useCallback(
    (key: string) => {
      // Worked out here, not inside the setOpenWidgets updater: a state update
      // queued from inside another one's updater runs twice under StrictMode.
      const next = openWidgets.filter((o) => o.key !== key);
      const nextActive =
        activeWidgetKey === key ? (next[next.length - 1]?.key ?? null) : activeWidgetKey;
      // The last app on screen closed: leave its route now (see leaveWidgetView).
      if (v2 && activeWidgetKey !== null && nextActive === null) leaveWidgetRoute();
      setOpenWidgets((prev) => prev.filter((o) => o.key !== key));
      setActiveWidgetKey(nextActive);
      // ADR 0035 amd. 2 (A4): after the first app closes, offer saving once.
      if (session && saveOfferDue(session)) setSaveOffer(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, openWidgets, activeWidgetKey, v2],
  );
  // …or after 10 minutes of play.
  useEffect(() => {
    if (!session || !saveOfferDue(session)) return;
    const t = setTimeout(() => saveOfferDue(session) && setSaveOffer(true), 10 * 60_000);
    return () => clearTimeout(t);
  }, [session]);

  // Adding an app from the Apps tab is a two-part intent: install the widget AND
  // go use it. Landing back on the catalog with the dialog gone gives the user no
  // evidence anything happened — so the room's new widget opens right away, the
  // same ending the deep-link path (loadWidgetByUrl) already has.
  const handleAppAdded = useCallback(
    (roomId: string, widget: DiscoveredWidget, opts?: { invite?: boolean }) => {
      // Leaving the widget view later lands on Rooms, where the widget now lives.
      setTab("rooms");
      void (async () => {
        // Open first, re-scan after: on a large account the room scan is a
        // multi-minute /sync, and running it alongside the widget handshake only
        // starves the thing the user is actually waiting for. openWidget reports
        // its own failures, so the refresh runs either way.
        await openWidget(roomId, widget);
        // "Invite people" (ADR 0035 amd. 2, B2): the app runs, now the link to share.
        if (opts?.invite && sessionInfo) {
          const by = playerName(sessionInfo.userId) ?? (await myDisplayName(sessionInfo).catch(() => null));
          setV2Share({
            url: withInviter(linkFor({ kind: "widget", room: roomId, widgetId: widget.widgetId }, serverOf(sessionInfo.userId)), by),
            title: widgetDisplayName(widget, catalogAppForWidget(widget)?.name),
            invite: "anyone",
          });
        }
        void refreshRooms();
      })();
    },
    [openWidget, refreshRooms, sessionInfo],
  );

  // "Invite people" on a running app (ADR 0035 amd. 2, B2/B3): a room on marcade.app is
  // open to anyone; for a room elsewhere, say so and offer a new room anyone can join.
  const inviteToWidget = useCallback(
    async (o: { roomId: string; widgetId: string; rawUrl: string; type?: string; name: string }) => {
      if (!sessionInfo) return;
      const url = linkFor({ kind: "widget", room: o.roomId, widgetId: o.widgetId }, serverOf(sessionInfo.userId));
      const home = await roomHomeServer(sessionInfo, o.roomId).catch(() => null);
      const by = playerName(sessionInfo.userId) ?? (await myDisplayName(sessionInfo).catch(() => null));
      if (home === GUEST_SERVER) {
        setV2Share({ url: withInviter(url, by), title: o.name, invite: "anyone" });
        return;
      }
      setV2Share({
        url,
        title: o.name,
        invite: {
          matrixOnly: home ?? "another server",
          onPlayWithAnyone: () => {
            setV2Share(null);
            void (async () => {
              try {
                const app: WidgetApp = catalogAppForWidget(o) ?? {
                  id: appIdOfWidget(o.widgetId) ?? "app",
                  name: o.name,
                  tagline: "",
                  category: "Collaboration",
                  emoji: "",
                  url: o.rawUrl,
                  type: o.type ?? "m.custom",
                };
                const roomId = await createGuestRoom(
                  { homeserverUrl: sessionInfo.baseUrl, userId: sessionInfo.userId, accessToken: await sessionInfo.getToken() },
                  o.name,
                );
                await joinVia(sessionInfo, roomId, [GUEST_SERVER]);
                const w = await addWidgetToRoom(sessionInfo, roomId, app);
                handleAppAdded(roomId, w, { invite: true });
              } catch (e) {
                surfaceError(new Error(guestErrorText(e)));
              }
            })();
          },
        },
      });
    },
    [sessionInfo, handleAppAdded, surfaceError],
  );

  // Keep browser history in sync with the view (src/nav.ts): every section and
  // every widget shown is its own entry, so Back from a widget returns to the
  // overview instead of leaving the Player, and Forward reopens the widget. The
  // URL is the shareable deep-link for what's on screen (`?widget=…&room=…`,
  // `?tab=…`). A view restored by popstate only fixes up its own entry.
  const navFromPop = useRef(false);
  useEffect(() => {
    if (v2) return;
    try {
      const active = openWidgets.find((o) => o.key === activeWidgetKey) ?? null;
      const next = navEntry(tab, active?.key ?? null);
      const url = navUrl(window.location.pathname, tab, active);
      const fromPop = navFromPop.current;
      navFromPop.current = false;
      if (!fromPop && navAction(window.history.state, next) === "push") {
        window.history.pushState(next, "", url);
      } else {
        window.history.replaceState(next, "", url);
      }
    } catch {
      /* URL cosmetics only */
    }
  }, [tab, activeWidgetKey, openWidgets]);

  // Back/Forward: show the entry's view. Widgets stay open (and running) while
  // the overview is shown; an entry whose widget was closed since falls back to
  // its section.
  const viewRef = useRef({ tab, activeWidgetKey, openWidgets });
  viewRef.current = { tab, activeWidgetKey, openWidgets };
  useEffect(() => {
    if (v2) return;
    const onPop = (e: PopStateEvent) => {
      const s = isNavEntry(e.state) ? e.state : navEntry(tabFromSearch(window.location.search), null);
      const cur = viewRef.current;
      const widget = s.widget && cur.openWidgets.some((o) => o.key === s.widget) ? s.widget : null;
      setError("");
      if (s.tab === cur.tab && widget === cur.activeWidgetKey) {
        // Nothing re-renders, so fix the entry here (its widget may be gone).
        const active = cur.openWidgets.find((o) => o.key === widget) ?? null;
        window.history.replaceState(navEntry(s.tab, widget), "", navUrl(window.location.pathname, s.tab, active));
        return;
      }
      navFromPop.current = true;
      setTab(s.tab);
      setActiveWidgetKey(widget);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // v2: Back/Forward re-read the path. A widget path shows that widget when it
  // is still open; anything else shows the page behind the widget view.
  useEffect(() => {
    if (!v2) return;
    const onPop = () => {
      const r = parseRoute(window.location.pathname);
      setV2Route(r);
      const cur = viewRef.current;
      const open = r.kind === "widget" ? cur.openWidgets.find((o) => o.widgetId === r.widgetId) : undefined;
      setActiveWidgetKey(open ? open.key : null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [v2]);

  // v2: the app on screen is its own link, /r/<room>/<widget> (ADR 0021). Leaving
  // it returns to the page it was opened from (or its room, after a cold link).
  const v2Before = useRef<string | null>(null);
  // Only LEAVING an app returns to its room: a cold link to /r/<room>/<widget> (an invite
  // link, before the app is open) must keep its widget id and `?by=` (ADR 0035 amd. 2).
  const v2HadActive = useRef(false);
  useEffect(() => {
    if (!v2) return;
    const active = openWidgets.find((o) => o.key === activeWidgetKey) ?? null;
    const here = window.location.pathname;
    const hereRoute = parseRoute(here);
    const wasActive = v2HadActive.current;
    v2HadActive.current = !!active;
    if (active) {
      const already = hereRoute.kind === "widget" && hereRoute.widgetId === active.widgetId;
      if (!already) {
        v2Before.current = here;
        const r: Route = { kind: "widget", room: active.roomId, widgetId: active.widgetId };
        window.history.pushState({ marcadeV2: 1 }, "", routePath(r));
        setV2Route(r);
      }
    } else if (hereRoute.kind === "widget" && wasActive) {
      leaveWidgetRoute();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v2, activeWidgetKey, openWidgets]);

  // v2: from /r/<room>/<widget> back to the page the app was opened from (or its room).
  const leaveWidgetRoute = () => {
    const here = parseRoute(window.location.pathname);
    if (here.kind !== "widget") return;
    const back =
      v2Before.current && parseRoute(v2Before.current).kind !== "widget"
        ? v2Before.current
        : routePath({ kind: "room", room: here.room });
    window.history.pushState({ marcadeV2: 1 }, "", back);
    setV2Route(parseRoute(back));
  };

  // "← Back" in the widget view (and closing the last tab). In v2 the route has to
  // change in the SAME update as the widget view closing: when it changed one
  // render later (in the effect above), the room page behind the view mounted
  // with the old /r/<room>/<widget> route, auto-opened that widget again and put
  // the URL back, so Back seemed to do nothing.
  const leaveWidgetView = () => {
    if (v2) leaveWidgetRoute();
    setActiveWidgetKey(null);
  };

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
        // Validate BEFORE any side effect (a bad link must not create a room):
        // https-only, and never our own origin (the iframe runs with
        // allow-same-origin — a same-origin widget could read session tokens).
        const problem = widgetUrlProblem(rawUrl.trim());
        if (problem) throw new Error(problem);
        // A bare hosted-bundle URL (deep-link/quick-load) gets the toolkit's
        // parameter template appended, matching Apps-tab installs — otherwise the
        // resolved iframe URL lacks the matrix_* params and the widget rejects it.
        const templatedUrl = ensureWidgetTemplate(rawUrl.trim());
        // A deep link to a room we were only invited to (or have not joined) has to
        // join first: reading its widgets and syncing it both need membership.
        if (roomId?.trim()) await joinRoom(sessionInfo, roomId.trim());
        const target = roomId?.trim() || (await createRoom(sessionInfo, "Widget"));
        // Reuse an already-installed widget with the SAME url — the address bar
        // doubles as the deep-link now, so reloading/sharing it must reopen the
        // existing widget, not stack a duplicate state event per visit.
        let w = (await fetchRoomWidgets(sessionInfo, target)).find(
          (x) => x.rawUrl === templatedUrl,
        );
        if (!w) {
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
          // addWidgetToRoom returns the widget it wrote — no state re-fetch.
          w = await addWidgetToRoom(sessionInfo, target, app, templatedUrl);
        }
        if (w) await openWidget(target, w);
        setTab("rooms");
      } catch (e) {
        surfaceError(e);
      } finally {
        setQuickBusy(false);
      }
    },
    [client, sessionInfo, openWidget, surfaceError],
  );

  // A pending deep-link widget is CONFIRMED by the user before anything runs:
  // loadWidgetByUrl writes to the account (creates a room, installs a widget
  // state event), and a bare link click must not be able to do that silently.
  const confirmPendingWidget = useCallback(() => {
    if (!pendingWidget || !client || !sessionInfo) return;
    const dl = pendingWidget;
    setPendingWidget(null);
    void loadWidgetByUrl(dl.url, dl.roomId);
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

  useEffect(() => {
    if (!restoring) {
      setRestoreSlow(false);
      return;
    }
    const t = setTimeout(() => setRestoreSlow(true), 15_000);
    return () => clearTimeout(t);
  }, [restoring]);

  const bindingsLabel =
    bindings === "loading" ? "checking…" : bindings === "ready" ? "ready" : "not built yet (Step 1)";

  // OIDC callback popup: it already posted its URL to the opener and is closing —
  // render a minimal placeholder instead of the full app.
  if (oidcPopup) {
    return (
      <main className="mc-app">
        <p className="mc-muted">Signing you in…</p>
      </main>
    );
  }

  // Another tab is the active Marcade tab (see tabLock.ts) — running a second
  // client here would race token refreshes and sign both tabs out.
  if (tabLockState === "blocked") {
    return (
      <main className="mc-app">
        <div className="mc-card mc-login" data-testid="tablock-blocked">
          <h2>Marcade is open in another tab</h2>
          <p className="mc-muted">
            Only one tab can run Marcade at a time — a second one would sign the
            other out mid-session. Close this tab, or take the session over here.
          </p>
          <button
            type="button"
            className="mc-btn"
            data-testid="tablock-takeover"
            disabled={takingOver}
            onClick={() => {
              if (takingOver) return;
              setTakingOver(true);
              // Entering "active" re-runs the restore effect; raise `restoring`
              // FIRST so the interactive login card can't flash (and be clicked
              // — a QR login mid-restore wipes stores under the live client)
              // while restorePersistedSession is in flight.
              if (hasPersistedSession()) setRestoring(true);
              void stealTabLock(() => window.location.reload()).then((r) => {
                if (r.state !== "blocked") setTabLockState("active");
              });
            }}
          >
            {takingOver ? "Taking over…" : "Use Marcade in this tab"}
          </button>
        </div>
      </main>
    );
  }

  const cryptoDialogs = (
    <>
    {recoveryOpen && client && !verifyOpen && (
      <RecoveryDialog
        client={client}
        onVerified={() => {
          clearRecoveryDismissed();
          setRecoveryOpen(false);
          setShowRecovery(false);
        }}
        onSkip={() => setRecoveryOpen(false)}
        onVerifyDevice={
          verifySvc
            ? () => {
                setRecoveryOpen(false);
                setVerifyOpen(true);
              }
            : undefined
        }
      />
    )}

    {verifyOpen && verifySvc && (
      <VerifyDeviceDialog
        // Remount per attempt so the dialog's one-shot start logic reruns.
        key={incomingVerify?.flowId ?? "outgoing"}
        service={verifySvc}
        incoming={incomingVerify ?? undefined}
        onDone={() => {
          clearRecoveryDismissed();
          setVerifyOpen(false);
          setIncomingVerify(null);
          setShowRecovery(false);
        }}
        onClose={() => {
          setVerifyOpen(false);
          setIncomingVerify(null);
        }}
        onUseRecoveryKey={() => {
          setVerifyOpen(false);
          setIncomingVerify(null);
          setRecoveryOpen(true);
        }}
      />
    )}
    </>
  );

  // ADR 0012: no session → the sign-in flow IS the page. Nothing in the
  // workspace is usable without a Matrix session, so tabs and cards only
  // appear once a client exists.
  if (!client) {
    if (restoring) {
      return (
        <main className="mc-app mc-signin">
          <div className="mc-signin-body">
            <div className="mc-card mc-login" data-testid="restoring">
              <p className="mc-muted">Restoring your session…</p>
              {restoreSlow && (
                <div className="v2-restore-slow" data-testid="restore-slow">
                  <p className="mc-muted">
                    This takes longer than usual
                    {bindings !== "ready" ? " (still loading the Matrix engine)" : tabLockState !== "active" ? " (checking other tabs)" : " (opening your local data)"}
                    . If Marcade is open in another tab, close it there.
                  </p>
                  <button type="button" className="mc-btn mc-btn-primary" onClick={() => window.location.reload()}>
                    Retry
                  </button>
                  <button
                    type="button"
                    className="mc-btn mc-btn-secondary"
                    onClick={() => {
                      clearPersistedSession();
                      window.location.reload();
                    }}
                  >
                    Sign in again
                  </button>
                </div>
              )}
            </div>
          </div>
        </main>
      );
    }
    return (
      <>
        <SignInScreen
          bindings={bindings}
          bindingsLabel={bindingsLabel}
          method={signInMethod}
          busy={loggingIn}
          error={error}
          homeserver={{
            value: homeserverInput,
            placeholder: HOMESERVER_PLACEHOLDER,
            onChange: (v) => {
              setHomeserverInput(v);
              setHsStatus(null);
            },
            onBlur: () => {
              if (homeserverInput.trim()) void resolveHomeserver().catch(() => {});
            },
            status: hsStatus,
            resolved: loginHomeserver,
            disabled: loggingIn && signInMethod === "sso",
          }}
          qr={{
            phase,
            image: qrImage,
            checkCode: {
              visible: Boolean(submitCode) && codeStatus !== "sent",
              value: codeInput,
              onChange: (v) => setCodeInput(v.replace(/\D/g, "").slice(0, 2)),
              onSubmit: () => void handleSubmitCode(),
              status: codeStatus,
              inputRef: codeInputRef,
            },
            sent: codeStatus === "sent",
            userCode,
          }}
          qrShowHomeserver={qrShowHomeserver}
          onChooseQr={() => {
            setError("");
            setSignInMethod("qr");
            void login();
          }}
          onChooseSso={() => {
            setError("");
            setSignInMethod("sso");
          }}
          onBack={() => {
            cancelQr();
            setError("");
            setQrShowHomeserver(false);
            setSignInMethod("choose");
          }}
          onToggleQrHomeserver={() => setQrShowHomeserver((v) => !v)}
          onRestartQr={() => {
            setError("");
            setQrShowHomeserver(false);
            if (qrAbortRef.current) {
              cancelQr();
              setQrRestart(true);
            } else {
              void login();
            }
          }}
          onStartSso={() => void loginSso()}
          onHelp={() => setHelpOpen(true)}
          onChooseGuest={
            v2
              ? () => {
                  setError("");
                  setSignInMethod("guest");
                }
              : undefined
          }
          guestView={
            <PlayJoin
              ready={bindings === "ready"}
              busy={loggingIn}
              phase={guestPhase}
              error={error}
              appId={
                v2Route.kind === "widget"
                  ? appIdOfWidget(v2Route.widgetId)
                  : v2Route.kind === "app"
                    ? v2Route.appId
                    : null
              }
              inviter={inviterFromLocation()}
              onPlay={(name) => void loginGuest(name)}
              onSignIn={() => {
                setError("");
                setSignInMethod("choose");
              }}
            />
          }
        />
        {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
      </>
    );
  }

  // Signed in without encryption keys (homeserver/SSO login, or a restored
  // one): the unlock step comes before the workspace.
  if (showRecovery && !isRecoveryDismissed(client?.deviceId?.() ?? "")) {
    return (
      <UnlockScreen
        userId={session}
        canVerifyWithDevice={canVerifyWithDevice && !!verifySvc}
        checking={!!verifySvc && !canVerifyChecked}
        onRecoveryKey={() => setRecoveryOpen(true)}
        onVerifyWithDevice={() => setVerifyOpen(true)}
        onSkip={() => {
          try {
            markRecoveryDismissed(client?.deviceId?.() ?? "");
          } catch {
            /* ignore */
          }
          setShowRecovery(false);
        }}
        onSignOut={() => void logout()}
        error={error}
      >
        {cryptoDialogs}
      </UnlockScreen>
    );
  }

  return (
    <main className="mc-app">
      <header className="mc-topbar">
        <div className="mc-brand mc-brand-sm">
          <span className="mc-logo" aria-hidden="true" />
          <span className="mc-title mc-title-sm">Marcade</span>
        </div>

        {v2 ? (
          <nav className="mc-tabs" aria-label="Sections">
            <button
              type="button"
              className={`mc-tabbtn ${v2Route.kind === "home" && !activeWidgetKey ? "is-active" : ""}`}
              data-testid="v2-nav-home"
              onClick={() => {
                setActiveWidgetKey(null);
                setError("");
                navigateV2({ kind: "home" });
              }}
            >
              Home
            </button>
            <span className="mc-tabbtn" style={{ opacity: 0.6, cursor: "default" }} title="Marcade 2.0 preview">
              2.0 preview
            </span>

          </nav>
        ) : (
          <nav className="mc-tabs" aria-label="Sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`mc-tabbtn ${tab === t.id && !activeWidgetKey ? "is-active" : ""}`}
                data-testid={`tab-${t.id}`}
                onClick={() => {
                  // Navigating leaves the widget view but keeps widgets open (tabs).
                  setActiveWidgetKey(null);
                  setError(""); // stale errors must not leak into the next view
                  setTab(t.id);
                }}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}

        <div className="mc-topbar-right">
          <span className={`mc-dot is-${bindings}`} aria-hidden="true" />
          <span className="mc-bindings" data-testid="bindings-status">
            {bindingsLabel}
          </span>
          <button
            type="button"
            className="mc-iconbtn"
            title="Help"
            aria-label="Help"
            data-testid="help-open"
            onClick={() => setHelpOpen(true)}
          >
            ?
          </button>
          <button
            type="button"
            className="mc-iconbtn"
            title="Settings"
            aria-label="Settings"
            data-testid="settings-open"
            onClick={() => setSettingsOpen(true)}
          >
            ⚙
          </button>
          {session && v2 && isUnkeptGuest(session) ? (
            <AccountChip userId={session} displayName={myName} onSignOut={() => void logout()} />
          ) : (
            session && (
              <span className="mc-user" title={session} data-testid="session-user">
                {myName ?? session}
              </span>
            )
          )}
        </div>
      </header>

      {authExpired && (
        // Dead session (revoked/expired refresh token): a deliberate, explicit
        // re-login prompt — the one thing the old "red error blob" flow never
        // offered. No scrim-click dismiss: the session will not come back.
        <div className="mc-modal-scrim">
          <div
            className="mc-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Session expired"
            data-testid="session-expired"
          >
            <div className="mc-modal-head">
              <h2 className="mc-modal-title">Session expired</h2>
            </div>
            <p className="mc-muted">
              {authExpired.soft
                ? "The server signed this device out. Please sign in again to continue."
                : "Your sign-in is no longer valid — it may have expired after a long offline stretch, or been revoked. Please sign in again."}
            </p>
            <div className="mc-modal-actions">
              <button
                type="button"
                className="mc-btn"
                data-testid="session-expired-relogin"
                onClick={() => {
                  // Token snapshot is already cleared for the hard case; the
                  // reload lands on the login card. The crypto store stays —
                  // QR/SSO login wipe it themselves when they need to.
                  clearPersistedSession();
                  window.location.reload();
                }}
              >
                Sign in again
              </button>
            </div>
          </div>
        </div>
      )}

      {/* The widget view stays MOUNTED while the overview is shown: unmounting
          it tore down every open widget's iframe and driver, so leaving a widget
          (Back, the ← button, a section tab) hung up a running call. */}
      {(openWidgets.length > 0 || opening) && (
        <section className="mc-widget-view" data-testid="widget-host" hidden={!widgetViewShown}>
          <div className="mc-widget-bar">
            <button
              type="button"
              className="mc-btn mc-btn-secondary mc-btn-inline"
              data-testid="widget-close"
              onClick={leaveWidgetView}
            >
              ← {v2 ? "Back" : (TABS.find((t) => t.id === tab)?.label ?? "Rooms")}
            </button>
            <div className="mc-wtabs" role="tablist" aria-label="Open widgets">
              {openWidgets.map((o) => (
                <span key={o.key} className={`mc-wtab ${o.key === activeWidgetKey ? "is-active" : ""}`}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={o.key === activeWidgetKey}
                    className="mc-wtab-btn"
                    title={`${o.name} · ${o.roomName}`}
                    onClick={() => setActiveWidgetKey(o.key)}
                  >
                    {/* Widget icon: avatar → origin favicon → glyph (never breaks layout). */}
                    <WidgetIcon
                      sources={widgetIconSources(o, sessionHomeserver)}
                      authedSrc={o.avatarUrl ? mxcToAuthedThumbnailUrl(o.avatarUrl, sessionHomeserver) : null}
                      getToken={sessionInfo?.getToken}
                      emoji={catalogAppForWidget(o)?.emoji}
                      size={16}
                    />
                    {o.name}
                  </button>
                  <button
                    type="button"
                    className="mc-wtab-x"
                    aria-label={`Close ${o.name}`}
                    title="Close"
                    onClick={() => closeWidgetTab(o.key)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            {v2 && activeOpenWidget && (
              <button
                type="button"
                className="mc-btn mc-btn-secondary mc-btn-inline"
                data-testid="v2-widget-share"
                onClick={() => void inviteToWidget(activeOpenWidget)}
              >
                Invite people
              </button>
            )}
            {activeOpenWidget && (
              <a
                className="mc-widget-link"
                href={`https://matrix.to/#/${encodeURIComponent(activeOpenWidget.roomId)}`}
                target="_blank"
                rel="noreferrer"
                title={`Open this room in a Matrix client (matrix.to) · ${activeOpenWidget.roomId}`}
                data-testid="widget-room-link"
              >
                {activeOpenWidget.roomName || activeOpenWidget.roomId} ↗
              </a>
            )}
            {error && <span className="mc-widget-err">{error}</span>}
          </div>
          <div className="mc-widget-frame">
            {opening && (
              <div className="mc-opening" data-testid="widget-opening">
                <span className="mc-spinner" aria-hidden="true" />
                <div>
                  <div className="mc-opening-title">Opening widget…</div>
                  <div className="mc-opening-phase">{opening.phase}</div>
                </div>
              </div>
            )}
            {openWidgets.map((o) => (
              <div
                key={o.key}
                className="mc-widget-slot"
                style={{ display: o.key === activeWidgetKey && !opening ? "flex" : "none" }}
              >
                <RoomWidget
                  ffi={o.ffi}
                  room={o.room}
                  widgetId={o.widgetId}
                  widgetName={o.name}
                  resolvedUrl={o.url}
                  waitForIframeLoad={o.waitForIframeLoad}
                  rtcTransports={rtcTransports}
                  readRoomState={(type, stateKey) =>
                    sessionInfo
                      ? currentRoomState(sessionInfo, o.roomId, type, stateKey)
                      : Promise.reject(new Error("no session"))
                  }
                />
              </div>
            ))}
          </div>
        </section>
      )}
      {!widgetViewShown && (
      <div className="mc-body">
        {openWidgets.length > 0 && (
          <button
            type="button"
            className="mc-widgets-return"
            data-testid="widgets-return"
            onClick={() => setActiveWidgetKey(openWidgets[openWidgets.length - 1]!.key)}
          >
            🧩 {openWidgets.length} widget{openWidgets.length === 1 ? "" : "s"} open — return
          </button>
        )}

        {client && !v2 && (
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

        {pendingWidget && client && sessionInfo && (
          // A consent prompt, so it renders as a viewport-fixed modal (the old
          // in-flow card scrolled with the document and could sit off-screen on
          // long pages). No scrim-click dismiss: the decision stays explicit.
          <div className="mc-modal-scrim">
            <div
              className="mc-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Load widget from link"
              data-testid="deeplink-confirm"
            >
              <div className="mc-modal-head">
                <h2 className="mc-modal-title">Load this widget?</h2>
              </div>
              <p className="mc-muted">
                This link wants to load the widget{" "}
                <strong>{safeOrigin(pendingWidget.url)}</strong>{" "}
                {pendingWidget.roomId ? (
                  <>
                    into room <code>{pendingWidget.roomId}</code>
                  </>
                ) : (
                  "into a new room"
                )}
                .
              </p>
              <div className="mc-modal-actions">
                <button
                  type="button"
                  className="mc-btn mc-btn-secondary"
                  data-testid="deeplink-dismiss"
                  onClick={() => setPendingWidget(null)}
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  className="mc-btn mc-btn-primary mc-btn-inline"
                  data-testid="deeplink-load"
                  onClick={confirmPendingWidget}
                >
                  Load widget
                </button>
              </div>
            </div>
          </div>
        )}


        {v2 && (
          <V2Workspace
            route={v2Route}
            navigate={(r) => {
              setError("");
              navigateV2(r);
            }}
            session={sessionInfo}
            rooms={rooms}
            roomsLoading={roomsLoading}
            roomsProgress={roomsProgress}
            openWidget={openWidget}
            onAppAdded={handleAppAdded}
            onSignInWithMatrix={() => {
              try {
                sessionStorage.setItem(MATRIX_SIGNIN_KEY, "1");
              } catch {
                /* ignore */
              }
              void logout();
            }}
          />
        )}

        {!v2 && tab === "rooms" && (
          <RoomsTab
            rooms={rooms}
            loading={roomsLoading}
            total={roomsProgress.total}
            loaded={roomsProgress.loaded}
            homeserver={sessionHomeserver}
            getToken={sessionInfo?.getToken}
            onRefresh={refreshRooms}
            onOpen={openWidget}
          />
        )}

        {!v2 && tab === "apps" && <AppsTab session={sessionInfo} rooms={rooms} onAdded={handleAppAdded} />}

        {!v2 && tab === "wishes" && <WishesTab />}

        {error && (
          <pre className="mc-error" data-testid="bindings-error">
            {error}
          </pre>
        )}

        {cryptoDialogs}
      </div>
      )}

      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
      {v2Share && <ShareDialog url={v2Share.url} title={v2Share.title} invite={v2Share.invite} onClose={() => setV2Share(null)} />}
      {saveOffer && session && (
        <SaveAccountDialog
          userId={session}
          displayName={myName}
          reason="offer"
          onClose={() => {
            markSaveOffered(session);
            setSaveOffer(false);
          }}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          session={session}
          deviceId={sessionInfo?.deviceId ?? ""}
          homeserver={sessionHomeserver}
          onOpenRecovery={() => {
            setSettingsOpen(false);
            setRecoveryOpen(true);
          }}
          onOpenVerify={
            canVerifyWithDevice && verifySvc
              ? () => {
                  setSettingsOpen(false);
                  setVerifyOpen(true);
                }
              : undefined
          }
          onSignOut={() => void logout()}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </main>
  );
}
