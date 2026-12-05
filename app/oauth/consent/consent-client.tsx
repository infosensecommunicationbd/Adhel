"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import { Check, ShieldCheck, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "../../../lib/supabase/client";
import { isSupabaseConfigured } from "../../../lib/supabase/env";

type AuthorizationDetails = {
  authorization_id: string;
  redirect_uri: string;
  scope: string;
  client: { id: string; name: string; uri: string; logo_uri: string };
  user: { id: string; email: string };
};

type Stage =
  | "loading"
  | "sign_in"
  | "consent"
  | "deciding"
  | "redirecting"
  | "error";

/* Human wording for the standard OAuth scopes Supabase supports. */
const scopeLabels: Record<string, string> = {
  openid: "Confirm your identity",
  email: "See your email address",
  profile: "See your basic profile",
  phone: "See your phone number",
};

export function ConsentClient({ authorizationId }: { authorizationId: string }) {
  /* Problems knowable before any async work start (and server-render) as the
     error state, so the effect below never sets state synchronously. */
  const initialProblem = !authorizationId
    ? "Missing authorization_id. Start again from the connecting app."
    : !isSupabaseConfigured()
      ? "Supabase is not configured on this deployment."
      : "";
  const [stage, setStage] = useState<Stage>(
    initialProblem ? "error" : "loading",
  );
  const [details, setDetails] = useState<AuthorizationDetails | null>(null);
  const [error, setError] = useState(initialProblem);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);

  const loadDetails = useCallback(async () => {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      setStage("sign_in");
      return;
    }
    const { data, error: detailsError } =
      await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
    if (detailsError || !data) {
      setError(
        detailsError?.message ??
          "This authorization request is invalid or has expired.",
      );
      setStage("error");
      return;
    }
    if (!("authorization_id" in data)) {
      /* Consent was already given for this app; finish the flow. */
      setStage("redirecting");
      window.location.href = data.redirect_url;
      return;
    }
    setDetails(data as AuthorizationDetails);
    setStage("consent");
  }, [authorizationId]);

  useEffect(() => {
    if (initialProblem) return;
    const timer = setTimeout(() => {
      void loadDetails();
    }, 0);
    return () => clearTimeout(timer);
  }, [initialProblem, loadDetails]);

  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setSigningIn(true);
    setError("");
    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setSigningIn(false);
    if (signInError) {
      setError(signInError.message);
      return;
    }
    setStage("loading");
    void loadDetails();
  };

  const decide = async (approve: boolean) => {
    setStage("deciding");
    setError("");
    const supabase = createClient();
    const { data, error: decisionError } = approve
      ? await supabase.auth.oauth.approveAuthorization(authorizationId)
      : await supabase.auth.oauth.denyAuthorization(authorizationId);
    if (decisionError || !data) {
      setError(decisionError?.message ?? "The decision could not be recorded.");
      setStage("consent");
      return;
    }
    setStage("redirecting");
    window.location.href = data.redirect_url;
  };

  return (
    <div className="staff-login-shell">
      <div className="staff-login-card">
        <img src="/adhel-logo.png" width={174} height={32} alt="Adhel Mart" />
        <span className="staff-login-badge">
          <Sparkles size={14} /> Connect an app
        </span>

        {stage === "loading" && (
          <>
            <h1>One moment</h1>
            <p>Checking the connection request…</p>
          </>
        )}

        {stage === "redirecting" && (
          <>
            <h1>All set</h1>
            <p>Sending you back to the app…</p>
          </>
        )}

        {stage === "error" && (
          <>
            <h1>Connection problem</h1>
            <div className="staff-login-error">{error}</div>
          </>
        )}

        {stage === "sign_in" && (
          <form onSubmit={handleSignIn} className="consent-form">
            <h1>Sign in</h1>
            <p>Use the staff account to continue.</p>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoFocus
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            {error ? <div className="staff-login-error">{error}</div> : null}
            <button type="submit" disabled={signingIn}>
              {signingIn ? "Signing in…" : "Sign in"}
            </button>
          </form>
        )}

        {(stage === "consent" || stage === "deciding") && details && (
          <>
            <h1>Allow {details.client.name}?</h1>
            <p>
              <strong>{details.client.name}</strong> wants to use the Adhel
              Mart staff portal as <strong>{details.user.email}</strong>.
            </p>
            <div className="consent-scopes">
              <span className="consent-scopes-title">
                <ShieldCheck size={14} /> This app will be able to
              </span>
              <ul>
                <li>
                  Manage products, stock, customers, vendors, purchase orders,
                  sales, and reports — everything this staff account can do.
                </li>
                {details.scope
                  .split(" ")
                  .filter(Boolean)
                  .map((scope) => (
                    <li key={scope}>{scopeLabels[scope] ?? scope}</li>
                  ))}
              </ul>
            </div>
            {error ? <div className="staff-login-error">{error}</div> : null}
            <div className="consent-actions">
              <button
                type="button"
                className="consent-deny"
                onClick={() => decide(false)}
                disabled={stage === "deciding"}
              >
                Deny
              </button>
              <button
                type="button"
                className="consent-approve"
                onClick={() => decide(true)}
                disabled={stage === "deciding"}
              >
                {stage === "deciding" ? (
                  "Working…"
                ) : (
                  <>
                    <Check size={15} /> Approve
                  </>
                )}
              </button>
            </div>
            <span className="consent-redirect-note">
              Returns to {details.redirect_uri}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
