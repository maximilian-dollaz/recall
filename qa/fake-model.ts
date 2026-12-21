// A stand-in for the AI model, for UI tests: it answers the way Ollama does (/api/chat, /api/embed), instantly,
// with the same answer every time, and costs nothing. Recall's "local" engine talks to it through OLLAMA_BASE_URL.
// Sorting rule it follows: a note that names a known project ("for Fitness") is filed there, sure; a note that
// names none gets a low-confidence guess, so it lands in Clarify. That is enough to drive every screen.
//   bun qa/fake-model.ts 4519
const port = Number(Bun.argv[2] ?? 4519);

const projectsIn = (prompt: string) => (/Known projects[^:]*: (.*)/.exec(prompt)?.[1] ?? "").split(";").map((p) => p.split(" / ")[0].trim()).filter((p) => p && p !== "(none yet)");
const quoted = (prompt: string, label: RegExp) => { const m = new RegExp(label.source + '[\\s\\S]*?"""([\\s\\S]*?)"""').exec(prompt); return (m?.[1] ?? "").trim(); };

function filing(prompt: string) {
  const notes = quoted(prompt, /Item notes from the owner/);
  const content = quoted(prompt, /Content/);
  const words = (notes && notes !== "(none)" ? notes : content) || "Untitled note";
  const named = projectsIn(prompt).find((p) => words.toLowerCase().includes(p.toLowerCase()));
  const guess = prompt.includes("still pick the KNOWN project") ? projectsIn(prompt)[0] : undefined;
  const title = words.replace(/\s+/g, " ").split(" ").slice(0, 9).join(" ").replace(/[.,;:!?]+$/, "");
  return {
    shelf: named ? "projects" : "inspiration", confidence: named ? 0.95 : 0.3, tags: ["qa"], title, summary: `QA: ${title}`.slice(0, 120),
    ...(named ? { project: named, project_confidence: 1 } : guess ? { project: guess, project_confidence: 0.3 } : {}),
    sensitive: false, action: /\b(todo|call|email|send)\b/i.test(words),
  };
}

function answer(messages: { role: string; content: string }[], json: boolean): string {
  const prompt = messages.map((m) => m.content).join("\n\n");
  if (prompt.includes("File the item below")) return JSON.stringify(filing(prompt));
  if (/Write a title for THIS PASSAGE/.test(prompt)) return "A passage from a QA note";
  if (/Name what they share/.test(prompt)) return "QA Topic";
  return json ? "{}" : "OK";
}

const vector = (s: string) => { const v = new Array(16).fill(0); for (let i = 0; i < s.length; i++) v[i % 16] += s.charCodeAt(i) / 1000; return v; };

Bun.serve({
  port, hostname: "127.0.0.1",
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const body: any = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    if (path === "/api/chat") return Response.json({ model: body.model ?? "fake", message: { role: "assistant", content: answer(body.messages ?? [], body.format === "json") }, done: true });
    if (path === "/api/embed") { const input = Array.isArray(body.input) ? body.input : [body.input ?? ""]; return Response.json({ embeddings: input.map((s: string) => vector(String(s))) }); }
    // Claude's Messages API, for Find's conversation (finder.ts): search with the person's words, then show what came back.
    if (path === "/v1/messages") {
      const msgs: any[] = body.messages ?? [];
      const results = msgs.flatMap((m) => Array.isArray(m.content) ? m.content.filter((c: any) => c.type === "tool_result") : []);
      const last = msgs[msgs.length - 1];
      const fresh = typeof last?.content === "string"; // a new question from the person
      const usage = { input_tokens: 10, output_tokens: 10 };
      if (fresh) return Response.json({ role: "assistant", stop_reason: "tool_use", usage, content: [{ type: "text", text: "" }, { type: "tool_use", id: `t${msgs.length}`, name: "search_library", input: { query: last.content } }] });
      const text = String(results[results.length - 1]?.content ?? "");
      const ids = [...text.matchAll(/^- \[([^\]]+)\]/gm)].map((m) => m[1]).slice(0, 3);
      return Response.json({ role: "assistant", stop_reason: "tool_use", usage, content: [{ type: "tool_use", id: `s${msgs.length}`, name: "show_results", input: { answer: ids.length ? `Found ${ids.length} that fit.` : "Nothing in your library matches that yet.", items: ids.map((id) => ({ id, why: "It matches what you asked for." })) } }] });
    }
    if (path === "/api/tags" || path === "/") return Response.json({ models: [{ name: "qwen3:8b" }, { name: "gemma3:4b" }, { name: "nomic-embed-text" }] });
    return new Response("not found", { status: 404 });
  },
});
console.log(`fake model on http://127.0.0.1:${port}`);
