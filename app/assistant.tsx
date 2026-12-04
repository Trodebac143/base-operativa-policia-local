"use client";

import { useState, type FormEvent } from "react";
import { recognizeAlcoholemia } from "@/lib/assistant-alcoholemia.mjs";
import "./assistant.css";

const endpoint = "https://fykjtidlqkqmlyiuyugl.supabase.co";
const publishableKey = process.env.NEXT_PUBLIC_IA_SUPABASE_KEY;
export const assistantEnabled = Boolean(publishableKey);

type Reply =
  | { kind: "alcoholemia"; reading: string | null }
  | { kind: "none" }
  | { kind: "clarify"; question: string }
  | { kind: "matches"; ids: string[] };

type Props = {
  cases: ReadonlyArray<{ id: string; titulo: string }>;
  openCase: (id: string) => void;
  openAlcoholemia: (reading: string | null) => void;
};

export function Assistant({ cases, openCase, openAlcoholemia }: Props) {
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !draft.trim() || turns.length >= 6 || !publishableKey) return;
    const message = draft.trim();
    const next = [...turns, message];
    const alcohol = recognizeAlcoholemia(message);
    if (alcohol) {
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
        body: JSON.stringify({ turns: next }),
        signal: AbortSignal.timeout(30000),
      });
      if (response.status === 401) {
        setToken("");
        reset();
        setError("La sesión ha caducado. Vuelve a iniciar sesión.");
      } else if (response.status === 403) {
        setError("El acceso al asistente está reservado a las cuentas y entornos autorizados.");
      } else if (response.status === 429) {
        setError("Espera unos segundos antes de volver a enviar la consulta.");
      } else if (!response.ok) {
        setError("El asistente no pudo procesar la consulta. Puedes volver a intentarlo o buscar en los módulos.");
      } else {
        const reply: Reply = await response.json();
        if (reply.kind === "matches" && !reply.ids.every((id) => cases.some((item) => item.id === id))) {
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

  return <section className="ia-panel" aria-labelledby="ia-title">
    <h2 id="ia-title">Asistente de fichas</h2>
    <p>Describe un supuesto ficticio para localizar fichas validadas. Usa solo hechos inventados y evita incluir datos personales.</p>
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
            {reply.kind === "none" && <p>No se ha identificado un supuesto validado en el catálogo de fichas del asistente.</p>}
            {reply.kind === "matches" && <div>
              <p>Fichas posiblemente relevantes</p>
              <ul>{reply.ids.map((id) => <li key={id}><button type="button" onClick={() => openCase(id)}>
                {cases.find((item) => item.id === id)?.titulo}
              </button></li>)}</ul>
            </div>}
          </div>;
        })}
      </div>}
      <form onSubmit={submit} className="ia-form">
        <label htmlFor="ia-message">{replies.at(-1)?.kind === "clarify" ? "Añade la aclaración" : "Describe el supuesto ficticio"}</label>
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
