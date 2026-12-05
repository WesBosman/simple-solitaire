#!/usr/bin/env bash
# Put the latest main live on simplesolitaire.app. Run it on the VPS:
#
#   deploy          (with the alias below in ~/.bashrc)
#
# One-time setup on the VPS:
#   echo "alias deploy='bash /var/www/simple-solitaire/scripts/deploy.sh'" >> ~/.bashrc
#   source ~/.bashrc
#
# The repo on the VPS belongs to root, so git runs with sudo; it asks for
# your password once.
set -euo pipefail

APP_DIR=/var/www/simple-solitaire
SERVICE="${SOLITAIRE_SERVICE:-simplesolitaire}"
PORT="${PORT:-3000}"

if ! systemctl cat "$SERVICE" >/dev/null 2>&1; then
  echo "✗ There's no systemd service called '$SERVICE'. These look like candidates:"
  systemctl list-units --type=service --all --no-pager | grep -iE 'solitaire|bun|node' || echo "  (none found)"
  echo "Set the right one with:  export SOLITAIRE_SERVICE=<name>   (add it to ~/.bashrc)"
  exit 1
fi

cd "$APP_DIR"
before=$(sudo git rev-parse HEAD)
echo "▸ Pulling main…"
sudo git pull --ff-only origin main
after=$(sudo git rev-parse HEAD)

if [ "$before" = "$after" ]; then
  echo "  Already up to date."
else
  sudo git --no-pager log --oneline "$before..$after"
  # Only install packages when the dependencies changed.
  if sudo git diff --name-only "$before" "$after" | grep -qE '^(package\.json|bun\.lockb)$'; then
    echo "▸ Dependencies changed, installing…"
    sudo ~/.bun/bin/bun install --production
  fi
fi

echo "▸ Restarting $SERVICE…"
sudo systemctl restart "$SERVICE"
sleep 2
if ! systemctl is-active --quiet "$SERVICE"; then
  echo "✗ $SERVICE didn't start. Its last log lines:"
  sudo journalctl -u "$SERVICE" -n 20 --no-pager
  exit 1
fi

code=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/" || true)
if [ "$code" = "200" ]; then
  echo "✓ Live: the server answers on port $PORT."
else
  echo "⚠ $SERVICE is running, but http://localhost:$PORT/ answered '$code'. Check the port or the logs."
fi
