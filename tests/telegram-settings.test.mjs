import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  agentChatIds,
  alertChatIdsOf,
  defaultTelegramSettings,
  telegramSettingsDocument,
  telegramSettingsEquals,
  toTelegramSettings,
} from "../lib/supabase/telegram-settings.ts";
import { alertChatIds } from "../lib/order-alerts.ts";
import { linkCode } from "../lib/telegram-agent.ts";

test("an empty or foreign document maps to the defaults", () => {
  assert.deepEqual(toTelegramSettings(null), defaultTelegramSettings);
  assert.deepEqual(toTelegramSettings({}), defaultTelegramSettings);
  assert.deepEqual(toTelegramSettings({ chats: "nope", alerts_enabled: "yes" }), defaultTelegramSettings);
});

test("chats are read, de-duplicated and trimmed; the pairing code only with its expiry", () => {
  const settings = toTelegramSettings({
    alerts_enabled: false,
    agent_enabled: true,
    chats: [
      { chat_id: 5663989413, title: "  Owner  ", alerts: true, agent: false, linked_at: "2026-11-12T10:00:00+00:00" },
      { chat_id: "-100123", title: "Staff group", alerts: false },
      { chat_id: 5663989413, title: "duplicate" },
      { chat_id: "abc" },
    ],
    pairing_code: "ab12cd",
    pairing_expires_at: "2026-11-12T10:10:00+00:00",
  });
  assert.equal(settings.alertsEnabled, false);
  assert.equal(settings.agentEnabled, true);
  assert.deepEqual(
    settings.chats.map((chat) => [chat.chatId, chat.title, chat.alerts, chat.agent, chat.linkedAt]),
    [
      [5663989413, "Owner", true, false, "2026-11-12T10:00:00+00:00"],
      [-100123, "Staff group", false, true, null],
    ],
  );
  assert.equal(settings.pairingCode, "AB12CD");
  assert.equal(settings.pairingExpiresAt, "2026-11-12T10:10:00+00:00");
  assert.equal(toTelegramSettings({ pairing_code: "AB12CD" }).pairingExpiresAt, null);
  assert.deepEqual(agentChatIds(settings), [-100123]);
  assert.deepEqual(alertChatIdsOf(settings), [], "the master switch is off");
  assert.deepEqual(alertChatIdsOf({ ...settings, alertsEnabled: true }), [5663989413]);
});

test("the saved document carries switches and flags, never the pairing code", () => {
  const settings = toTelegramSettings({
    chats: [{ chat_id: 1, title: "A", alerts: true, agent: true, linked_at: "x" }],
    pairing_code: "ZZZZZZ",
    pairing_expires_at: "2026-11-12T10:10:00+00:00",
  });
  assert.deepEqual(telegramSettingsDocument(settings), {
    alerts_enabled: true,
    agent_enabled: true,
    chats: [{ chat_id: 1, title: "A", alerts: true, agent: true }],
  });
  assert.equal(telegramSettingsEquals(settings, { ...settings, pairingCode: null }), true);
  assert.equal(telegramSettingsEquals(settings, { ...settings, agentEnabled: false }), false);
});

test("an alert names its chats and the route falls back when it names none", () => {
  assert.deepEqual(alertChatIds({ kind: "test", chat_ids: [5663989413, "-100123", "x", 5663989413] }), [5663989413, -100123]);
  assert.deepEqual(alertChatIds({ kind: "test" }), []);
  assert.deepEqual(alertChatIds(null), []);
});

test("the link command yields its code", () => {
  assert.equal(linkCode("/link ab12cd"), "AB12CD");
  assert.equal(linkCode("/link@Ezsiobot AB12CD "), "AB12CD");
  assert.equal(linkCode("/link"), "");
  assert.equal(linkCode("link AB12CD"), null);
  assert.equal(linkCode("/links AB12CD"), null);
});

/* The document is a singleton: every write names its row, or the hosted
   safe-update guard refuses it. Adding a chat is pairing's job alone. */
test("the settings migration writes by id and only pairing adds a chat", async () => {
  const migration = await readFile(
    new URL("../supabase/migrations/20261112000800_telegram_settings.sql", import.meta.url),
    "utf8",
  );
  const updates = migration.match(/update private\.telegram_settings[\s\S]*?;/g) ?? [];
  assert.equal(updates.length, 3, "three updates, each scoped to the singleton row");
  for (const statement of updates) {
    assert.match(statement, /where id = v_id;$/, statement);
  }
  assert.match(migration, /is not linked; link it from Telegram with a pairing code/);
  assert.match(migration, /pairing_expires_at > now\(\)/);
  assert.match(migration, /'chat_ids', private\.telegram_alert_chat_ids\(\)/);
  assert.match(migration, /if not private\.telegram_alerts_enabled\(\) then/);
});

/* The status route is staff-only through a session token and reports
   secrets as present or absent; the webhook links chats only through the
   database's pairing check. */
test("the status route and the webhook keep secrets and pairing on the server", async () => {
  const status = await readFile(new URL("../app/api/telegram/status/route.ts", import.meta.url), "utf8");
  assert.match(status, /authenticateStaffRequest\(/);
  assert.match(status, /new Set\(\["admin", "manager"\]\)/);
  assert.match(status, /Boolean\(token\)/);
  assert.doesNotMatch(status, /secret_token|TELEGRAM_BOT_TOKEN\?\.trim\(\) \?\? ""/);
  const webhook = await readFile(new URL("../app/api/telegram/webhook/route.ts", import.meta.url), "utf8");
  assert.match(webhook, /linkTelegramChat\(/);
  assert.match(webhook, /agentChatIds\(/);
  assert.match(webhook, /agentEnabled/);
});