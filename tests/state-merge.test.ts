import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeConcurrentState } from "../src/crm/state-merge.ts";

const base = () => ({
  products: [
    { id: 1, name: "Regent", stock: 100, apc: 1, cost: 5 },
    { id: 2, name: "Legacy", stock: 50, apc: 0, cost: 4 },
  ],
  sales: [{ id: 10, total: 100, paid: 0, prepared: false }],
  purchases: [{ id: 3, total: 50 }],
  brands: ["Lattafa", "Afnan"],
  catalogSettings: { title: "DAF", productOrder: "name" },
  orderSequenceVersion: 1,
});

test("Nuvemshop baixa outro perfume enquanto a gestão lança uma venda: junta as duas", () => {
  const b = base();
  const local = base();
  local.sales.push({ id: 11, total: 60, paid: 60, prepared: false });
  local.products[0].stock = 94;
  const remote = base();
  remote.products[1].stock = 47;
  const result = mergeConcurrentState(b, local, remote);
  assert.ok(result.ok);
  assert.deepEqual(result.data.sales.map((s: any) => s.id), [10, 11]);
  assert.equal(result.data.products[0].stock, 94);
  assert.equal(result.data.products[1].stock, 47);
});

test("as duas partes baixam o mesmo perfume: soma as duas baixas", () => {
  const local = base();
  local.products[0].stock = 94;
  const remote = base();
  remote.products[0].stock = 97;
  const result = mergeConcurrentState(base(), local, remote);
  assert.ok(result.ok);
  assert.equal(result.data.products[0].stock, 91);
});

test("estoque que ficaria negativo é conflito", () => {
  const local = base();
  local.products[1].stock = 10;
  const remote = base();
  remote.products[1].stock = 5;
  const result = mergeConcurrentState(base(), local, remote);
  assert.equal(result.ok, false);
});

test("a mesma APC vendida pelas duas partes é conflito", () => {
  const local = base();
  local.products[0].apc = 0;
  const remote = base();
  remote.products[0].apc = 0;
  const result = mergeConcurrentState(base(), local, remote);
  assert.equal(result.ok, false);
});

test("o mesmo campo da mesma venda alterado para valores diferentes é conflito", () => {
  const local = base();
  local.sales[0].paid = 100;
  const remote = base();
  remote.sales[0].paid = 50;
  const result = mergeConcurrentState(base(), local, remote);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /sales\[10\]\.paid/);
});

test("campos diferentes da mesma venda: junta", () => {
  const local = base();
  local.sales[0].prepared = true;
  const remote = base();
  remote.sales[0].paid = 100;
  const result = mergeConcurrentState(base(), local, remote);
  assert.ok(result.ok);
  assert.deepEqual(result.data.sales[0], { id: 10, total: 100, paid: 100, prepared: true });
});

test("duas vendas novas com o mesmo número são conflito", () => {
  const local = base();
  local.sales.push({ id: 11, total: 60, paid: 0, prepared: false });
  const remote = base();
  remote.sales.push({ id: 11, total: 80, paid: 0, prepared: false });
  const result = mergeConcurrentState(base(), local, remote);
  assert.equal(result.ok, false);
});

test("exclusão local de um registro que o outro lado não mexeu é mantida", () => {
  const local = base();
  local.purchases = [];
  const remote = base();
  remote.sales[0].paid = 10;
  const result = mergeConcurrentState(base(), local, remote);
  assert.ok(result.ok);
  assert.deepEqual(result.data.purchases, []);
  assert.equal(result.data.sales[0].paid, 10);
});

test("exclusão local de um registro alterado do outro lado é conflito", () => {
  const local = base();
  local.purchases = [];
  const remote = base();
  remote.purchases[0].total = 70;
  assert.equal(mergeConcurrentState(base(), local, remote).ok, false);
});

test("conta nova no começo da lista continua no começo", () => {
  const local = base();
  local.purchases = [{ id: 4, total: 30 }, ...local.purchases];
  const remote = base();
  remote.purchases.push({ id: 5, total: 20 });
  const result = mergeConcurrentState(base(), local, remote);
  assert.ok(result.ok);
  assert.deepEqual(result.data.purchases.map((p: any) => p.id), [4, 3, 5]);
});

test("listas de nomes e configurações: junta adições e campos diferentes", () => {
  const local = base();
  local.brands.push("Armaf");
  local.catalogSettings.title = "DAF Splits";
  const remote = base();
  remote.brands.push("Rasasi");
  remote.catalogSettings.productOrder = "mostRated";
  const result = mergeConcurrentState(base(), local, remote);
  assert.ok(result.ok);
  assert.deepEqual(result.data.brands, ["Lattafa", "Afnan", "Rasasi", "Armaf"]);
  assert.deepEqual(result.data.catalogSettings, { title: "DAF Splits", productOrder: "mostRated" });
});

test("sem edição local devolve o estado do banco sem mudança", () => {
  const remote = base();
  remote.products[0].stock = 90;
  const result = mergeConcurrentState(base(), base(), remote);
  assert.ok(result.ok);
  assert.equal(result.changed, false);
  assert.deepEqual(result.data, remote);
});

test("valor simples alterado pelas duas partes de forma diferente é conflito", () => {
  const local = { ...base(), orderSequenceVersion: 2 };
  const remote = { ...base(), orderSequenceVersion: 3 };
  assert.equal(mergeConcurrentState(base(), local, remote).ok, false);
});
