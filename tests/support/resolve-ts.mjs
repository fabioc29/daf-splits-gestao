// Testes rodam o TypeScript do app direto no Node. O código do app importa sem
// extensão (como o Vite aceita); aqui o import relativo sem extensão vira ".ts".
export async function resolve(specifier, context, next) {
  if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    try {
      return await next(specifier + ".ts", context);
    } catch {
      /* segue com o import original */
    }
  }
  return next(specifier, context);
}
