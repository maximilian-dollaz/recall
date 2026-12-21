// The Claude Code session saver (tools/claude-code-save.ts): only the conversation, in order, titled, and short ones skipped.
import { test, expect } from "bun:test";
import { turnsOf, chatMarkdown, titleOf, MIN_TURNS } from "../tools/claude-code-save.ts";

const L = (o: unknown) => JSON.stringify(o);
const jsonl = [
  L({ type: "summary", summary: "Plan the AI chats feature" }),
  L({ type: "user", message: { role: "user", content: "Help me save chats into Recall" } }),
  L({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Sure." }, { type: "tool_use", name: "Bash", input: {} }] } }),
  L({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "secret output" }] } }),
  L({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Done reading." }] } }),
  L({ type: "user", isMeta: true, message: { role: "user", content: "<system-reminder>x</system-reminder>" } }),
  L({ type: "user", message: { role: "user", content: "<command-name>/clear</command-name>" } }),
  L({ type: "user", message: { role: "user", content: "Now add a review" } }),
  "not json",
].join("\n");

test("keeps only what was said, merges a reply split around tool calls, drops tool output and plumbing", () => {
  const t = turnsOf(jsonl);
  expect(t.summary).toBe("Plan the AI chats feature");
  expect(t.turns).toEqual([{ who: "Me", text: "Help me save chats into Recall" }, { who: "Claude", text: "Sure.\n\nDone reading." }, { who: "Me", text: "Now add a review" }]);
  const md = chatMarkdown(t, "recall");
  expect(md.startsWith("## Summary\n\nA Claude Code session in recall: Plan the AI chats feature.")).toBe(true);
  expect(md).toContain("**Me:** Help me save chats into Recall\n\n**Claude Code:** Sure.");
  expect(md).not.toContain("secret output");
  expect(titleOf(t)).toBe("Plan the AI chats feature");
  expect(titleOf({ turns: t.turns })).toBe("Help me save chats into Recall");
  expect(t.turns.filter((x) => x.who === "Me").length).toBeLessThan(MIN_TURNS); // this one is too short to send
});
