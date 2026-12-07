#!/bin/bash
# Switch public access to https://claubridge.online on the host nginx.
#   sudo scripts/site-access.sh restricted   # password gate + noindex (pre-launch; default)
#   sudo scripts/site-access.sh public       # official launch: open to everyone
#   sudo scripts/site-access.sh status
# Gate credentials are generated once and stored only in /etc/nginx/claubridge-gate-credentials.txt (0600).
set -euo pipefail
SNIP=/etc/nginx/snippets/claubridge-access.conf
HTP=/etc/nginx/claubridge.htpasswd
CRED=/etc/nginx/claubridge-gate-credentials.txt
reload=1; [ "${2:-}" = "--no-reload" ] && reload=0
case "${1:-status}" in
  restricted)
    if [ ! -f "$HTP" ]; then
      umask 077
      pw="$(python3 -c "import secrets,string;a=string.ascii_letters+string.digits;print(''.join(secrets.choice(a) for _ in range(20)))")"
      hash="$(python3 -W ignore -c "import crypt,sys;print(crypt.crypt(sys.argv[1],crypt.mksalt(crypt.METHOD_BLOWFISH)))" "$pw")"
      printf 'preview:%s\n' "$hash" > "$HTP"; chown root:www-data "$HTP"; chmod 640 "$HTP"
      printf 'ClauBridge pre-launch access\nUsername: preview\nPassword: %s\n' "$pw" > "$CRED"; chmod 600 "$CRED"
      unset pw hash
    fi
    printf '# Pre-launch: password gate, not indexed.\nauth_basic "ClauBridge";\nauth_basic_user_file %s;\nadd_header X-Robots-Tag "noindex, nofollow" always;\n' "$HTP" > "$SNIP"
    ;;
  public)
    printf '# Public (launched).\n' > "$SNIP"
    ;;
  status)
    grep -q auth_basic "$SNIP" 2>/dev/null && echo "restricted (password gate)" || echo "public"; exit 0 ;;
  *) echo "usage: $0 restricted|public|status"; exit 1 ;;
esac
if [ "$reload" = 1 ]; then nginx -t && systemctl reload nginx; fi
echo "access: $1"
