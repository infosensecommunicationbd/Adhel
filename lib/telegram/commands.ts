import "server-only";

/* Runs the bot's model-free commands through the MCP tool handlers, as the
   agent's admin session, and hands back the text to send. Nothing here
   touches the model: these keep working when the host is down or unpaid. */

import { findTool } from "../mcp/tools";
import type { McpContext } from "../mcp/auth";
import {
  botCommandStatuses,
  formatDailyReport,
  formatOrderDetail,
  formatOrdersList,
  type BotCommand,
} from "../telegram-commands";

async function run(ctx: McpContext, name: string, args: Record<string, unknown>): Promise<unknown> {
  const tool = findTool(name);
  if (!tool) throw new Error(`There is no tool called ${name}.`);
  return tool.handler(ctx, args);
}

export async function runBotCommand(ctx: McpContext, command: BotCommand): Promise<string> {
  try {
    switch (command.name) {
      case "orders":
        return formatOrdersList(await run(ctx, "list_orders", { page_size: 50 }));
      case "today":
        return formatDailyReport(await run(ctx, "get_daily_report", {}));
      case "order":
        if (!command.order) {
          return "Send /order followed by the order number, for example /order ORD-2026-010063.";
        }
        return formatOrderDetail(await run(ctx, "get_order", { order: command.order }));
      case "status": {
        if (!command.order || !command.status) {
          return "Send /status <order number> <paid|processing|fulfilled|cancelled>.";
        }
        if (!(botCommandStatuses as readonly string[]).includes(command.status)) {
          return `"${command.status}" is not a status I can set. Use paid, processing, fulfilled or cancelled.`;
        }
        if (command.status === "cancelled" && !command.confirmed) {
          return `Cancelling ${command.order} releases its stock and cannot be undone from here. To go ahead, send: /status ${command.order} cancelled confirm`;
        }
        const result = (await run(ctx, "update_order_status", {
          order: command.order,
          status: command.status,
          note: command.status === "cancelled" ? "Cancelled by the shop" : "Updated from Telegram",
        })) as { order_number?: string };
        return `${result.order_number ?? command.order} is now ${command.status}.`;
      }
    }
  } catch (error) {
    return `I could not do that: ${error instanceof Error ? error.message : String(error)}`;
  }
}