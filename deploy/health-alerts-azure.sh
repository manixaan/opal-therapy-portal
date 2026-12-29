#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
#  HEALTH ALERTS in Azure — run by the owner, after `az login`.
#
#    bash deploy/health-alerts-azure.sh staging you@example.com check   # look only
#    bash deploy/health-alerts-azure.sh staging you@example.com apply
#    bash deploy/health-alerts-azure.sh prod    you@example.com apply
#
#  Covers what the portal cannot report about itself: that it, or its database,
#  is down or running out of room. Also sets HEALTH_ALERT_EMAIL, which turns on
#  the portal's own emails (backend/health-alerts.js) — that RESTARTS the app,
#  so run `apply` outside working hours. Safe to run again. Prints no secrets.
#  Written without access to Azure: run `check`, then staging, before prod.
# ═══════════════════════════════════════════════════════════════════════════
set -euo pipefail
ENVIRONMENT="${1:-}"; EMAIL="${2:-}"; MODE="${3:-check}"
case "$ENVIRONMENT" in staging|prod) ;; *) echo "First word must be staging or prod"; exit 2;; esac
[[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo "Second word must be the email address that gets the alerts"; exit 2; }
case "$MODE" in check|apply) ;; *) echo "Third word must be check or apply"; exit 2;; esac

APP="opal-portal-$ENVIRONMENT"; RG="opal-portal-$ENVIRONMENT-rg"; GROUP="opal-$ENVIRONMENT-alerts"
az account show --query '{subscription:name, user:user.name}' -o table
APP_ID=$(az webapp show -g "$RG" -n "$APP" --query id -o tsv)
PG_ID=$(az postgres flexible-server list -g "$RG" --query '[].id' -o tsv)
[ -n "$APP_ID" ] || { echo "Cannot find $APP"; exit 1; }
[ "$(printf '%s\n' "$PG_ID" | grep -c .)" = 1 ] || { echo "Expected exactly one database server in $RG"; exit 1; }

echo; echo "Alert rules now in $RG:"
az monitor metrics alert list -g "$RG" --query '[].{name:name, on:enabled}' -o table
echo "Readiness path: $(az webapp config show -g "$RG" -n "$APP" --query healthCheckPath -o tsv) (should be /ready)"
[ "$MODE" = apply ] || { echo; echo "Nothing changed. Use 'apply' to create the rules."; exit 0; }

GROUP_ID=$(az monitor action-group create -g "$RG" -n "$GROUP" --short-name "opal${ENVIRONMENT:0:5}" --action email owner "$EMAIL" --query id -o tsv)

rule() { # name, resource, condition, window, severity, what it means
  az monitor metrics alert create -g "$RG" -n "$1" --scopes "$2" --condition "$3" --window-size "$4" \
    --evaluation-frequency 1m --severity "$5" --action "$GROUP_ID" --description "$6" -o none
  echo "✓ $1"
}
rule "$APP-not-ready"      "$APP_ID" "avg HealthCheckStatus < 100" 5m  1 "The portal or its database is not answering."
rule "$APP-errors"         "$APP_ID" "total Http5xx > 5"           15m 2 "More than 5 server errors in 15 minutes."
rule "$APP-db-cpu"         "$PG_ID"  "avg cpu_percent > 80"        15m 2 "The database has been busy for 15 minutes."
rule "$APP-db-storage"     "$PG_ID"  "avg storage_percent > 65"    15m 2 "The database is running out of space. It refuses changes at about 84%."
rule "$APP-db-connections" "$PG_ID"  "max active_connections > 30" 5m  2 "The database is close to its connection limit."

az webapp config appsettings set -g "$RG" -n "$APP" --settings HEALTH_ALERT_EMAIL="$EMAIL" -o none
echo "✓ HEALTH_ALERT_EMAIL set; the portal is restarting"
echo
echo "Within about 10 minutes $EMAIL should get:"
echo "  1. from Azure: you have been added to an alert group"
echo "  2. from the portal: health alerts are on"
echo "No email 2 means the portal's own email is not working. Tell Claude."
