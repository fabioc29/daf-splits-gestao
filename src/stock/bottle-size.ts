/**
 * Tamanho do frasco atual de cada perfume, como foi cadastrado.
 *
 * O catálogo público mostra o "frasco" de escassez (ml restantes ÷ tamanho do
 * frasco) e o selo "Últimos ml" a partir do campo `bottle` do perfume. O banco
 * (daf_public_catalog_base) lê esse mesmo campo do estado salvo, então ele é
 * mantido aqui, derivado do cadastro, em vez de o catálogo assumir 100 ml.
 *
 * Fonte, em ordem: ml do frasco atual no histórico de frascos; ml por frasco da
 * compra vinculada ao frasco atual. Sem nenhuma das duas, o campo fica como está
 * (e o catálogo continua usando 100 ml como padrão).
 */

type BottleEntry = { number: number; purchaseId?: number; ml?: number };
type BottleProduct = {
  id: number;
  bottle?: number;
  bottleNumber?: number;
  bottleHistory?: BottleEntry[];
};
type BottlePurchase = {
  id: number;
  productId?: number;
  perfumeProductId?: number;
  bottleNumbers?: number[];
  mlPerBottle?: number;
};

export function registeredBottleMl(product: BottleProduct, purchases: BottlePurchase[] = []) {
  const number = Math.max(1, Number(product.bottleNumber) || 1);
  const entry = product.bottleHistory?.find((item) => Number(item.number) === number);
  const fromHistory = Number(entry?.ml) || 0;
  if (fromHistory > 0) return fromHistory;
  const purchase =
    (entry?.purchaseId ? purchases.find((item) => item.id === entry.purchaseId) : undefined) ||
    purchases.find(
      (item) =>
        (item.productId === product.id || item.perfumeProductId === product.id) &&
        (item.bottleNumbers || []).includes(number),
    );
  const fromPurchase = Number(purchase?.mlPerBottle) || 0;
  return fromPurchase > 0 ? fromPurchase : undefined;
}

/** Atualiza `bottle` dos perfumes; devolve o mesmo objeto quando nada muda. */
export function withRegisteredBottleSizes<
  T extends { products: BottleProduct[]; purchases?: BottlePurchase[] },
>(data: T): T {
  let changed = false;
  const products = data.products.map((product) => {
    const size = registeredBottleMl(product, data.purchases || []);
    if (!size || product.bottle === size) return product;
    changed = true;
    return { ...product, bottle: size };
  });
  return changed ? { ...data, products } : data;
}
