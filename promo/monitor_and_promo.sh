#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${HEARTBEAT_PUBLIC_URL:-https://heartbeat-web-production.up.railway.app}"
ENV_FILE="/home/tom/Documents/projets/heartbeat/.env"
NOTIFY=0

if [[ "${1:-}" == "--notify" ]]; then
  NOTIFY=1
fi

health_code=$(curl -s -o /tmp/hb_health.json -w "%{http_code}" "${BASE_URL}/api/health" || echo "000")
home_code=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/" || echo "000")
checkout_code=$(curl -s -o /dev/null -w "%{http_code}" "${BASE_URL}/api/billing/checkout" || echo "000")
health_body=$(cat /tmp/hb_health.json 2>/dev/null || echo "")

get_env() {
  local key="$1"
  grep -E "^${key}=" "$ENV_FILE" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true
}

polar_token=$(get_env "POLAR_ACCESS_TOKEN")
polar_wh=$(get_env "POLAR_WEBHOOK_SECRET")
polar_product=$(get_env "POLAR_PRODUCT_ID")
polar_link=$(get_env "POLAR_CHECKOUT_LINK")
resend_key=$(get_env "RESEND_API_KEY")
tg_token=$(get_env "TELEGRAM_BOT_TOKEN")
tg_chat=$(get_env "TELEGRAM_CHAT_ID")

echo "=== Heartbeat Production & Promo Check ==="
echo "URL: ${BASE_URL}"
echo "GET /api/health           -> HTTP ${health_code} ${health_body}"
echo "GET /                     -> HTTP ${home_code}"
echo "GET /api/billing/checkout -> HTTP ${checkout_code}"
echo "Polar Access Token        -> $([[ -n "$polar_token" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Polar Webhook Secret      -> $([[ -n "$polar_wh" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Polar Product ID          -> $([[ -n "$polar_product" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Polar Checkout Link       -> $([[ -n "$polar_link" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Resend API Key            -> $([[ -n "$resend_key" ]] && echo "CONFIGURED" || echo "MISSING")"

if [[ "$NOTIFY" -eq 1 && -n "$tg_token" && -n "$tg_chat" ]]; then
  msg="Heartbeat Check (${BASE_URL})
- /api/health: HTTP ${health_code} ${health_body}
- /: HTTP ${home_code}
- /api/billing/checkout: HTTP ${checkout_code}
- Polar: token=$([[ -n "$polar_token" ]] && echo OK || echo MISSING), webhook=$([[ -n "$polar_wh" ]] && echo OK || echo MISSING), product=$([[ -n "$polar_product" ]] && echo OK || echo MISSING), link=$([[ -n "$polar_link" ]] && echo OK || echo MISSING)
- Resend: $([[ -n "$resend_key" ]] && echo OK || echo MISSING)"
  curl -fsS -X POST "https://api.telegram.org/bot${tg_token}/sendMessage" \
    -d "chat_id=${tg_chat}" \
    --data-urlencode "text=${msg}" >/dev/null
  echo "Telegram notification sent."
fi
