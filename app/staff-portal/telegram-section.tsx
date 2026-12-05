"use client";

/* Settings › Telegram: the bot's health, the two master switches, the chats
   it alerts and listens to, a pairing code to link another chat, and the
   test alert. Secrets never reach this page: the status route reports them
   as present or absent. Chats are added only from Telegram, by sending the
   bot a pairing code, so nobody can type in an id they do not hold. */

import { Link2, RefreshCw, Save, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import { sendOrderAlertTest, type OrderAlertTestResult } from "../../lib/supabase/order-alerts";
import {
  createTelegramPairingCode,
  defaultTelegramSettings,
  loadTelegramSettings,
  saveTelegramSettings,
  telegramSettingsEquals,
  type TelegramChat,
  type TelegramSettings,
} from "../../lib/supabase/telegram-settings";
import type { DataState } from "./admin-data";

type Props = {
  dataState: DataState;
  onToast: (message: string) => void;
};

type BotStatus = {
  bot: { username: string | null; name: string | null } | null;
  webhook: { url: string; pending: number; lastError: string | null; lastErrorAt: string | null } | null;
  server: {
    botToken: boolean;
    webhookSecret: boolean;
    alertSecret: boolean;
    fallbackChatId: boolean;
    model: string | null;
  };
  agent: { state: "ok" | "failed"; detail: string };
};

const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

async function fetchStatus(): Promise<BotStatus> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again to read the bot status.");
  const response = await fetch("/api/telegram/status", {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const body = (await response.json().catch(() => null)) as (BotStatus & { message?: string }) | null;
  if (!response.ok || !body) {
    throw new Error(body?.message ?? `The status check answered ${response.status}.`);
  }
  return body;
}

export function TelegramSection({ dataState, onToast }: Props) {
  const live = dataState === "live";
  const [saved, setSaved] = useState<TelegramSettings>(defaultTelegramSettings);
  const [draft, setDraft] = useState<TelegramSettings>(defaultTelegramSettings);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [sendingTest, setSendingTest] = useState(false);
  const [lastTest, setLastTest] = useState<OrderAlertTestResult | null>(null);
  const dirty = !telegramSettingsEquals(saved, draft);

  const applyResults = useCallback(
    (
      settingsResult: PromiseSettledResult<TelegramSettings>,
      statusResult: PromiseSettledResult<BotStatus>,
    ) => {
      if (settingsResult.status === "fulfilled") {
        const settings = settingsResult.value;
        setSaved(settings);
        setDraft(settings);
        setPairing(
          settings.pairingCode && settings.pairingExpiresAt
            ? { code: settings.pairingCode, expiresAt: settings.pairingExpiresAt }
            : null,
        );
      } else {
        onToast(
          settingsResult.reason instanceof Error
            ? settingsResult.reason.message
            : "Unable to load the Telegram settings.",
        );
      }
      if (statusResult.status === "fulfilled") {
        setStatus(statusResult.value);
        setStatusError(null);
      } else {
        setStatusError(
          statusResult.reason instanceof Error
            ? statusResult.reason.message
            : "Unable to read the bot status.",
        );
      }
      setLoaded(true);
    },
    [onToast],
  );

  const refresh = useCallback(async () => {
    const [settingsResult, statusResult] = await Promise.allSettled([
      loadTelegramSettings(createClient()),
      fetchStatus(),
    ]);
    applyResults(settingsResult, statusResult);
  }, [applyResults]);

  /* The load finishes in a promise callback, never in the effect body, so
     nothing is set synchronously while React is still rendering. */
  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    void Promise.allSettled([loadTelegramSettings(createClient()), fetchStatus()]).then(
      ([settingsResult, statusResult]) => {
        if (!cancelled) applyResults(settingsResult, statusResult);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [live, applyResults]);

  const setChat = (chatId: number, patch: Partial<TelegramChat>) => {
    setDraft((current) => ({
      ...current,
      chats: current.chats.map((chat) => (chat.chatId === chatId ? { ...chat, ...patch } : chat)),
    }));
  };

  const removeChat = (chatId: number) => {
    setDraft((current) => ({
      ...current,
      chats: current.chats.filter((chat) => chat.chatId !== chatId),
    }));
  };

  const save = async () => {
    if (!live) {
      onToast("Connect to the live database to save the Telegram settings.");
      return;
    }
    setSaving(true);
    try {
      const stored = await saveTelegramSettings(createClient(), draft);
      setSaved(stored);
      setDraft(stored);
      onToast("Telegram settings saved.");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Unable to save the Telegram settings.");
    } finally {
      setSaving(false);
    }
  };

  const pair = async () => {
    if (!live) {
      onToast("Connect to the live database to link a chat.");
      return;
    }
    try {
      const code = await createTelegramPairingCode(createClient());
      setPairing(code);
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Unable to create a pairing code.");
    }
  };

  const sendTest = async () => {
    if (!live) {
      onToast("Connect to the live database to send a test alert.");
      return;
    }
    setSendingTest(true);
    try {
      const result = await sendOrderAlertTest(createClient());
      setLastTest(result);
      onToast("Test alert queued — it should reach Telegram within a few seconds.");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Unable to send the test alert.");
    } finally {
      setSendingTest(false);
    }
  };

  const botHandle = status?.bot?.username ? `@${status.bot.username}` : "the bot";
  const webhookHealthy = Boolean(status?.webhook?.url) && !status?.webhook?.lastError;

  return (
    <section className="connect-ai" aria-label="Telegram">
      <div className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Bot status</h2>
        </div>
        {statusError ? <p className="hero-field-error">{statusError}</p> : null}
        {status ? (
          <ul className="connect-ai-steps">
            <li>
              Bot:{" "}
              {status.bot
                ? `${botHandle}${status.bot.name ? ` (${status.bot.name})` : ""}`
                : "not reachable — check TELEGRAM_BOT_TOKEN on the server"}
            </li>
            <li>
              Messages to the bot:{" "}
              {status.webhook?.url
                ? webhookHealthy
                  ? "arriving"
                  : `registered, last error: ${status.webhook.lastError}`
                : "not registered"}
            </li>
            <li>
              Order alerts:{" "}
              {status.server.alertSecret && status.server.botToken
                ? "configured on the server"
                : "missing server settings"}
              {status.server.fallbackChatId ? " · a fallback chat is set on the server" : ""}
            </li>
            <li>
              Agent account:{" "}
              {status.agent.state === "ok" ? `signed in as ${status.agent.detail}` : status.agent.detail}
            </li>
            <li>Model: {status.server.model ?? "not configured"}</li>
          </ul>
        ) : (
          <p className="form-note">
            {live ? "Checking…" : "Connect to the live database to see the bot status."}
          </p>
        )}
        <button type="button" className="table-action" onClick={() => void refresh()} disabled={!live}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      <div className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Switches</h2>
        </div>
        <div className="payment-toggle-grid">
          <label className={`content-block-toggle payment-toggle${draft.alertsEnabled ? " is-on" : ""}`}>
            <input
              type="checkbox"
              checked={draft.alertsEnabled}
              disabled={!loaded}
              onChange={(event) =>
                setDraft((current) => ({ ...current, alertsEnabled: event.target.checked }))
              }
            />
            Send a Telegram message for every website order
          </label>
          <label className={`content-block-toggle payment-toggle${draft.agentEnabled ? " is-on" : ""}`}>
            <input
              type="checkbox"
              checked={draft.agentEnabled}
              disabled={!loaded}
              onChange={(event) =>
                setDraft((current) => ({ ...current, agentEnabled: event.target.checked }))
              }
            />
            Accept instructions sent to the bot
          </label>
        </div>
      </div>

      <div className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Linked chats</h2>
        </div>
        <p className="form-note">
          Each chat can receive order alerts, give instructions, or both. The chat set on the
          server always receives alerts and may give instructions, even when it is not listed
          here.
        </p>
        {draft.chats.length ? (
          <table className="inventory-table">
            <thead>
              <tr>
                <th>Chat</th>
                <th>Alerts</th>
                <th>Instructions</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {draft.chats.map((chat) => (
                <tr key={chat.chatId}>
                  <td>
                    {chat.title || `Chat ${chat.chatId}`}
                    <br />
                    <small>{chat.chatId}</small>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={chat.alerts}
                      aria-label={`Order alerts for ${chat.title || chat.chatId}`}
                      onChange={(event) => setChat(chat.chatId, { alerts: event.target.checked })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      checked={chat.agent}
                      aria-label={`Instructions from ${chat.title || chat.chatId}`}
                      onChange={(event) => setChat(chat.chatId, { agent: event.target.checked })}
                    />
                  </td>
                  <td>
                    <button type="button" className="table-action" onClick={() => removeChat(chat.chatId)}>
                      <Trash2 size={15} /> Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="form-note">No chats linked yet.</p>
        )}
        <div className="connect-ai-url-row">
          <button type="button" className="table-action" onClick={pair} disabled={!live}>
            <Link2 size={15} /> Link a chat
          </button>
          {pairing ? (
            <span className="hero-slide-flag">
              Send <code>/link {pairing.code}</code> to {botHandle} from that chat before{" "}
              {timeFormat.format(new Date(pairing.expiresAt))}, then press Refresh.
            </span>
          ) : null}
        </div>
      </div>

      <div className="admin-card">
        <div className="inventory-heading content-block-heading">
          <h2>Test alert</h2>
        </div>
        <p className="form-note">
          Sends a test message through the same path a real website order takes, to every chat
          with alerts on.
        </p>
        <div className="connect-ai-url-row">
          <button
            type="button"
            className="admin-primary-button"
            onClick={sendTest}
            disabled={sendingTest || !live}
          >
            <Send size={15} /> {sendingTest ? "Sending…" : "Send a test alert"}
          </button>
          {lastTest ? (
            <span className="hero-slide-flag">
              Queued at {timeFormat.format(new Date(lastTest.queuedAt))} · request #{lastTest.requestId}
            </span>
          ) : null}
        </div>
      </div>

      <div className="hero-save-bar">
        {!live ? (
          <span className="hero-slide-flag">Preview only — connect to the live database to save.</span>
        ) : dirty ? (
          <span className="hero-slide-flag">Unsaved changes</span>
        ) : (
          <span className="hero-slide-flag">Saved</span>
        )}
        <button
          type="button"
          className="admin-primary-button"
          onClick={save}
          disabled={saving || !loaded || !dirty}
        >
          <Save size={15} /> {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </section>
  );
}