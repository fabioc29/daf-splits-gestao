"""Compatibilidade do feed daf-crm-feed-v2: com os mesmos dados, o feed depois da migration traz
exatamente os mesmos campos e valores de antes; só acrescenta campos novos."""
import json, subprocess, sys

ADDED_PRODUCT = {"reservedMl", "availableMl", "prices"}
ADDED_SALE = {"shippingMethod", "trackingCode"}
ADDED_DATA = {"orderRequests"}
ADDED_META = {"stateRevision", "ordersRevision"}
VOLATILE_META = {"exportedAt", "snapshotHash", "revision", "identity"}

def feed(db):
    sql = ("set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',false);"
           "create temp table k as select public.daf_crm_issue_token() t; grant select on k to anon; reset role; set role anon;"
           "select public.daf_crm_feed((select t from k),'daf-crm-feed-v2');")
    out = subprocess.run(["psql", "-X", "-q", "-At", "-d", db, "-c", sql], check=True, capture_output=True, text=True).stdout
    return json.loads(out.strip().splitlines()[-1])

before, after = feed(sys.argv[1]), feed(sys.argv[2])
fails = []
if set(after["data"]) - set(before["data"]) != ADDED_DATA:
    fails.append("data: chaves novas inesperadas")
for kind, added in (("products", ADDED_PRODUCT), ("sales", ADDED_SALE), ("clients", set())):
    b, a = before["data"][kind], after["data"][kind]
    if len(a) != len(b):
        fails.append(f"{kind}: quantidade mudou")
    for old, new in zip(b, a):
        extra = set(new) - set(old)
        if not extra <= added:
            fails.append(f"{kind}: campos novos inesperados {extra - added}")
        for key, value in old.items():
            if new.get(key) != value:
                fails.append(f"{kind}: campo {key} mudou")
if set(after["meta"]) - set(before["meta"]) != ADDED_META:
    fails.append("meta: chaves novas inesperadas")
for key, value in before["meta"].items():
    if key not in VOLATILE_META and after["meta"].get(key) != value:
        fails.append(f"meta: {key} mudou")
if after["meta"]["revision"] != after["meta"]["stateRevision"]:
    fails.append("meta: sem pedidos, a revision deveria ser a do estado")
if fails:
    print("FALHOU: compatibilidade do feed:\n - " + "\n - ".join(fails)); sys.exit(1)
print("ok  - feed v2 compatível: mesmos campos e valores de antes, só com campos novos acrescentados")
