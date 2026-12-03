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

stripe_key=$(get_env "STRIPE_SECRET_KEY")
stripe_wh=$(get_env "STRIPE_WEBHOOK_SECRET")
stripe_price=$(get_env "STRIPE_PRICE_ID")
stripe_link=$(get_env "STRIPE_PAYMENT_LINK")
resend_key=$(get_env "RESEND_API_KEY")
tg_token=$(get_env "TELEGRAM_BOT_TOKEN")
tg_chat=$(get_env "TELEGRAM_CHAT_ID")

echo "=== Heartbeat Production & Promo Check ==="
echo "URL: ${BASE_URL}"
echo "GET /api/health           -> HTTP ${health_code} ${health_body}"
echo "GET /                     -> HTTP ${home_code}"
echo "GET /api/billing/checkout -> HTTP ${checkout_code}"
echo "Stripe Secret             -> $([[ -n "$stripe_key" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Stripe Webhook            -> $([[ -n "$stripe_wh" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Stripe Price ID           -> $([[ -n "$stripe_price" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Stripe Payment Link       -> $([[ -n "$stripe_link" ]] && echo "CONFIGURED" || echo "MISSING")"
echo "Resend API Key            -> $([[ -n "$resend_key" ]] && echo "CONFIGURED" || echo "MISSING")"

if [[ "$NOTIFY" -eq 1 && -n "$tg_token" && -n "$tg_chat" ]]; then
  msg="Heartbeat Check (${BASE_URL})
- /api/health: HTTP ${health_code} ${health_body}
- /: HTTP ${home_code}
- /api/billing/checkout: HTTP ${checkout_code}
- Stripe: key=$([[ -n "$stripe_key" ]] && echo OK || echo MISSING), webhook=$([[ -n "$stripe_wh" ]] && echo OK || echo MISSING), price=$([[ -n "$stripe_price" ]] && echo OK || echo MISSING), link=$([[ -n "$stripe_link" ]] && echo OK || echo MISSING)
- Resend: $([[ -n "$resend_key" ]] && echo OK || echo MISSING)"
  curl -fsS -X POST "https://api.telegram.org/bot${tg_token}/sendMessage" \
    -d "chat_id=${tg_chat}" \
    --data-urlencode "text=${msg}" >/dev/null
  echo "Telegram notification sent."
fi
