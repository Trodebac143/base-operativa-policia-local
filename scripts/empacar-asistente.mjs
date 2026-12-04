import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { buildCatalog } from "../supabase/functions/consultar-fichas/core.mjs";

const destination = new URL("../work/asistente/", import.meta.url);
const source = new URL("../supabase/functions/consultar-fichas/", import.meta.url);
const cases = JSON.parse(await readFile(new URL("../contenido/_generado/casos.json", import.meta.url), "utf8"));
await mkdir(destination, { recursive: true });
await Promise.all([
  ...["index.mjs", "core.mjs", "gemini.mjs"].map((name) => copyFile(new URL(name, source), new URL(name, destination))),
  writeFile(new URL("catalog-source.json", destination),
    JSON.stringify(buildCatalog(cases))),
]);
