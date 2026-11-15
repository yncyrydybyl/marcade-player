/**
 * Help dialog — a compact in-app guide: what Marcade is, how to open apps,
 * deep-links, permissions, and E2EE recovery. Static content, no network.
 */
import { BUILD, buildLabel } from "../buildInfo";

export function HelpDialog(props: { onClose: () => void }) {
  return (
    <div className="mc-modal-scrim" onClick={props.onClose}>
      <div
        className="mc-modal mc-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label="Help"
        data-testid="help-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mc-modal-head">
          <span className="mc-app-emoji" aria-hidden="true">
            💡
          </span>
          <div>
            <h3 className="mc-modal-title">How Marcade works</h3>
            <p className="mc-tab-sub">A player for collaborative Matrix widgets.</p>
          </div>
        </div>

        <div className="mc-help-body">
          <section>
            <h4>Open an app</h4>
            <p>
              Pick an app in the <strong>Apps</strong> tab and add it to a room (new or
              existing), or open an existing widget from the <strong>Rooms</strong> tab.
              Several widgets can be open at once — switch between them with the tabs at
              the top of the widget view.
            </p>
          </section>
          <section>
            <h4>Share what you see</h4>
            <p>
              While a widget is open, the address bar is the deep-link: copy the URL
              (<code>?widget=…&room=…</code>) and anyone signed in lands in exactly that
              widget and room. The <code>↗</code> link in the widget bar opens the room in
              a regular Matrix client via matrix.to.
            </p>
          </section>
          <section>
            <h4>Permissions</h4>
            <p>
              The first time a widget starts it asks for capabilities (read/send events in
              the room). Grant only what you trust — decisions are remembered per widget
              and can be reset in Settings.
            </p>
          </section>
          <section>
            <h4>Encrypted rooms</h4>
            <p>
              After an SSO sign-in this device can’t read encrypted rooms yet. Enter your
              recovery key (Settings → “Verify with recovery key”) to unlock E2EE; QR
              sign-in transfers the keys automatically.
            </p>
          </section>
          <section>
            <h4>Slow room list?</h4>
            <p>
              On large accounts the first room scan can take a while — the server computes
              a snapshot of every joined room. You can keep using Apps and deep-links
              meanwhile; the list fills in when the scan finishes.
            </p>
          </section>
        </div>

        <div className="mc-modal-actions">
          <span className="mc-muted mc-build" data-testid="build-info" title={BUILD.commit}>
            {buildLabel(BUILD)}
          </span>
          <button type="button" className="mc-btn mc-btn-primary mc-btn-inline" onClick={props.onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
