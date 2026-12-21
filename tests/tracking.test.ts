// Testes do rastreio manual. Rodar com: npm test (node --test, sem dependências).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTrackingCode,
  trackingAllowed,
  withTrackingCode,
} from "../src/sales/tracking.ts";

test("validação: tira espaços e passa para maiúsculas", () => {
  assert.deepEqual(normalizeTrackingCode("  qx 1234 5678 9br "), { ok: true, code: "QX123456789BR" });
  assert.deepEqual(normalizeTrackingCode("abc-123"), { ok: true, code: "ABC-123" });
  assert.deepEqual(normalizeTrackingCode("\tAB\n12"), { ok: true, code: "AB12" });
});

test("validação: vazio quer dizer sem rastreio", () => {
  assert.deepEqual(normalizeTrackingCode(""), { ok: true, code: null });
  assert.deepEqual(normalizeTrackingCode("   "), { ok: true, code: null });
  assert.deepEqual(normalizeTrackingCode(undefined), { ok: true, code: null });
  assert.deepEqual(normalizeTrackingCode(null), { ok: true, code: null });
});

test("validação: aceita de 1 a 40 caracteres", () => {
  assert.equal(normalizeTrackingCode("A").ok, true);
  assert.equal(normalizeTrackingCode("A".repeat(40)).ok, true);
  const tooLong = normalizeTrackingCode("A".repeat(41));
  assert.equal(tooLong.ok, false);
});

test("validação: recusa acento, ponto, barra e outros símbolos", () => {
  for (const bad of ["QX.123", "QX/123", "QX_123", "ÇX123", "QX#1", "Ação", "QX'1"]) {
    assert.equal(normalizeTrackingCode(bad).ok, false, bad);
  }
});

test("gravação: cria sale.mandaBem quando não existe", () => {
  const sale = { id: 1, total: 50 };
  const next = withTrackingCode(sale, "QX123456789BR");
  assert.deepEqual(next.mandaBem, { tracking: "QX123456789BR" });
  assert.equal((sale as { mandaBem?: unknown }).mandaBem, undefined, "não altera o objeto original");
});

test("gravação: preserva envioId, service, status e createdAt de vendas antigas", () => {
  const sale = {
    id: 2,
    mandaBem: { envioId: "987", service: "PAC", status: "Postado", createdAt: "2026-11-02T10:00:00Z", tracking: "OLD1" },
  };
  const next = withTrackingCode(sale, "NEW-2");
  assert.deepEqual(next.mandaBem, {
    envioId: "987",
    service: "PAC",
    status: "Postado",
    createdAt: "2026-11-02T10:00:00Z",
    tracking: "NEW-2",
  });
});

test("correção: trocar o código substitui só o tracking", () => {
  const first = withTrackingCode({ id: 3, mandaBem: { envioId: "5" } }, "AA1");
  const fixed = withTrackingCode(first, "AA2");
  assert.equal(fixed.mandaBem?.tracking, "AA2");
  assert.equal(fixed.mandaBem?.envioId, "5");
});

test("correção: apagar o código remove só o tracking", () => {
  const withEnvio = withTrackingCode({ id: 4, mandaBem: { envioId: "9", tracking: "X1" } }, null);
  assert.deepEqual(withEnvio.mandaBem, { envioId: "9" });
  const onlyTracking = withTrackingCode({ id: 5, mandaBem: { tracking: "X1" } }, null);
  assert.equal("mandaBem" in onlyTracking, false, "mandaBem vazio é removido");
});

test("rastreio não vale para marketplace nem Uber/Pessoalmente", () => {
  assert.equal(trackingAllowed({ channel: "direct", shippingMethod: "Correios PAC" }), true);
  assert.equal(trackingAllowed({ channel: "direct" }), true);
  assert.equal(trackingAllowed({ channel: "marketplace", marketplace: "Shopee" }), false);
  assert.equal(trackingAllowed({ marketplace: "TikTok Shop" }), false);
  assert.equal(trackingAllowed({ channel: "direct", shippingMethod: "TikTok Shop" }), false);
  assert.equal(trackingAllowed({ channel: "direct", shippingMethod: "Uber/Pessoalmente" }), false);
});
