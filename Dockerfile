# Marcade — static SPA served by nginx.
#
# The heavy rust->wasm bindings are vendored and bundled by `yarn build` on the
# build host into `dist/` (a ~53 MB `assets/*.wasm` plus hashed JS/CSS). We do
# NOT rebuild wasm in-container; we bake the already-built `dist/` into an
# nginx-unprivileged image and precompress the large assets so the edge can
# serve gzip (~15 MB) instead of the 53 MB raw wasm.
#
# Built on-cluster via BuildConfig (Docker strategy, Binary source):
#   oc start-build marcade --from-dir=<staging> --follow
# where <staging> contains this Dockerfile, nginx/, and a fresh dist/.

FROM docker.io/nginxinc/nginx-unprivileged:1-alpine

# Serve on 8080 (nginx-unprivileged default) — OpenShift restricted-v2 SCC runs
# the container as a random non-root UID, so no privileged :80 bind.
USER root

# App shell + hashed build assets.
COPY dist/ /usr/share/nginx/html/

# Server config (wasm MIME, gzip_static precompression, immutable asset cache,
# SPA fallback, /healthz).
COPY nginx/default.conf /etc/nginx/conf.d/default.conf

# Precompress the wasm/js/css with BOTH brotli and gzip so nginx can content-
# negotiate a `.br`/`.gz` sibling (see default.conf). The ~33 MiB optimized wasm
# drops to ~8 MiB brotli / ~11 MiB gzip on the wire. Originals are kept (-k) as
# the identity fallback. Then normalise ownership to group 0 so the arbitrary-UID
# restricted-v2 SCC user can read everything.
RUN apk add --no-cache brotli \
 && find /usr/share/nginx/html/assets -type f \
      \( -name '*.wasm' -o -name '*.js' -o -name '*.css' \) \
      -exec gzip -9 -k -f {} \; \
      -exec brotli -k -f -q 11 {} \; \
 && chgrp -R 0 /usr/share/nginx/html \
 && chmod -R g=u /usr/share/nginx/html

# Drop back to the non-root default UID for local runs; on OpenShift the SCC
# overrides this with an assigned UID (still in group 0).
USER 101

EXPOSE 8080

STOPSIGNAL SIGQUIT
