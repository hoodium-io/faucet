#!/usr/bin/env bash
# Hoodium Faucet — nginx reverse proxy with TLS
#
# Purpose: put the faucet on one HTTPS origin. nginx serves the built SPA from
# disk and proxies /api/ to the backend, so the browser only ever talks to one
# host. That removes CORS from the picture entirely: `CORS_ORIGINS` can stay at
# its placeholder because no cross-origin request is ever made.
#
#   Usage (on the VPS, from the repo root):
#     sudo bash scripts/nginx-setup.sh
#
#   To skip the prompts:
#     sudo DOMAIN=faucet.hoodium.dev CERT_EMAIL=ops@hoodium.io bash scripts/nginx-setup.sh
#
#   Requirements:
#     - the domain already resolves to this server
#     - ports 80/443 open (sudo ufw allow 'Nginx Full')
#     - the SPA built: cd frontend && npm run build   (produces frontend/dist)
#     - the backend running and reachable at API_UPSTREAM
#
# What it does, in order:
#   1. installs and enables nginx + certbot if missing
#   2. writes the vhost (static root + /api proxy) and disables the stock default
#   3. validates the config, then reloads nginx
#   4. obtains a Let's Encrypt certificate (--redirect adds HTTP->HTTPS)
#
set -euo pipefail

# ---- configuration ----------------------------------------------------------
DOMAIN="${DOMAIN:-}"
CERT_EMAIL="${CERT_EMAIL:-}"

# Where the built SPA lives. `frontend/dist` is Vite's default outDir, and
# MANUAL-DEPLOY.md tells you to build in place, so this is the common case.
WEB_ROOT="${WEB_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/frontend/dist}"

# The backend listens on loopback only; nginx is the sole public entry point.
API_UPSTREAM="${API_UPSTREAM:-http://127.0.0.1:3000}"
# -----------------------------------------------------------------------------

if [[ $EUID -ne 0 ]]; then
  echo "error: run with sudo" >&2
  exit 1
fi

if [[ -z "${DOMAIN}" ]]; then
  read -r -p "Domain (e.g. faucet.hoodium.dev): " DOMAIN
fi
if [[ -z "${CERT_EMAIL}" ]]; then
  read -r -p "Email for Let's Encrypt: " CERT_EMAIL
fi

if [[ -z "${DOMAIN}" || -z "${CERT_EMAIL}" ]]; then
  echo "error: both a domain and an email are required" >&2
  exit 1
fi

# Fail before touching nginx rather than serving an empty site behind a valid
# certificate.
if [[ ! -f "${WEB_ROOT}/index.html" ]]; then
  echo "error: no SPA build at ${WEB_ROOT}" >&2
  echo "       run: cd frontend && npm run build" >&2
  echo "       or set WEB_ROOT=/path/to/dist" >&2
  exit 1
fi

SITE="/etc/nginx/sites-available/${DOMAIN}"

if ! getent hosts "${DOMAIN}" >/dev/null; then
  echo "error: ${DOMAIN} does not resolve. Add the DNS record and wait for it" >&2
  echo "       to propagate, then run this script again." >&2
  exit 1
fi

echo "==> installing nginx and certbot if missing"
if ! command -v nginx >/dev/null; then
  apt update
  apt install -y nginx
fi
# The apt package enables nginx on boot; assert it, because a manually stopped
# nginx stays stopped across reboot otherwise.
systemctl enable nginx
systemctl start nginx

if ! command -v certbot >/dev/null; then
  apt install -y certbot python3-certbot-nginx
fi

echo "==> writing ${SITE}"
cat > "${SITE}" <<CONF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    root ${WEB_ROOT};
    index index.html;

    # The API is same-origin from the browser's point of view, so no CORS.
    location /api/ {
        proxy_pass ${API_UPSTREAM}/api/;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        # The backend reads this for the per-IP claim budget. Without it every
        # user shares the proxy's IP and the budget would throttle everyone.
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        proxy_read_timeout 60s;
    }

    # Vite emits content-hashed filenames, so these can be cached forever.
    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files \$uri =404;
    }

    # index.html must never be cached, or a deploy leaves clients on stale
    # asset hashes that no longer exist.
    location = /index.html {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    # SPA fallback. The app routes with hash fragments, but this keeps deep
    # links and any future path-based route working.
    location / {
        try_files \$uri \$uri/ /index.html;
    }
}
CONF

echo "==> enabling site"
ln -sf "${SITE}" "/etc/nginx/sites-enabled/${DOMAIN}"

# The stock default site also listens on 80 and would win for unmatched Host headers.
if [[ -L /etc/nginx/sites-enabled/default ]]; then
  echo "    disabling /etc/nginx/sites-enabled/default"
  rm -f /etc/nginx/sites-enabled/default
fi

echo "==> testing nginx config"
nginx -t

echo "==> reloading nginx"
systemctl reload nginx

echo "==> requesting certificate for ${DOMAIN}"
certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos -m "${CERT_EMAIL}" --redirect

cat <<DONE

Done.

  Faucet:      https://${DOMAIN}/
  Admin:       https://${DOMAIN}/#/admin
  Health:      https://${DOMAIN}/api/faucet/health

Check the stack is serving:

  systemctl status nginx
  curl -s https://${DOMAIN}/api/faucet/health

If that returns 502, nginx cannot reach the API. Check the backend:

  curl -s ${API_UPSTREAM}/api/faucet/health        # from the VPS itself
  docker compose ps                               # if running under compose
  docker compose logs --tail=30 backend-api

DONE
