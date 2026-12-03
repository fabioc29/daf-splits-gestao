#!/usr/bin/env bash
# 3) Dois pedidos ao mesmo tempo para os últimos 10 ml: um passa, o outro é recusado.
set -euo pipefail
DB="$1"; P="psql -X -q -At -d $DB"
TOKEN=$($P -c "set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',false); select public.daf_crm_issue_order_token();" | tail -1)
# Supremacy tem 10 ml livres neste ponto dos testes.
REQ='{"crmRequestId":"%s","client":{"externalId":"aaaa1111-1111-4111-8111-111111111111"},"items":[{"productExternalId":"22222222-2222-4222-8222-222222222222","ml":10,"unitPrice":90}],"total":90}'
submit() { # segura a transação 2 s depois de enviar, para o outro envio chegar no meio
 $P -c "set role anon; begin; select public.daf_crm_submit_order('$TOKEN','$(printf "$REQ" "$1")')->>'status'; select pg_sleep(2); commit;" 2>&1 | grep -v '^$' | head -1
}
submit conc-a > /tmp/conc_a.txt & sleep 0.5; submit conc-b > /tmp/conc_b.txt & wait
A=$(cat /tmp/conc_a.txt); B=$(cat /tmp/conc_b.txt)
PENDING=$($P -c "select count(*) from public.daf_crm_order_requests where crm_request_id in ('conc-a','conc-b') and status='pending'")
echo "envio A: $A | envio B: $B | pendentes: $PENDING"
if [ "$PENDING" = 1 ] && { [[ "$A" == pending && "$B" == *INSUFFICIENT_STOCK* ]] || [[ "$B" == pending && "$A" == *INSUFFICIENT_STOCK* ]]; }; then
 echo "ok  - 3. dois envios simultâneos para os últimos 10 ml: um passa, o outro recebe INSUFFICIENT_STOCK"
else
 echo "FALHOU: 3. concorrência"; exit 1
fi
$P -c "set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',false); select public.daf_crm_revoke_order_token();" >/dev/null
