import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  agentMaxToolRounds,
  agentSystemPrompt,
  chunkTelegramText,
  helpText,
  isAllowedChat,
  isHelpCommand,
  ownerConfirmed,
  readTelegramUpdate,
  readToolArguments,
  summariseActions,
  telegramChunkMaxChars,
  toOllamaTools,
  toolNeedsConfirmation,
} from "../lib/telegram-agent.ts";

function update(overrides = {}) {
  return {
    update_id: 378908995,
    message: {
      message_id: 1422,
      from: { id: 5663989413, is_bot: false, first_name: "Owner", username: "owner" },
      chat: { id: 5663989413, type: "private" },
      date: 1794425798,
      text: "  what is in order ORD-2026-010063  ",
      ...overrides,
    },
  };
}

test("a text message is read; anything else is ignored", () => {
  const incoming = readTelegramUpdate(update());
  assert.deepEqual(incoming, {
    updateId: 378908995,
    chatId: 5663989413,
    messageId: 1422,
    text: "what is in order ORD-2026-010063",
    senderName: "Owner",
    chatTitle: "Owner",
  });
  const group = readTelegramUpdate(update({ chat: { id: -100123, type: "supergroup", title: "Adhel staff" } }));
  assert.equal(group.chatId, -100123);
  assert.equal(group.chatTitle, "Adhel staff");
  assert.equal(readTelegramUpdate(update({ text: "   " })), null);
  assert.equal(readTelegramUpdate(update({ text: undefined, photo: [{}] })), null);
  assert.equal(readTelegramUpdate({ update_id: 1, edited_message: update().message }), null);
  assert.equal(readTelegramUpdate(null), null);
  assert.equal(readTelegramUpdate({ update_id: "1", message: update().message }), null);
  const unnamed = readTelegramUpdate(update({ from: { id: 1 } }));
  assert.equal(unnamed.senderName, "the owner");
  const longText = readTelegramUpdate(update({ text: "x".repeat(9000) }));
  assert.equal(longText.text.length, 4000);
});

test("only the configured chat is answered", () => {
  assert.equal(isAllowedChat(5663989413, "5663989413"), true);
  assert.equal(isAllowedChat(5663989413, " 1, 5663989413 "), true);
  assert.equal(isAllowedChat(5663989413, "-100123"), false);
  assert.equal(isAllowedChat(5663989413, ""), false);
  assert.equal(isAllowedChat(5663989413, undefined), false);
  assert.equal(isHelpCommand("/start"), true);
  assert.equal(isHelpCommand("/help@Ezsiobot"), true);
  assert.equal(isHelpCommand("help me find rice"), false);
});

test("removing, cancelling and locking wait for the word confirm; reads and edits do not", () => {
  assert.ok(toolNeedsConfirmation("delete_product", {}));
  assert.ok(toolNeedsConfirmation("delete_forever", {}));
  assert.ok(toolNeedsConfirmation("empty_trash", {}));
  assert.ok(toolNeedsConfirmation("clear_stock_history", {}));
  assert.ok(toolNeedsConfirmation("dispose_damaged_stock", {}));
  assert.ok(toolNeedsConfirmation("set_staff_access", {}));
  assert.ok(toolNeedsConfirmation("set_maintenance_mode", { enabled: false }));
  assert.ok(toolNeedsConfirmation("update_order_status", { status: "Cancelled" }));
  assert.ok(toolNeedsConfirmation("update_order_status", { status: "refunded" }));
  assert.ok(toolNeedsConfirmation("set_purchase_order_status", { status: "cancelled" }));
  assert.equal(toolNeedsConfirmation("update_order_status", { status: "processing" }), null);
  assert.equal(toolNeedsConfirmation("list_orders", {}), null);
  assert.equal(toolNeedsConfirmation("update_product", { sku: "X", price: 10 }), null);
  assert.equal(toolNeedsConfirmation("restore_from_trash", {}), null);
  assert.equal(toolNeedsConfirmation("create_sale", {}), null);
  assert.equal(ownerConfirmed("confirm"), true);
  assert.equal(ownerConfirmed("Yes, CONFIRMED, go ahead"), true);
  assert.equal(ownerConfirmed("cancel order 10063"), false);
  assert.equal(ownerConfirmed("I am not confirming yet"), false);
});

