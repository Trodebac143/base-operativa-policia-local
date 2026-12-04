"use client";

import { useState, type FormEvent } from "react";
import { SourceLinks } from "./source-links";
import { recognizeAlcoholemia } from "@/lib/assistant-alcoholemia.mjs";
import "./assistant.css";

const endpoint = "https://fykjtidlqkqmlyiuyugl.supabase.co";
const publishableKey = process.env.NEXT_PUBLIC_IA_SUPABASE_KEY;
export const assistantEnabled = Boolean(publishableKey);

type Reply =
  | { kind: "alcoholemia"; reading: string | null }
  | { kind: "none" }
  | { kind: "clarify"; question: string }
  | { kind: "guided"; matches: Array<{ id: string; points: string[] }>; question?: string };

type Props = {
  cases: ReadonlyArray<{ id: string; titulo: string; fuentes: string[] }>;
  categories: ReadonlyArray<{ id: string; nombre: string }>;
  openCase: (id: string) => void;
  openCategory: (id: string) => void;
  openAlcoholemia: (reading: string | null) => void;
};

export function Assistant({ cases, categories, openCase, openCategory, openAlcoholemia }: Props) {
  const [token, setToken] = useState("");
  const [turns, setTurns] = useState<string[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function reset() {
    setTurns([]);
    setReplies([]);
    setDraft("");
    setError("");
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !publishableKey) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const credentials = { email: fields.get("email"), password: fields.get("password") };
    form.reset();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}/auth/v1/token?grant_type=password`, {
        method: "POST",
        headers: { apikey: publishableKey, "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
        signal: AbortSignal.timeout(10000),
      });
      const session = await response.json();
      if (!response.ok || typeof session.access_token !== "string") {
        setError("No se pudo iniciar sesión. Comprueba las credenciales de la cuenta piloto.");
      } else {
        setToken(session.access_token);
      }
    } catch {
      setError("El acceso al piloto no está disponible en este momento.");
    } finally {
      setBusy(false);
    }
  }

  function replyContext(reply: Reply) {
    if (reply.kind === "clarify") return reply.question;
    if (reply.kind === "alcoholemia") return "Ofrecí la calculadora de alcoholemia.";
    if (reply.kind === "none") return "No encontré apoyo suficiente en la Base.";
    return [reply.question, ...reply.matches.flatMap(({ id, points }) =>
      [cases.find((item) => item.id === id)?.titulo ?? categories.find((item) => item.id === id)?.nombre, ...points])]
      .filter(Boolean).join(" ").slice(0, 1400);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !draft.trim() || turns.length >= 6 || !publishableKey) return;
    const message = draft.trim();
    const next = [...turns, message];
    const alcohol = recognizeAlcoholemia(message);
    if (alcohol && /^(?:alcohol(?:emia)?[: ]+)?[0-9]+(?:[.,][0-9]+)?\s*mg\s*\/\s*l(?:\s+(?:de )?alcohol(?:emia)?)?[.!?]?$/i.test(message)) {
      setError("");
      setTurns(next);
      setReplies([...replies, alcohol]);
      setDraft("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}/functions/v1/consultar-fichas`, {
        method: "POST",
        headers: { apikey: publishableKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ history: [
          ...turns.map((user, index) => ({ user, assistant: replyContext(replies[index]) })),
          { user: message },
        ] }),
        signal: AbortSignal.timeout(30000),
      });
      if (response.status === 401) {
        setToken("");
        reset();
        setError("La sesión ha caducado. Vuelve a iniciar sesión.");
      } else if (response.status === 403) {
        setError("El acceso al asistente está reservado a las cuentas y entornos autorizados.");
      } else if (response.status === 429) {
        const failure = await response.json().catch(() => null);
        setError(failure?.error === "provider_quota"
          ? "Se ha alcanzado la cuota del proveedor. Inténtalo más tarde o consulta los módulos."
          : "Espera unos segundos antes de volver a enviar la consulta.");
      } else if (!response.ok) {
        setError("El asistente no pudo procesar la consulta. Puedes volver a intentarlo o buscar en los módulos.");
      } else {
        const reply: Reply = await response.json();
        if (reply.kind === "guided" && !reply.matches.every(({ id }) =>
          cases.some((item) => item.id === id) || categories.some((item) => item.id === id))) {
          setError("El catálogo del asistente y el de la aplicación tienen versiones diferentes.");
          return;
        }
        setTurns(next);
        setReplies([...replies, reply]);
        setDraft("");
      }
    } catch {
      setError("No se pudo conectar con el asistente.");
    } finally {
      setBusy(false);
    }
  }

  const lastReply = replies.at(-1);
  const awaitingClarification = lastReply && "question" in lastReply && Boolean(lastReply.question);

  return <section className="ia-panel" aria-labelledby="ia-title">
    <h2 id="ia-title">Asistente operativo</h2>
    <p>Describe un supuesto ficticio para consultar las fichas y herramientas de la Base. Evita incluir datos personales.</p>
    {!token ? <form onSubmit={signIn} className="ia-form">
      <label>Correo de la cuenta piloto<input name="email" type="email" autoComplete="username" required /></label>
      <label>Contraseña<input name="password" type="password" autoComplete="current-password" required /></label>
      <button disabled={busy}>{busy ? "Iniciando sesión…" : "Iniciar sesión"}</button>
    </form> : <>
      {turns.length > 0 && <div role="log" aria-label="Conversación" className="ia-log">
        {turns.map((turn, index) => {
          const reply = replies[index];
          return <div key={index} className="ia-turn">
            <p className="ia-query">{turn}</p>
            {reply.kind === "alcoholemia" && <div>
              <p>{reply.reading
                ? `Lectura reconocida: ${reply.reading} mg/L. Revisa y confirma los datos del supuesto en la calculadora.`
                : "Puedes revisar el supuesto en la calculadora. Introduce una lectura individual del etilómetro en mg/L o indica si hubo negativa."}</p>
              <button type="button" onClick={() => openAlcoholemia(reply.reading)}>
                Abrir calculadora de alcoholemia
              </button>
            </div>}
            {reply.kind === "clarify" && <p>{reply.question}</p>}
            {reply.kind === "none" && <p>No he encontrado información validada suficiente para orientar este supuesto.</p>}
            {reply.kind === "guided" && <>
              {reply.question && <p>{reply.question}</p>}
              {reply.matches.map(({ id, points }) => {
                const item = cases.find((entry) => entry.id === id);
                const category = categories.find((entry) => entry.id === id);
                return <section className="ia-match" key={id}>
                  <h3>{item?.titulo ?? category?.nombre}</h3>
                  {points.length > 0 && <ul>{points.map((point) => <li key={point}>{point}</li>)}</ul>}
                  <button type="button" onClick={() => item ? openCase(id) : id === "seguridad_vial_alcoholemia"
                    ? openAlcoholemia(recognizeAlcoholemia(turn)?.reading ?? null) : openCategory(id)}>
                    {item ? "Abrir ficha original" : "Abrir módulo"}
                  </button>
                  {item && <SourceLinks sourceIds={item.fuentes} className="ia-sources" showPendingNotes={false} />}
                </section>;
              })}
            </>}
          </div>;
        })}
      </div>}
      <form onSubmit={submit} className="ia-form">
        <label htmlFor="ia-message">{awaitingClarification ? "Añade la aclaración" : "Describe el supuesto ficticio"}</label>
        <textarea id="ia-message" rows={3} maxLength={600} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy || turns.length >= 6} />
        {turns.length >= 6 && <p>Has alcanzado el límite de seis mensajes. Inicia otra consulta para continuar.</p>}
        <div className="ia-actions">
          <button disabled={busy || !draft.trim() || turns.length >= 6}>{busy ? "Buscando…" : "Enviar"}</button>
          <button type="button" disabled={busy} onClick={reset}>Nueva consulta</button>
          <button type="button" disabled={busy} onClick={() => { setToken(""); reset(); }}>Cerrar sesión</button>
        </div>
      </form>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
