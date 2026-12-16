/**
 * Junta, sem perder nada, duas alterações feitas em paralelo sobre o mesmo estado.
 *
 * base   = último estado confirmado no banco que esta sessão conhecia
 * local  = o rascunho desta sessão (base + edições locais ainda não gravadas)
 * remote = o estado atual do banco (base + o que outra sessão, o CRM ou a
 *          Nuvemshop gravaram nesse meio-tempo)
 *
 * A regra é conservadora: só junta quando as duas partes mexeram em coisas
 * diferentes. Se as duas mudaram o mesmo campo do mesmo registro para valores
 * diferentes, devolve conflito e nada é gravado (a tela continua pedindo para
 * carregar o estado salvo, como antes).
 *
 * A única exceção são os contadores de estoque dos perfumes (ml em estoque e APC
 * disponível): ali as duas baixas são somadas (remoto + variação local). Se a soma
 * deixar o estoque negativo, também é conflito, para nunca vender o que não existe.
 */

export type MergeResult =
  | { ok: true; data: any; changed: boolean }
  | { ok: false; reason: string };

/** Campos que são contadores: as variações das duas partes são somadas. */
const COUNTER_FIELDS: Record<string, readonly string[]> = {
  products: ["stock", "apc"],
};

class MergeConflict extends Error {}

const json = (value: unknown) => JSON.stringify(value);
const same = (a: unknown, b: unknown) => json(a) === json(b);
const isPlainObject = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isPrimitive = (value: unknown) =>
  value === null || ["string", "number", "boolean"].includes(typeof value);

function isIdArray(value: unknown): value is Array<Record<string, any>> {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const row of value) {
    if (!isPlainObject(row)) return false;
    if (typeof row.id !== "number" && typeof row.id !== "string") return false;
    const key = String(row.id);
    if (ids.has(key)) return false;
    ids.add(key);
  }
  return true;
}

/** Junta um valor qualquer quando não há regra mais fina: só aceita se um lado não mudou. */
function mergeWhole(path: string, base: unknown, local: unknown, remote: unknown): any {
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  if (same(local, remote)) return remote;
  throw new MergeConflict(path);
}

/** Objeto simples (ex.: catalogSettings, supplierTypes): junta campo a campo. */
function mergeObject(
  path: string,
  base: Record<string, any> | undefined,
  local: Record<string, any> | undefined,
  remote: Record<string, any> | undefined,
  counters: readonly string[] = [],
): any {
  if (local === undefined || remote === undefined) return mergeWhole(path, base, local, remote);
  const b = base || {};
  const out: Record<string, any> = { ...remote };
  const keys = new Set([...Object.keys(b), ...Object.keys(local), ...Object.keys(remote)]);
  keys.forEach((key) => {
    const bv = b[key];
    const lv = local[key];
    const rv = remote[key];
    let value: unknown;
    if (
      counters.includes(key) &&
      typeof bv === "number" &&
      typeof lv === "number" &&
      typeof rv === "number" &&
      !same(lv, bv) &&
      !same(rv, bv)
    ) {
      value = Math.round((rv + (lv - bv)) * 1000) / 1000;
      if ((value as number) < 0) throw new MergeConflict(`${path}.${key}`);
    } else {
      value = mergeWhole(`${path}.${key}`, bv, lv, rv);
    }
    if (value === undefined) delete out[key];
    else out[key] = value;
  });
  return out;
}

/** Lista de registros com id (vendas, perfumes, clientes...): junta registro a registro. */
function mergeById(
  path: string,
  base: Array<Record<string, any>>,
  local: Array<Record<string, any>>,
  remote: Array<Record<string, any>>,
  counters: readonly string[],
) {
  const byId = (rows: Array<Record<string, any>>) =>
    new Map(rows.map((row) => [String(row.id), row] as const));
  const B = byId(base);
  const L = byId(local);
  const R = byId(remote);
  const final = new Map<string, Record<string, any> | undefined>();
  new Set([...B.keys(), ...L.keys(), ...R.keys()]).forEach((id) => {
    const bv = B.get(id);
    const lv = L.get(id);
    const rv = R.get(id);
    const localChanged = !same(lv, bv);
    const remoteChanged = !same(rv, bv);
    if (!localChanged) final.set(id, rv);
    else if (!remoteChanged) final.set(id, lv);
    // Com contadores (estoque), a mesma baixa feita pelos dois lados são duas baixas.
    else if (bv && lv && rv && counters.some((key) => !same(lv[key], bv[key]) && !same(rv[key], bv[key])))
      final.set(id, mergeObject(`${path}[${id}]`, bv, lv, rv, counters));
    else if (same(lv, rv)) final.set(id, rv);
    else if (bv && lv && rv) final.set(id, mergeObject(`${path}[${id}]`, bv, lv, rv, counters));
    else throw new MergeConflict(`${path}[${id}]`);
  });

  // Ordem: a do banco; registros criados aqui entram no começo ou no fim, como no rascunho.
  const out: Array<Record<string, any>> = [];
  remote.forEach((row) => {
    const value = final.get(String(row.id));
    if (value) out.push(value);
  });
  const added = local.filter((row) => !R.has(String(row.id)) && final.get(String(row.id)));
  const leading: Array<Record<string, any>> = [];
  for (const row of local) {
    if (R.has(String(row.id)) || B.has(String(row.id))) break;
    leading.push(row);
  }
  const trailing = added.filter((row) => !leading.includes(row));
  return [
    ...leading.map((row) => final.get(String(row.id))!),
    ...out,
    ...trailing.map((row) => final.get(String(row.id))!),
  ];
}

/** Lista de textos (marcas, fornecedores): junta como conjunto. */
function mergePrimitiveArray(base: unknown[], local: unknown[], remote: unknown[]) {
  const removed = base.filter((value) => !local.includes(value));
  const added = local.filter((value) => !base.includes(value));
  const out = remote.filter((value) => !removed.includes(value));
  added.forEach((value) => {
    if (!out.includes(value)) out.push(value);
  });
  return out;
}

function mergeKey(key: string, base: unknown, local: unknown, remote: unknown) {
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  // Em listas com contadores (estoque), alterações iguais dos dois lados ainda são
  // duas baixas: segue para a junção registro a registro.
  if (same(local, remote) && !COUNTER_FIELDS[key]) return remote;
  const b = base === undefined ? [] : base;
  if (isIdArray(b) && isIdArray(local) && isIdArray(remote))
    return mergeById(key, b, local, remote, COUNTER_FIELDS[key] || []);
  if (
    Array.isArray(b) && Array.isArray(local) && Array.isArray(remote) &&
    [...b, ...local, ...remote].every(isPrimitive)
  )
    return mergePrimitiveArray(b, local, remote);
  if (isPlainObject(local) && isPlainObject(remote) && (base === undefined || isPlainObject(base)))
    return mergeObject(key, base as Record<string, any> | undefined, local, remote);
  throw new MergeConflict(key);
}

export function mergeConcurrentState(base: any, local: any, remote: any): MergeResult {
  if (!isPlainObject(base) || !isPlainObject(local) || !isPlainObject(remote))
    return { ok: false, reason: "estado inválido" };
  try {
    const out: Record<string, any> = {};
    new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base)]).forEach((key) => {
      const value = mergeKey(key, base[key], local[key], remote[key]);
      if (value !== undefined) out[key] = value;
    });
    return { ok: true, data: out, changed: !same(out, remote) };
  } catch (error) {
    if (error instanceof MergeConflict) return { ok: false, reason: error.message };
    throw error;
  }
}