test("tool arguments arrive as an object or as JSON text", () => {
  assert.deepEqual(readToolArguments({ sku: "A" }), { sku: "A" });
  assert.deepEqual(readToolArguments('{"sku":"A","quantity":2}'), { sku: "A", quantity: 2 });
  assert.deepEqual(readToolArguments("not json"), {});
  assert.deepEqual(readToolArguments(null), {});
  assert.deepEqual(readToolArguments([1, 2]), {});
});

test("the MCP tool list becomes Ollama function tools unchanged", () => {
  const tools = toOllamaTools([
    { name: "list_orders", description: "Orders.", inputSchema: { type: "object", properties: {} } },
  ]);
  assert.deepEqual(tools, [
    {
      type: "function",
      function: {
        name: "list_orders",
        description: "Orders.",
        parameters: { type: "object", properties: {} },
      },
    },
  ]);
  assert.ok(agentMaxToolRounds >= 4 && agentMaxToolRounds <= 12);
});

test("replies are cut at line breaks into messages Telegram accepts", () => {
  assert.deepEqual(chunkTelegramText("  "), []);
  assert.deepEqual(chunkTelegramText("one\ntwo"), ["one\ntwo"]);
  const lines = Array.from({ length: 300 }, (_, index) => `line ${index + 1} ${"x".repeat(30)}`);
  const chunks = chunkTelegramText(lines.join("\n"));
  assert.ok(chunks.length >= 3, `only ${chunks.length} chunks`);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= telegramChunkMaxChars);
    assert.doesNotMatch(chunk, /^\n|\n$/);
  }
  assert.equal(chunks.join("\n"), lines.join("\n"));
  const giant = chunkTelegramText("y".repeat(9000), 4000);
  assert.deepEqual(giant.map((piece) => piece.length), [4000, 4000, 1000]);
});

test("the prompt carries the connector's guidance and the confirm rule", () => {
  const prompt = agentSystemPrompt({
    instructions: "Manage the Adhel Mart grocery store.",
    agentEmail: "agent@example.com",
    ownerName: "Owner",
    now: new Date("2026-11-12T10:00:00Z"),
  });
  assert.match(prompt, /Manage the Adhel Mart grocery store\./);
  assert.match(prompt, /agent@example\.com/);
  assert.match(prompt, /reply "confirm"/);
  assert.match(prompt, /no Markdown/);
  assert.match(prompt, /Thursday,? 12 November 2026/);
  assert.match(helpText(), /plain words/);
  assert.equal(summariseActions([]), "");
  assert.equal(
    summariseActions([
      { name: "update_order_status", ok: true, note: "" },
      { name: "delete_order", ok: false, note: "needs confirm" },
    ]),
    "Actions: ✓ update_order_status · ✗ delete_order (needs confirm)",
  );
});

/* The webhook must check Telegram's secret before anything else, answer only
   the owner's chat, claim each update before acting, run the agent as a real
   admin through the MCP's own check, and hold no service key. */
test("the webhook verifies the secret, the chat and the account before acting", async () => {
  const route = await readFile(
    new URL("../app/api/telegram/webhook/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /x-telegram-bot-api-secret-token/);
  assert.match(route, /secretsMatch\(/);
  assert.match(route, /isAllowedChat\(/);
  assert.match(route, /claimTelegramUpdate\(/);
  assert.match(route, /signInAgent\(/);
  assert.match(route, /export const maxDuration = 60;/);
  assert.doesNotMatch(route, /SERVICE_ROLE/i);
  assert.doesNotMatch(route, /NEXT_PUBLIC_/);
});

/* Every tool the agent can run is the MCP's own list, through findTool, and
   the destructive ones pass the confirm gate. The connector and the agent
   read the same instructions. */
test("the agent runs the MCP tool list through the confirm gate", async () => {
  const agent = await readFile(new URL("../lib/telegram/agent.ts", import.meta.url), "utf8");
  assert.match(agent, /import \{ findTool, mcpTools \} from "\.\.\/mcp\/tools";/);
  assert.match(agent, /toOllamaTools\(mcpTools\)/);
  assert.match(agent, /toolNeedsConfirmation\(name, args\)/);
  assert.match(agent, /MCP_INSTRUCTIONS/);
  assert.match(agent, /authenticateStaffRequest\(/);
  assert.match(agent, /new Set\(\["admin"\]\)/);
  assert.doesNotMatch(agent, /createClient\(/);
  const mcpRoute = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(mcpRoute, /MCP_INSTRUCTIONS/);
  assert.doesNotMatch(mcpRoute, /const INSTRUCTIONS =/);
});