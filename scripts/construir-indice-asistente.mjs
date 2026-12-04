import { buildCatalog } from "../supabase/functions/consultar-fichas/core.mjs";
import { operationalToolSearchEntries } from "../data/operational-tools.ts";
import { containsInternalInterfaceLanguage, visibleTextList } from "../data/visibility.ts";

export function buildKnowledge(cases, categories) {
  const catalog = buildCatalog(cases);
  const published = new Set(catalog.map(({ id }) => id));
  const categoryNames = new Map(categories.map(({ id, nombre }) => [id, nombre]));
  const knowledge = [
    ...cases.filter(({ id }) => published.has(id)).map((item) => ({
      id: item.id,
      title: item.titulo,
      category: item.categoria,
      categoryTitle: categoryNames.get(item.categoria),
      keywords: item.palabras_clave,
      checks: visibleTextList(item.que_comprobar),
      warnings: visibleTextList(item.advertencias),
      result: containsInternalInterfaceLanguage(item.resultado) ? undefined : item.resultado,
      conditional: Boolean(item.datos_adicionales && Object.keys(item.datos_adicionales).length),
      record: item,
    })),
    ...categories.filter(({ activo }) => activo).map((category) => ({
      id: category.id,
      title: category.nombre,
      category: category.id,
      categoryTitle: category.nombre,
      keywords: [category.descripcion ?? "", ...operationalToolSearchEntries.filter((tool) => tool.categoria === category.id).flatMap((tool) => tool.sinonimos)],
      checks: [],
      warnings: [],
      guided: true,
    })),
  ];
  return { catalog, knowledge };
}
