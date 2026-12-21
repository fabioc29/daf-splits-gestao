import { test } from "node:test";
import assert from "node:assert/strict";
import { registeredBottleMl, withRegisteredBottleSizes } from "../src/stock/bottle-size.ts";

test("usa o ml do frasco atual cadastrado no histórico", () => {
  const product = { id: 1, bottleNumber: 2, bottleHistory: [{ number: 1, ml: 100 }, { number: 2, ml: 60 }] };
  assert.equal(registeredBottleMl(product), 60);
});

test("sem ml no histórico, usa o ml por frasco da compra do frasco atual", () => {
  const product = { id: 7, bottleNumber: 3, bottleHistory: [{ number: 3, purchaseId: 50 }] };
  assert.equal(registeredBottleMl(product, [{ id: 50, mlPerBottle: 75 }]), 75);
  const semVinculo = { id: 7, bottleNumber: 3 };
  assert.equal(registeredBottleMl(semVinculo, [{ id: 51, perfumeProductId: 7, bottleNumbers: [3], mlPerBottle: 200 }]), 200);
});

test("sem tamanho cadastrado, não inventa (o catálogo segue com 100 ml)", () => {
  assert.equal(registeredBottleMl({ id: 1, bottleNumber: 1 }), undefined);
  const data = { products: [{ id: 1, bottleNumber: 1 }], purchases: [] };
  assert.equal(withRegisteredBottleSizes(data), data);
});

test("grava bottle de cada perfume e não cria objeto novo quando já está certo", () => {
  const data = {
    products: [
      { id: 1, bottleNumber: 1, bottleHistory: [{ number: 1, ml: 30 }] },
      { id: 2, bottleNumber: 1, bottleHistory: [{ number: 1, ml: 100 }], bottle: 100 },
    ],
    purchases: [],
  };
  const next = withRegisteredBottleSizes(data);
  assert.equal(next.products[0].bottle, 30);
  assert.equal(next.products[1], data.products[1]);
  assert.equal(withRegisteredBottleSizes(next), next);
});

test("troca de frasco atualiza o tamanho", () => {
  const data = {
    products: [{ id: 1, bottle: 100, bottleNumber: 2, bottleHistory: [{ number: 1, ml: 100 }, { number: 2, ml: 50 }] }],
    purchases: [],
  };
  assert.equal(withRegisteredBottleSizes(data).products[0].bottle, 50);
});
