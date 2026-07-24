#!/bin/bash
# Serve DNS so a phone on the LAN can resolve the local ESS cluster.
# Maps *.ess.localhost -> this host's LAN IP; forwards everything else upstream.
# Needs root (binds :53). Run: sudo ./scripts/phone-dns.sh
set -euo pipefail
HOST_IP="${HOST_IP:-192.0.2.10}"
UPSTREAM="${UPSTREAM:-1.1.1.1}"
echo "dnsmasq: *.ess.localhost -> $HOST_IP, forwarding else -> $UPSTREAM"
echo "Set the phone's Wi-Fi DNS to $HOST_IP. Ctrl-C to stop."
exec dnsmasq -d --address="/ess.localhost/$HOST_IP" \
  --listen-address="$HOST_IP" --bind-interfaces --no-resolv --server="$UPSTREAM"
