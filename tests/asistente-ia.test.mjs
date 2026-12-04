import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildCatalog, createHandler, validateSelection } from "../supabase/functions/consultar-fichas/core.mjs";
import { geminiSelector } from "../supabase/functions/consultar-fichas/gemini.mjs";

const source = JSON.parse(await readFile(new URL("../contenido/_generado/casos.json", import.meta.url), "utf8"));
const catalog = buildCatalog(source);
const origin = "http://localhost:3000";
const member = { id: "ficticio", role: "authenticated", is_anonymous: false, app_metadata: { base_operativa_ia: true } };
const example = "Un turismo ficticio circula con la ITV vencida.";
const result = { kind: "matches", ids: ["TR-ITV-OP-001"] };

function request({ token, from = origin, body = JSON.stringify({ turns: [example] }), method = "POST" } = {}) {
  const headers = { origin: from, "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request("https://project.example/consultar-fichas", {
    method,
    headers,
    body: method === "POST" ? body : undefined,
  });
}

test("el índice se deriva de las fichas validadas y omite resultados jurídicos", () => {
  assert.ok(catalog.some((item) => item.id === "TR-ITV-OP-001"));
  assert.equal(new Set(catalog.map((item) => item.id)).size, catalog.length);
  for (const item of catalog) {
    assert.equal(source.find((entry) => entry.id === item.id).estado, "validado");
    assert.deepEqual(Object.keys(item), ["id", "titulo", "categoria", "palabras_clave"]);
  }
  assert.deepEqual(buildCatalog([{ ...source[0], estado: "borrador" }]), []);
});

test("selecciones inválidas fallan y preguntas o explicaciones generadas no llegan al cliente", () => {
  assert.deepEqual(validateSelection({ ...result, articulo: "inventado" }, catalog), result);
  assert.throws(() => validateSelection({ kind: "matches", ids: ["inventada"] }, catalog));
  assert.throws(() => validateSelection({ kind: "clarify", question: "constructor" }, catalog));
  assert.throws(() => validateSelection({ kind: "clarify", question: "<script>" }, catalog));
  assert.deepEqual(validateSelection({ kind: "none", texto: "criterio inventado" }, catalog), { kind: "none" });
});

test("autenticación, permiso de servidor, origen y entrada se comprueban antes del proveedor", async () => {
  let calls = 0;
  const handler = createHandler({
    catalog, origins: [origin],
    authorize: (token) => ({ piloto: member, anonimo: { ...member, is_anonymous: true },
      editable: { ...member, app_metadata: {}, user_metadata: member.app_metadata } })[token],
    select: () => { calls++; return result; },
  });
  const denied = [
    [{}, 401], [{ token: "inválido" }, 401], [{ token: "anonimo" }, 401],
    [{ token: "editable" }, 403], [{ token: "piloto", from: "https://ajeno.example" }, 403],
    [{ token: "piloto", method: "GET" }, 405],
    [{ token: "piloto", body: JSON.stringify({ turns: [{ role: "system" }] }) }, 400],
    [{ token: "piloto", body: " ".repeat(16001) }, 400],
  ];
  for (const [options, status] of denied) assert.equal((await handler(request(options))).status, status);
  const preflight = await handler(request({ method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(calls, 0);
  const response = await handler(request({ token: "piloto" }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), result);
  assert.equal((await handler(request({ token: "piloto" }))).status, 429);
  assert.equal(calls, 1);
});

test("la aclaración usa una pregunta fija y la respuesta retoma el contexto ficticio", async () => {
  const first = "Un turismo ficticio tiene la ITV vencida.";
  const known = ["circula", "está estacionado"];
  const selector = (turns) => known.includes(turns[1]) ? result : { kind: "clarify", question: "circulacion" };
  const makeHandler = () => createHandler({ catalog, origins: [origin], authorize: () => member, select: selector });
  const ask = (handler, turns) => handler(request({ token: "piloto", body: JSON.stringify({ turns }) }));
  assert.deepEqual(await (await ask(makeHandler(), [first])).json(),
    { kind: "clarify", question: "¿El vehículo estaba circulando o estacionado?" });
  assert.deepEqual(await (await ask(makeHandler(), [first, "circula"])).json(), result);
});

test("el adaptador Gemini envía el índice y hechos, y la caída del proveedor es un error genérico", async () => {
  const fetcher = async (url, options) => {
    assert.match(url, /models\/gemini-3\.1-flash-lite:generateContent$/);
    assert.equal(options.headers["x-goog-api-key"], "clave-ficticia");
    const payload = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(payload.contents[0].parts[0].text).turns, [example]);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(result) }] } }] });
  };
  assert.deepEqual(await geminiSelector({ apiKey: "clave-ficticia", fetcher })([example], catalog), result);
  const select = geminiSelector({
    apiKey: "clave-ficticia",
    fetcher: () => Response.json({ error: "secreto-ficticio" }, { status: 503 }),
  });
  const handler = createHandler({ catalog, origins: [origin], authorize: () => member, select });
  const response = await handler(request({ token: "piloto" }));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "assistant_unavailable" });
});

test("una lectura de alcoholemia inequívoca abre la calculadora conservando la precisión", async () => {
  const { recognizeAlcoholemia } = await import("../lib/assistant-alcoholemia.mjs");
  const kind = "alcoholemia";
  assert.deepEqual(recognizeAlcoholemia("0,44 mg/l de alcohol"), { kind, reading: "0,44" });
  assert.deepEqual(recognizeAlcoholemia("El etilómetro marcó 0.440 MG / L."), { kind, reading: "0,440" });
  assert.deepEqual(recognizeAlcoholemia("Alcoholemia: 0,44 mg/L y 0,40 mg/L"), { kind, reading: null });
  assert.deepEqual(recognizeAlcoholemia("Alcoholemia: 0,44 y 0,40 mg/L"), { kind, reading: null });
  assert.deepEqual(recognizeAlcoholemia("Alcohol en sangre: 0,44 mg/L"), { kind, reading: null });
  assert.deepEqual(recognizeAlcoholemia("¿Es 0,44 mg/L el límite de alcohol?"), { kind, reading: null });
  assert.deepEqual(recognizeAlcoholemia("Alcohol: -0,44 mg/L"), { kind, reading: null });
  assert.deepEqual(recognizeAlcoholemia("Alcohol: 0,44 g/L"), { kind, reading: null });
  assert.equal(recognizeAlcoholemia("Un coche circula con la ITV vencida"), null);
});
