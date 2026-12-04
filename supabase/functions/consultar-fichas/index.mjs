import cases from "./catalog-source.json" with { type: "json" };
import { createHandler } from "./core.mjs";
import { geminiSelector } from "./gemini.mjs";

const project = Deno.env.get("SUPABASE_URL");
const apikey = Deno.env.get("SUPABASE_ANON_KEY");
const origins = (Deno.env.get("IA_ALLOWED_ORIGINS") ?? "http://localhost:3000,http://localhost:5173")
  .split(",").map((origin) => origin.trim());

Deno.serve(createHandler({
  origins,
  catalog: cases,
  select: geminiSelector({ apiKey: Deno.env.get("GEMINI_API_KEY"), model: Deno.env.get("GEMINI_MODEL") }),
  authorize: async (token) => {
    const response = await fetch(`${project}/auth/v1/user`, {
      headers: { apikey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error("auth_unavailable");
    return await response.json();
  },
}));
