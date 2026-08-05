// Runtime configuration override for Marcade, loaded before the app bundle.
//
// This file ships with a safe default (none), so the build-time default applies.
// To retarget the homeserver at runtime WITHOUT rebuilding the image, override
// this file via a ConfigMap mounted at /usr/share/nginx/html/config.js, e.g.:
//
//   window.MARCADE_HOMESERVER = "https://matrix.datanauten.de";
