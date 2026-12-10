#!/usr/bin/env bash
# Rastreio manual → feed do CRM. Usa a mesma função da tela (src/sales/tracking.ts)
# para montar o estado, grava pelo daf_save_app_state (com a trava de revisão) e
# confere o trackingCode no daf_crm_feed. Rodar só em banco de teste.
# Uso: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/crm_tracking_feed.sh <banco>
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="$1"
A="aaaaaaaa-0000-4000-8000-000000000001"
Q="psql -X -q -t -A -v ON_ERROR_STOP=1 -d $DB"
AS_A="set role authenticated; set request.jwt.claim.sub='$A';"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

READ=$($Q -c "$AS_A select public.daf_crm_issue_token();" | tail -1)

feed_tracking() { # $1 = id da venda
  $Q -c "set role anon; select coalesce(s->>'trackingCode','<null>') from jsonb_array_elements(public.daf_crm_feed('$READ','daf-crm-feed-v2')->'data'->'sales') s where s->>'id'='$1';" | tail -1
}

# Aplica o rastreio na venda 100 com a função da tela e salva com CAS.
save_tracking() { # $1 = texto digitado
  $Q -c "select data from public.app_state where user_id='$A';" > "$TMP/state.json"
  REV=$($Q -c "select revision from public.app_state where user_id='$A';")
  node --input-type=module - "$TMP/state.json" "$1" > "$TMP/next.json" <<'JS'
import fs from "node:fs";
import { normalizeTrackingCode, withTrackingCode } from "./src/sales/tracking.ts";
const [file, typed] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(file, "utf8"));
const parsed = normalizeTrackingCode(typed);
if (!parsed.ok) { console.error(parsed.error); process.exit(3); }
data.sales = data.sales.map((sale) => (sale.id === 100 ? withTrackingCode(sale, parsed.code) : sale));
process.stdout.write(JSON.stringify(data));
JS
  python3 - "$TMP/next.json" "$REV" "$A" > "$TMP/save.sql" <<'PY'
import sys
data = open(sys.argv[1]).read()
assert "$J$" not in data
print(f"set role authenticated; set request.jwt.claim.sub='{sys.argv[3]}';")
print(f"select (public.daf_save_app_state('{sys.argv[2]}', $J${data}$J$::jsonb))->>'revision';")
PY
  $Q -f "$TMP/save.sql" > /dev/null
}

envio_id() {
  $Q -c "select coalesce(s->'mandaBem'->>'envioId','<null>') from public.app_state a, jsonb_array_elements(a.data->'sales') s where a.user_id='$A' and s->>'id'='100';"
}

check() { # $1 = obtido, $2 = esperado, $3 = descrição
  if [ "$1" != "$2" ]; then echo "FALHOU: $3 (esperado '$2', veio '$1')"; exit 1; fi
  echo "ok  - $3"
}

check "$(feed_tracking 100)" "QX123456789BR" "feed devolve o rastreio que já existia"

save_tracking "  qx 9876 5432 1br "
check "$(feed_tracking 100)" "QX987654321BR" "gravação: código digitado com espaço e minúsculas chega normalizado ao feed"

# Venda antiga com envioId (gravado direto no banco de teste): trocar o código preserva o envioId.
$Q -c "update public.app_state set data = jsonb_set(data, '{sales,0,mandaBem,envioId}', '\"555\"') where user_id='$A';" >/dev/null
check "$(envio_id)" "555" "preparação: venda antiga com envioId"
save_tracking "AB-12"
check "$(feed_tracking 100)" "AB-12" "correção: trocar o código atualiza o feed"
check "$(envio_id)" "555" "correção: envioId da venda antiga é preservado"

save_tracking ""
check "$(feed_tracking 100)" "<null>" "vazio remove o rastreio e o feed passa a devolver null"

if save_tracking "QX/123" 2>/dev/null; then echo "FALHOU: código inválido foi aceito"; exit 1; fi
check "$(feed_tracking 100)" "<null>" "validação: código inválido não é gravado"

echo "RASTREIO NO FEED: OK"
