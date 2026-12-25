# Startup reports (ADR 0036)

matrix-org/rageshake, namespace `marcade`. Public: `POST https://marcade.app/_rageshake/api/submit`.

    oc apply -n marcade -f deploy/rageshake/rageshake.yaml

Read reports (the listing is not routed):

    oc port-forward -n marcade svc/rageshake 9110 &
    open http://localhost:9110/api/listing/          # one folder per day, one per report
    scripts/rageshakes.sh [days]                     # the latest reports, summarised
