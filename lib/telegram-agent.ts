/* The Telegram side of the shop agent, kept free of runtime imports so the
 * node test can load it: reading an update, deciding which instructions
 * need an explicit "confirm", shaping the model's tool list, and cutting a
 * reply into messages Telegram accepts. The model call and the tools
 * themselves live in lib/telegram/agent.ts.
 */

export type TelegramIncoming = {
  updateId: number;
  chatId: number;
  messageId: number | null;
  text: string;
  senderName: string;
  /* A group's title, or the sender's name in a private chat: what the
     linked-chats list calls it. */
  chatTitle: string;
};

/* Telegram refuses a message past 4096 characters; the headroom keeps the
   actions footer safe. */
export const telegramChunkMaxChars = 4000;
export const agentMaxHistoryTurns = 20;
export const agentMaxToolRounds = 8;
export const agentMaxToolResultChars = 16_000;
export const agentMaxInputChars = 4000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/* A text message out of Telegram's update envelope. Edits, photos, stickers,
   joins and the rest are null: the agent answers words only. */
export function readTelegramUpdate(raw: unknown): TelegramIncoming | null {
  const update = record(raw);
  const updateId = integer(update.update_id);
  const message = record(update.message);
  const chat = record(message.chat);
  const chatId = integer(chat.id);
  const text = typeof message.text === "string" ? message.text.trim() : "";
  if (updateId === null || chatId === null || !text) return null;
  const from = record(message.from);
  const fullName = [from.first_name, from.last_name]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(" ");
  const senderName =
    fullName || (typeof from.username === "string" && from.username) || "the owner";
  const chatTitle =
    typeof chat.title === "string" && chat.title.trim() ? chat.title.trim().slice(0, 80) : senderName;
  return {
    updateId,
    chatId,
    messageId: integer(message.message_id),
    text: text.slice(0, agentMaxInputChars),
    senderName,
    chatTitle,
  };
}

/* "/link AB12CD" gives "AB12CD"; "/link" alone gives "" so the bot can say
   what is missing; anything else is null. */
export function linkCode(text: string): string | null {
  const match = /^\/link(@\w+)?(?:\s+(\S+))?\s*$/i.exec(text.trim());
  if (!match) return null;
  return (match[2] ?? "").toUpperCase();
}

/* TELEGRAM_CHAT_ID, optionally a comma-separated list. Anyone else who finds
   the bot is ignored without a reply. */
export function isAllowedChat(chatId: number, configured: string | undefined | null): boolean {
  if (!configured) return false;
  return configured
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .some((entry) => entry === String(chatId));
}

export function isHelpCommand(text: string): boolean {
  return /^\/(start|help)(@\w+)?\b/i.test(text.trim());
}

/* The word that unlocks a destructive tool for the message it appears in. */
export function ownerConfirmed(text: string): boolean {
  return /\bconfirm(ed)?\b/i.test(text);
}

/* Why a tool call must wait for the owner's "confirm", or null when it may
   run at once. Reads and ordinary edits never wait; anything that removes,
   cancels, wipes or locks does. */
export function toolNeedsConfirmation(name: string, args: Record<string, unknown>): string | null {
  if (name.startsWith("delete_") || name === "empty_trash") {
    return `${name} removes data.`;
  }
  if (name === "clear_stock_history" || name === "dispose_damaged_stock") {
    return `${name} cannot be undone.`;
  }
  if (name === "set_staff_access" || name === "set_maintenance_mode") {
    return `${name} changes who can use the shop.`;
  }
  const status = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";
  if (
    (name === "update_order_status" || name === "set_purchase_order_status") &&
    (status === "cancelled" || status === "canceled" || status === "refunded")
  ) {
    return `${name} to ${status} releases stock and cannot be reversed from here.`;
  }
  return null;
}

/* Ollama hands arguments back as an object, occasionally as a JSON string. */
export function readToolArguments(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return record(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return record(value);
}

export type AgentToolDefinition = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/* The MCP tool list in the shape Ollama's chat API takes. */
export function toOllamaTools(
  tools: ReadonlyArray<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }>,
): AgentToolDefinition[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
}

export type AgentAction = { name: string; ok: boolean; note: string };

/* The footer under a reply: what ran and what refused, so the owner can hold
   the model's words against the record. */
export function summariseActions(actions: AgentAction[]): string {
  if (!actions.length) return "";
  return (
    "Actions: " +
    actions
      .map((action) => `${action.ok ? "✓" : "✗"} ${action.name}${action.note ? ` (${action.note})` : ""}`)
      .join(" · ")
  );
}

/* Splits at line breaks so a list is never cut mid-item; a single line
   longer than the limit is cut hard. */
export function chunkTelegramText(text: string, max = telegramChunkMaxChars): string[] {
  const body = text.trim();
  if (!body) return [];
  const chunks: string[] = [];
  let current = "";
  for (const line of body.split("\n")) {
    const pieces = line.length <= max ? [line] : (line.match(new RegExp(`.{1,${max}}`, "g")) ?? []);
    for (const piece of pieces) {
      const candidate = current ? `${current}\n${piece}` : piece;
      if (candidate.length > max) {
        chunks.push(current);
        current = piece;
      } else {
        current = candidate;
      }
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

export function helpText(): string {
  return [
    "Adhel Mart shop agent. Tell me what to do in plain words, for example:",
    "• show today's sales",
    "• what is in order ORD-2026-010063",
    "• mark ORD-2026-010063 as processing",
    "• how much Rupchanda 5 L is in stock",
    "• add a coupon WELCOME10 for 10% off",
    "",
    "I can do everything the staff portal's AI connector can. Deleting, cancelling and a few other actions will ask you to reply \"confirm\" first.",
  ].join("\n");
}

export function agentSystemPrompt(input: {
  instructions: string;
  agentEmail: string;
  ownerName: string;
  now: Date;
}): string {
  const today = input.now.toLocaleDateString("en-GB", {
    timeZone: "Asia/Dhaka",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return [
    `You are the Adhel Mart shop agent, talking with the shop owner (${input.ownerName}) over Telegram. You are signed in as ${input.agentEmail}, an admin of the staff portal, and your tools are the same ones the staff portal and the MCP connector use.`,
    "",
    input.instructions,
    "",
    "How to work:",
    "- Do what the owner asks by calling tools. Never report a change as done unless the tool call succeeded, and never invent a product, order, price or stock figure: look it up.",
    "- Orders are identified by order number (ORD-...), products by SKU. When the owner's words could match more than one record, list the candidates and ask which one.",
    "- These actions need the owner's explicit confirmation before they run: deleting anything, emptying the trash, cancelling or refunding an order, clearing stock history, disposing of damaged stock, changing staff access, switching maintenance mode. For them, say exactly what you are about to do and ask the owner to reply \"confirm\". The tool refuses until that word has been sent; call it again once it has.",
    "- Reply in plain text for a phone screen: short lines, no Markdown, no tables, no code blocks. Lead with what was done or found, then the figures that matter. Amounts are in BDT, written with ৳. Times are Asia/Dhaka.",
    "- When a tool returns an error, tell the owner what it said and what could fix it.",
    `- Today is ${today}.`,
  ].join("\n");
}