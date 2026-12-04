export const questions = {
  materia: "¿Qué hecho concreto quieres contrastar con el catálogo?",
  lugar: "¿Dónde ocurrió el supuesto ficticio y en qué tipo de espacio?",
  circulacion: "¿El vehículo estaba circulando o estacionado?",
  vehiculo: "¿De qué tipo de vehículo se trata?",
  documento: "¿Qué documento se comprobó y qué constaba en él?",
  observable: "¿Qué otro hecho observable puedes concretar?",
};

export function buildCatalog(cases) {
  const traffic = new Set(["seguridad_vial_itv", "seguridad_vial_seguro", "seguridad_vial_permisos"]);
  return cases.filter((item) => item.estado === "validado" &&
    (["animales", "policia_administrativa"].includes(item.modulo) || traffic.has(item.categoria)))
    .map(({ id, titulo, categoria, palabras_clave }) => ({ id, titulo, categoria, palabras_clave }));
}

export async function readTurns(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16000) { await reader.cancel(); return null; }
      body += decoder.decode(value, { stream: true });
    }
    const turns = JSON.parse(body + decoder.decode())?.turns;
    if (!Array.isArray(turns) || turns.length < 1 || turns.length > 6) return null;
    if (!turns.every((turn) => typeof turn === "string" && turn.trim() && turn.length <= 600)) return null;
    return turns.map((turn) => turn.trim());
  } catch {
    return null;
  }
}

export function validateSelection(output, catalog) {
  if (output?.kind === "clarify" && Object.hasOwn(questions, output.question)) {
    return { kind: "clarify", question: questions[output.question] };
  }
  if (output?.kind === "none") return { kind: "none" };
  if (output?.kind === "matches" && Array.isArray(output.ids) && output.ids.length >= 1 && output.ids.length <= 3 &&
      output.ids.every((id) => catalog.some((item) => item.id === id))) {
    return { kind: "matches", ids: [...new Set(output.ids)] };
  }
  throw new Error("invalid_provider_selection");
}

export function createHandler({ origins, authorize, select, catalog }) {
  const lastRequest = new Map();
  return async (request) => {
    const origin = request.headers.get("origin");
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
    const reply = (data, status = 200) => Response.json(data, { status, headers });
    if (origin && !origins.includes(origin)) return reply({ error: "origin" }, 403);
    if (origin) headers.set("Access-Control-Allow-Origin", origin);
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type");
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") return reply({ error: "method" }, 405);
    const token = request.headers.get("authorization")?.match(/^Bearer (\S{1,8192})$/i)?.[1];
    if (!token) return reply({ error: "unauthorized" }, 401);
    try {
      const user = await authorize(token);
      if (!user || user.is_anonymous !== false || user.role !== "authenticated") {
        return reply({ error: "unauthorized" }, 401);
      }
      if (user.app_metadata?.base_operativa_ia !== true) return reply({ error: "forbidden" }, 403);

      const turns = await readTurns(request);
      if (!turns) return reply({ error: "invalid_input" }, 400);
      const now = Date.now();
      for (const [id, at] of lastRequest) if (now - at >= 3000) lastRequest.delete(id);
      if (lastRequest.has(user.id)) return reply({ error: "rate_limit" }, 429);
      lastRequest.set(user.id, now);
      return reply(validateSelection(await select(turns, catalog), catalog));
    } catch {
      return reply({ error: "assistant_unavailable" }, 502);
    }
  };
}
