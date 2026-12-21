#!/usr/bin/env bash
# Roda os testes dos pedidos do CRM num Postgres de teste (nunca no banco em uso).
# Uso: PGHOST=/tmp/pgtest PGPORT=5499 PGUSER=postgres supabase/tests/run_crm_orders_tests.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
P="psql -v ON_ERROR_STOP=1 -q -X"
NEW=supabase/migrations/20261201090000_crm_order_requests.sql
build() { # $1 = banco; $2 = aplicar a migration nova (1/0)
 $P -c "drop database if exists $1" >/dev/null 2>&1
 $P -c "create database $1" >/dev/null
 $P -d "$1" -f supabase/tests/00_supabase_shim.sql >/dev/null
 for f in 202609050001_create_app_state 202610060001_create_public_catalog 20261007233000_crm_read_feed \
  20261008110000_app_state_cas 20261008113000_crm_conditional_feed; do
  $P -d "$1" -f supabase/migrations/$f.sql >/dev/null 2>&1
 done
 $P -d "$1" -f supabase/tests/01_live_triggers.sql >/dev/null
 for f in 20261009183838_shared_state_cas_compatibility 20261011035438_fabio_catalog_cas \
  20261011060418_r1_feed_current_authorization 20261118120000_catalog_bottle_prices; do
  $P -d "$1" -f supabase/migrations/$f.sql >/dev/null 2>&1
 done
 if [ "$2" = 1 ]; then $P -d "$1" -f "$NEW" >/dev/null 2>&1; fi
 $P -d "$1" -f supabase/tests/crm_orders_fixture.sql >/dev/null
}
build daf_crm_before 0
build daf_crm_after 1
python3 supabase/tests/crm_feed_compat.py daf_crm_before daf_crm_after
$P -d daf_crm_after -f supabase/tests/crm_orders_tests.sql
bash supabase/tests/crm_orders_concurrency.sh daf_crm_after
bash supabase/tests/crm_tracking_feed.sh daf_crm_after
echo "TODOS OS TESTES PASSARAM"
