#!/bin/bash
# Dev helper: log in a test user, create an encrypted room, install the test
# widget, and print a Marcade URL that renders the widget through the driver.
# Requires the two dev servers running (see below). Usage: ./scripts/open-widget.sh [user]
set -euo pipefail
USER="${1:-marcade2}"
HS="https://synapse.ess.localhost"
enc() { python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$1"; }

login=$(curl -sk -X POST "$HS/_matrix/client/v3/login" -H 'Content-Type: application/json' \
  -d "{\"type\":\"m.login.password\",\"identifier\":{\"type\":\"m.id.user\",\"user\":\"$USER\"},\"password\":\"$USER\"}")
TOKEN=$(jq -r .access_token <<<"$login")
USERID=$(jq -r .user_id <<<"$login")
DEV=$(jq -r .device_id <<<"$login")
[ "$TOKEN" = null ] && { echo "login failed: $login" >&2; exit 1; }

ROOM=$(curl -sk -X POST "$HS/_matrix/client/v3/createRoom" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Widget demo","preset":"private_chat","initial_state":[{"type":"m.room.encryption","state_key":"","content":{"algorithm":"m.megolm.v1.aes-sha2"}}]}' \
  | jq -r .room_id)

WURL='http://localhost:5273/#widgetId=$matrix_widget_id'
curl -sk -X PUT "$HS/_matrix/client/v3/rooms/$(enc "$ROOM")/state/m.widget/m1-widget" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"url\":\"$WURL\",\"name\":\"demo\",\"type\":\"m.custom\"}" >/dev/null

frag="restore=1&token=$(enc "$TOKEN")&user=$(enc "$USERID")&device=$(enc "$DEV")&roomId=$(enc "$ROOM")&widgetUrl=$(enc "$WURL")"
echo ""
echo "Open this in a browser that trusts the local ESS CA:"
echo "http://localhost:5173/#$frag"
