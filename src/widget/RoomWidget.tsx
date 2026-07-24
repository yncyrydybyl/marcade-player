/**
 * Renders a widget in an iframe and runs the clean-room pump against a synced
 * room (ADR 0004/0006/0009). Mirrors aurora's iframe sandbox flags (reference
 * only) but the pump wiring is our own (src/widget/driver.ts).
 */
import { useEffect, useRef } from "react";
import type { Ffi, RoomInterface } from "../matrix/ffi";
import { runWidgetPump } from "./driver";

const SANDBOX =
  "allow-forms allow-popups allow-popups-to-escape-sandbox " +
  "allow-same-origin allow-scripts allow-presentation allow-downloads";

export function RoomWidget(props: {
  ffi: Ffi;
  room: RoomInterface;
  widgetId: string;
  resolvedUrl: string;
}) {
  const ref = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const dispose = runWidgetPump({
      ffi: props.ffi,
      room: props.room,
      widgetId: props.widgetId,
      resolvedUrl: props.resolvedUrl,
      // true ⇒ the driver waits for the widget's content_loaded before sending
      // capabilities, so it never arrives before the widget is listening. The
      // widget sends content_loaded explicitly (widget-test/widget.ts).
      initAfterContentLoad: true,
      iframe: ref.current,
      mode: "strict",
      onTraffic: (dir, msg) => {
        const action = (msg as { action?: string })?.action ?? "";
        // eslint-disable-next-line no-console
        console.log(`[pump] ${dir} ${action}`, JSON.stringify(msg).slice(0, 200));
      },
    });
    return dispose;
  }, [props.ffi, props.room, props.widgetId, props.resolvedUrl]);

  return (
    <iframe
      ref={ref}
      data-widget-id={props.widgetId}
      data-testid="widget-frame"
      title={props.widgetId}
      sandbox={SANDBOX}
      src={props.resolvedUrl}
      style={{ width: "100%", height: 400, border: "1px solid #ccc" }}
    />
  );
}
