#!/usr/bin/env bash
# Hoodium Faucet — nginx reverse proxy with TLS
#
# Purpose: put the faucet on one HTTPS origin. The frontend container already
# serves the SPA and proxies /api/ to the backend, so this vhost just terminates
# TLS and forwards everything to it. One origin means the browser never makes a
# cross-origin request, which keeps CORS out of the picture entirely.
#
#   Usage (on the VPS, from the repo root):
#     sudo bash scripts/nginx-setup.sh
#
#   It prompts for the domain and email. To skip the prompts:
#     sudo DOMAIN=faucet.hoodium.dev CERT_EMAIL=ops@hoodium.io bash scripts/nginx-setup.sh
#
#   Requirements:
#     - the domain already resolves to this server
#     - ports 80/443 open (sudo ufw allow 'Nginx Full')
#     - the stack running: docker compose up -d
#
# What it does, in order:
#   1. installs and enables nginx + certbot if missing
#   2. writes the reverse-proxy vhost and disables the stock default site
#   3. validates the config, then reloads nginx
#   4. obtains a Let's Encrypt certificate (--redirect adds HTTP->HTTPS)
#
set -euo pipefail

# ---- configuration ----------------------------------------------------------
DOMAIN="${DOMAIN:-}"
CERT_EMAIL="${CERT_EMAIL:-}"

# The frontend container publishes this port. Proxying here (rather than straight
# to the API) means the container's own nginx still handles /api/, so there is
# one code path for both compose and non-compose deployments.
API_UPSTREAM="${API_UPSTREAM:-http://127.0.0.1:8080}"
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

    # The frontend container serves the SPA and proxies /api/ to the API, so one
    # upstream handles everything. Keeping a single origin means the browser
    # never makes a cross-origin request and CORS stays out of the picture.
    location / {
        proxy_pass ${API_UPSTREAM};
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        # The backend reads this for the per-IP claim budget. Without it every
        # user shares this proxy's IP and the budget would throttle everyone.
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade           \$http_upgrade;
        proxy_set_header Connection        "upgrade";

        # Claims sign and broadcast a transaction, so allow more than the default.
        proxy_read_timeout 90s;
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

If that returns 502, nginx cannot reach the frontend container:

  curl -s ${API_UPSTREAM}/api/faucet/health        # from the VPS itself
  docker compose ps
  docker compose logs --tail=30 frontend

Remember to add the origin to the backend allowlist, or the API will refuse
browser requests once CORS applies to a real domain:

  CORS_ORIGINS=https://${DOMAIN}

DONE

DONE
