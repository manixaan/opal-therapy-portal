#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
#  Offline Opal Assist — switch on or off, December 2026.
#
#  Two settings: OPA_OFFLINE_ENABLED (the offline AI) and
#  OPA_OFFLINE_CHATS_ENABLED (saved chats on a Mac, opened with a PIN).
#
#    bash deploy/offline-assist-switch.sh check
#    bash deploy/offline-assist-switch.sh on  prod      (or staging)
#    bash deploy/offline-assist-switch.sh off prod      (or staging)
#
#  "on" refuses until the release holding the offline work is live there.
#  "off" reaches each Mac at its next online check. A Mac that stays offline
#  can keep going for up to 7 days. Each change restarts the app.
#
#  Prereq: `az login` as the subscription owner.
# ═══════════════════════════════════════════════════════════════════════════
set -euo pipefail

usage() { echo "Usage: bash deploy/offline-assist-switch.sh check | on|off staging|prod"; exit 2; }
policy() { curl -s --max-time 20 "https://opal-portal-$1.azurewebsites.net/api/opa/offline-policy" || true; }
released() { case "$(policy "$1")" in *'"opal-portal"'*) return 0 ;; *) return 1 ;; esac; }

case "${1:-}" in
check)
  for e in staging prod; do
    if released "$e"; then echo "$e: $(policy "$e")"; else echo "$e: offline work not live yet, or the portal did not answer"; fi
  done
  exit 0 ;;
on) VALUE=true ;;
off) VALUE=false ;;
*) usage ;;
esac
case "${2:-}" in staging|prod) ENVIRONMENT=$2 ;; *) usage ;; esac
APP="opal-portal-$ENVIRONMENT"; RG="$APP-rg"

if [ "$VALUE" = true ] && ! released "$ENVIRONMENT"; then
  echo "✗ $APP does not have the offline work yet, or did not answer. Nothing was changed."; exit 1
fi

az webapp config appsettings set -g "$RG" -n "$APP" -o none --settings OPA_OFFLINE_ENABLED=$VALUE OPA_OFFLINE_CHATS_ENABLED=$VALUE
az webapp restart -g "$RG" -n "$APP"
echo "✓ $APP: both offline settings are $VALUE. Restarting; waiting for it to answer."
for _ in $(seq 1 40); do
  sleep 6
  case "$(policy "$ENVIRONMENT")" in *"\"offlineAssist\":$VALUE"*) echo "✓ The portal confirms it."; exit 0 ;; esac
done
echo "! Settings saved, but the portal has not confirmed them after 4 minutes. Run: bash deploy/offline-assist-switch.sh check"
exit 1
