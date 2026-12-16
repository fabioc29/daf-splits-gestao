import { test } from "node:test";
import assert from "node:assert/strict";
import { FabioStateWriter } from "../src/crm/fabio-persistence.ts";
import { readState, StateConflict } from "../src/crm/state-persistence.ts";
import { mergeConcurrentState } from "../src/crm/state-merge.ts";

/** Banco simulado com a mesma regra de revisão (CAS) de daf_save_app_state. */
function fakeDatabase(initial: any) {
  const db = { revision: 1, data: structuredClone(initial) };
  const client = {
    async rpc(name: string, args: any = {}) {
      if (name === "daf_read_app_state")
        return { data: { revision: String(db.revision), data: structuredClone(db.data), identitiesReady: true }, error: null };
      if (name === "daf_save_app_state") {
        if (args.p_expected_revision !== String(db.revision))
          return { data: null, error: { code: "40001", message: "REVISION_CONFLICT" } };
        db.revision++;
        db.data = structuredClone(args.p_data);
        return { data: { revision: String(db.revision), data: structuredClone(db.data) }, error: null };
      }
      if (name === "daf_publish_catalog")
        return { data: { revision: args.p_expected_revision, published: true }, error: null };
      throw Error("rpc inesperada: " + name);
    },
  };
  /** Gravação feita por outra sessão/Nuvemshop direto no banco. */
  const external = (change: (data: any) => void) => {
    change(db.data);
    db.revision++;
  };
  return { db, client, external };
}

const initial = () => ({
  products: [
    { id: 1, externalId: "p1", name: "Regent", stock: 100, apc: 0 },
    { id: 2, externalId: "p2", name: "Legacy", stock: 50, apc: 0 },
  ],
  clients: [],
  sales: [],
});

test("venda lançada depois de uma baixa da Nuvemshop: conflito, junção e gravação sem perder nada", async () => {
  const { db, client, external } = fakeDatabase(initial());
  const writer = await FabioStateWriter.open(client, async () => []);
  const base = structuredClone(writer.snapshot.data);

  // A Nuvemshop baixa 5 ml do Legacy enquanto a gestão lança uma venda do Regent.
  external((data) => { data.products[1].stock = 45; });
  const local = structuredClone(base);
  local.sales.push({ id: 1, externalId: "s1", total: 60, items: [{ productId: 1, ml: 6 }] });
  local.products[0].stock = 94;

  await assert.rejects(writer.save(local), StateConflict);
  assert.equal(writer.blocked, true);

  // O mesmo caminho que System.mergeAfterConflict segue.
  const remote = await readState(client);
  const merged = mergeConcurrentState(base, local, remote.data);
  assert.ok(merged.ok);
  writer.snapshot = remote;
  writer.blocked = false;
  await writer.save(merged.data);

  assert.equal(db.data.products[0].stock, 94);
  assert.equal(db.data.products[1].stock, 45);
  assert.equal(db.data.sales.length, 1);
});

test("as duas partes baixam o mesmo perfume: o banco fica com as duas baixas", async () => {
  const { db, client, external } = fakeDatabase(initial());
  const writer = await FabioStateWriter.open(client, async () => []);
  const base = structuredClone(writer.snapshot.data);
  external((data) => { data.products[0].stock = 97; });
  const local = structuredClone(base);
  local.products[0].stock = 94;
  await assert.rejects(writer.save(local), StateConflict);
  const remote = await readState(client);
  const merged = mergeConcurrentState(base, local, remote.data);
  assert.ok(merged.ok);
  writer.snapshot = remote;
  writer.blocked = false;
  await writer.save(merged.data);
  assert.equal(db.data.products[0].stock, 91);
});
