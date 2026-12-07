#!/bin/bash
# Install the host nginx + Let's Encrypt setup for claubridge.online (idempotent).
# Run on the server from the repository root:  sudo deploy/setup-host-nginx.sh you@example.com
# Requires: DNS A records for claubridge.online and www.claubridge.online pointing at this server,
# ports 80/443 open, and the app's web container listening on 127.0.0.1:8080.
set -euo pipefail
DOMAIN=claubridge.online
EMAIL="${1:?usage: setup-host-nginx.sh <email for certificate expiry notices>}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LIVE=/etc/letsencrypt/live/$DOMAIN

mkdir -p /var/www/certbot
# The access snippet starts restricted (password gate); scripts/site-access.sh switches it.
[ -f /etc/nginx/snippets/claubridge-access.conf ] || "$REPO/scripts/site-access.sh" restricted --no-reload

if [ ! -f "$LIVE/fullchain.pem" ]; then
  # Phase 1: HTTP only, to answer the ACME challenge.
  cat > /etc/nginx/sites-available/claubridge <<CONF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 444; }
}
CONF
  ln -sf /etc/nginx/sites-available/claubridge /etc/nginx/sites-enabled/claubridge
  rm -f /etc/nginx/sites-enabled/default
  nginx -t && systemctl enable --now nginx && systemctl reload nginx
  certbot certonly --webroot -w /var/www/certbot -d "$DOMAIN" -d "www.$DOMAIN" \
    --email "$EMAIL" --agree-tos --no-eff-email --non-interactive
fi

cat > /etc/nginx/snippets/claubridge-tls.conf <<CONF
ssl_certificate $LIVE/fullchain.pem;
ssl_certificate_key $LIVE/privkey.pem;
ssl_protocols TLSv1.2 TLSv1.3;
ssl_prefer_server_ciphers off;
ssl_session_cache shared:SSL:10m;
ssl_session_timeout 1d;
ssl_session_tickets off;
CONF
# ssl_reject_handshake still needs a certificate configured somewhere in the server block set.
install -m 644 "$REPO/deploy/nginx/claubridge.conf" /etc/nginx/sites-available/claubridge
sed -i "s#ssl_reject_handshake on;#ssl_reject_handshake on;\n    include /etc/nginx/snippets/claubridge-tls.conf;#" /etc/nginx/sites-available/claubridge
ln -sf /etc/nginx/sites-available/claubridge /etc/nginx/sites-enabled/claubridge
rm -f /etc/nginx/sites-enabled/default

# Reload nginx whenever certbot renews the certificate.
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
systemctl enable --now certbot.timer >/dev/null 2>&1 || true

nginx -t && systemctl enable nginx >/dev/null && systemctl reload nginx
echo "host nginx configured for https://$DOMAIN"
