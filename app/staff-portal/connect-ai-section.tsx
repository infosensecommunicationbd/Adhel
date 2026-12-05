"use client";

import { SITE_ORIGIN } from "../../lib/seo/site";

import { Check, Copy } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

/* Settings > Connect AI: how to plug ChatGPT (or Claude) into the staff
   portal's MCP server. The server itself lives at /api/mcp; sign-in happens
   through the OAuth consent screen at /oauth/consent, so the AI works with
   exactly the permissions of the staff account that approves it. */

type ConnectAiSectionProps = {
  onToast: (message: string) => void;
};

const subscribeNever = () => () => {};

export function ConnectAiSection({ onToast }: ConnectAiSectionProps) {
  /* The site's own address, empty during server rendering. */
  const origin = useSyncExternalStore(
    subscribeNever,
    /* Always the Vercel origin: the Cloudflare host serves no OAuth
       documents, so a connector pointed at it can never sign in. */
    () => SITE_ORIGIN,
    () => "",
  );
  const [copied, setCopied] = useState(false);

  const mcpUrl = origin ? `${origin}/api/mcp` : "…/api/mcp";

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      onToast("MCP link copied.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast("Copy failed — select the link text and copy it manually.");
    }
  };

  return (
    <section className="connect-ai" aria-label="Connect AI apps">
      <div className="admin-card">
        <div className="inventory-heading"><h2>Your MCP link</h2></div>
        <p className="form-note">
          Give this link to an AI app that supports MCP connectors. After you
          approve it once, the AI can add and update products, upload pictures,
          manage customers, vendors, and purchase orders, record sales, and
          read every report — everything your own staff account can do.
        </p>
        <div className="connect-ai-url-row">
          <code className="connect-ai-url">{mcpUrl}</code>
          <button type="button" className="table-action" onClick={copyUrl}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>

      <div className="admin-card">
        <div className="inventory-heading"><h2>One-time setup (Supabase)</h2></div>
        <p className="form-note">
          The sign-in behind this link is powered by Supabase. Before the first
          connection, switch these on once in the Supabase dashboard for the
          adhel-mart project:
        </p>
        <ol className="connect-ai-steps">
          <li>
            Open <strong>Authentication → OAuth Server</strong> and enable the
            OAuth 2.1 server.
          </li>
          <li>
            Set the <strong>Authorization Path</strong> to{" "}
            <code>/oauth/consent</code>.
          </li>
          <li>
            Enable <strong>Dynamic Client Registration</strong> so apps like
            ChatGPT can register themselves.
          </li>
          <li>
            In <strong>Authentication → URL Configuration</strong>, make sure
            the Site URL is this website&apos;s address.
          </li>
        </ol>
      </div>

      <div className="admin-card">
        <div className="inventory-heading"><h2>Connect ChatGPT</h2></div>
        <ol className="connect-ai-steps">
          <li>
            In ChatGPT, open <strong>Settings → Apps &amp; Connectors →
            Advanced settings</strong> and turn on{" "}
            <strong>Developer mode</strong> (needs a Plus/Pro/Business plan).
          </li>
          <li>
            Choose <strong>Create connector</strong>, name it{" "}
            <em>Adhel Mart</em>, paste the MCP link above as the server URL,
            and pick <strong>OAuth</strong> as the authentication.
          </li>
          <li>
            ChatGPT opens the Adhel Mart consent screen — sign in with your
            staff email and password and press <strong>Approve</strong>.
          </li>
          <li>
            In a chat, enable the connector under the plus / tools menu, then
            simply ask: &ldquo;add a product called…&rdquo;, &ldquo;upload this
            picture for…&rdquo;, &ldquo;show today&apos;s sales&rdquo;.
          </li>
        </ol>
      </div>

      <div className="admin-card">
        <div className="inventory-heading"><h2>Connect Claude</h2></div>
        <ol className="connect-ai-steps">
          <li>
            In Claude, open <strong>Settings → Connectors → Add custom
            connector</strong>.
          </li>
          <li>Paste the MCP link above and follow the sign-in prompt.</li>
        </ol>
      </div>

      <div className="admin-card">
        <div className="inventory-heading"><h2>Security</h2></div>
        <ul className="connect-ai-steps">
          <li>
            Only <strong>admin</strong> accounts can connect — manager and
            staff sign-ins are refused by the connector.
          </li>
          <li>
            A connected app acts as the admin account that approved it, with
            full portal access. Only approve apps you trust.
          </li>
          <li>
            Access can be withdrawn anytime: change the staff password, or
            deactivate the account under Settings → Staff access.
          </li>
          <li>
            The link itself is useless without a sign-in — sharing it does not
            grant access.
          </li>
        </ul>
      </div>
    </section>
  );
}
