#!/bin/bash
# Scaffolding for the NeoBoard 2-user collaboration integration test (issue #5 / #2).
#
# Logs in two local test users, creates a shared room, installs the NeoBoard widget,
# and writes a per-user `?restore` fragment (roomId + widgetUrl) to $OUT_DIR so a
# Playwright spec can restore each session and open the widget. Never prints tokens.
#
# Prereqs:
#   - Local ESS cluster on https://synapse.ess.test with users marcade / marcade2
#     (password == username).
#   - NeoBoard served (correct MIME matters — use vite preview, not http-server):
#       cd ~/projects/marcade/marcade-store/matrix-widgets/matrix-neoboard/matrix-neoboard-widget
#       yarn vite build && yarn vite preview --port 5283 --outDir build
#   - Marcade served as a PRODUCTION build (StrictMode doesn't double-invoke there):
#       yarn vite build && yarn vite preview --port 4173
#     then point the spec at it: MARCADE_BASE=http://localhost:4173
#
# Usage: NEOBOARD=http://localhost:5283 OUT_DIR=./e2e/.tmp ./scripts/neoboard-e2e-setup.sh
set -euo pipefail
HS="${HS:-https://synapse.ess.test}"
NEOBOARD="${NEOBOARD:-http://localhost:5283}"
OUT_DIR="${OUT_DIR:-$(mktemp -d)}"
mkdir -p "$OUT_DIR"

enc(){ python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$1"; }
login(){
  curl -sk -X POST "$HS/_matrix/client/v3/login" -H "Content-Type: application/json" \
    -d "{\"type\":\"m.login.password\",\"identifier\":{\"type\":\"m.id.user\",\"user\":\"$1\"},\"password\":\"$1\"}" \
    | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['access_token'],d['user_id'],d['device_id'])"
}

read -r T1 U1 D1 < <(login marcade)
read -r T2 U2 D2 < <(login marcade2)

ROOM=$(curl -sk -X POST "$HS/_matrix/client/v3/createRoom" -H "Authorization: Bearer $T1" -H "Content-Type: application/json" \
  -d "{\"name\":\"NeoBoard Collab Test\",\"preset\":\"private_chat\",\"invite\":[\"$U2\"]}" \
  | python3 -c "import sys,json;print(json.load(sys.stdin)['room_id'])")
curl -sk -o /dev/null -X POST "$HS/_matrix/client/v3/rooms/$(enc "$ROOM")/join" -H "Authorization: Bearer $T2"

# Element-style widget URL ($-placeholders resolved by Marcade's template.ts).
WURL="$NEOBOARD/?theme=\$org.matrix.msc2873.client_theme&matrix_user_id=\$matrix_user_id&matrix_display_name=\$matrix_display_name&matrix_avatar_url=\$matrix_avatar_url&matrix_room_id=\$matrix_room_id&matrix_client_id=\$org.matrix.msc2873.client_id&matrix_client_language=\$org.matrix.msc2873.client_language&matrix_device_id=\$org.matrix.msc3819.matrix_device_id&matrix_base_url=\$org.matrix.msc4039.matrix_base_url&widgetId=\$matrix_widget_id"
curl -sk -o /dev/null -X PUT \
  "$HS/_matrix/client/v3/rooms/$(enc "$ROOM")/state/im.vector.modular.widgets/neoboard-collab" \
  -H "Authorization: Bearer $T1" -H "Content-Type: application/json" \
  -d "$(python3 -c "import json,sys;print(json.dumps({'type':'m.custom','url':sys.argv[1],'name':'NeoBoard','creatorUserId':sys.argv[2],'waitForIframeLoad':False,'data':{'title':'NeoBoard'}}))" "$WURL" "$U1")"

for pair in "marcade:$T1:$U1:$D1" "marcade2:$T2:$U2:$D2"; do
  IFS=: read -r name tok uid dev <<<"$pair"
  printf 'restore=1&token=%s&user=%s&device=%s&roomId=%s&widgetUrl=%s&waitForIframeLoad=false' \
    "$(enc "$tok")" "$(enc "$uid")" "$(enc "$dev")" "$(enc "$ROOM")" "$(enc "$WURL")" > "$OUT_DIR/frag-$name.txt"
done
printf '%s' "$ROOM" > "$OUT_DIR/collab-room.txt"
echo "ready: shared room + NeoBoard widget. Restore fragments in $OUT_DIR (frag-marcade.txt, frag-marcade2.txt)."
