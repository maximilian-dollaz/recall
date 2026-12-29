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

// Meeting labels: the speakers ("Name: ...") were there, and "Name: I will X" is Name's action item.
function meetingLabels(all: string) {
  const prompt = all.slice(all.lastIndexOf("\nMeeting: ")); // the meeting itself, not the instructions
  const lines = [...prompt.matchAll(/^(?:\[[\d:]+\]\s*)?([A-Z][A-Za-z]+(?: [A-Z][a-z]+)?): (.+)$/gm)];
  const attendees = [...new Set(lines.map((m) => m[1]))].filter((n) => !/^(Speaker|Date|With|From|Saved|Meeting|Title)/.test(n));
  const actions = lines.map((m) => ({ who: m[1], what: /\bI(?:'ll| will) (.+?)[.!]?$/i.exec(m[2])?.[1] ?? "" })).filter((a) => a.what && attendees.includes(a.who));
  return { attendees, topics: ["qa"], decisions: [], actions, next_step: actions[0]?.what ?? "", speakers: {}, talk: /\b(dating|my health|my family)\b/i.test(prompt) ? "personal" : /\bmy birthday\b/i.test(prompt) ? "mixed" : "work" };
}

function answer(messages: { role: string; content: string }[], json: boolean): string {
  const prompt = messages.map((m) => m.content).join("\n\n");
  if (prompt.includes('"talk": "work" or "personal" or "mixed"')) return JSON.stringify(meetingLabels(prompt));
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
    if (path === "/api/tags" || path === "/") return Response.json({ models: [{ name: "qwen3:8b" }, { name: "gemma3:4b" }, { name: "nomic-embed-text" }] });
    return new Response("not found", { status: 404 });
  },
});
console.log(`fake model on http://127.0.0.1:${port}`);
