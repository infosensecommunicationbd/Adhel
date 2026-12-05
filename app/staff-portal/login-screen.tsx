"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { ArrowLeft, Check, RefreshCw, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import type { DataState } from "./admin-data";

export function StaffLoginScreen({
  state,
  onPasswordSignIn,
  onEmailLink,
}: {
  state: DataState;
  onPasswordSignIn: (email: string, password: string) => Promise<void>;
  onEmailLink: (email: string) => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checking = state === "checking";
  const live = state === "sign_in";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError("Enter the staff email.");
      return;
    }

    if (!live) return;

    setBusy(true);
    try {
      if (password) {
        await onPasswordSignIn(normalized, password);
      } else {
        await onEmailLink(normalized);
        setNotice("Check your email for the secure sign-in link.");
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Sign in failed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="staff-login-shell">
      <form className="staff-login-card" onSubmit={handleSubmit}>
        <img src="/adhel-logo.png" width={174} height={32} alt="Adhel Mart" />
        <span className="staff-login-badge">
          <ShieldCheck size={14} /> Staff portal
        </span>
        <h1>Sign in</h1>
        <p>
          {checking
            ? "Connecting…"
            : live
              ? "Password, or leave blank for an email link."
              : "Use the staff account to continue."}
        </p>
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
            placeholder={live ? "Optional — blank for email link" : ""}
          />
        </label>
        {error ? <div className="staff-login-error">{error}</div> : null}
        {notice ? (
          <div className="form-success">
            <Check size={15} />
            {notice}
          </div>
        ) : null}
        <button type="submit" disabled={checking || busy}>
          {checking
            ? "Checking…"
            : busy
              ? "Working…"
              : live && !password
                ? "Send email link"
                : "Sign in"}
        </button>
        <Link href="/" className="staff-login-back">
          <ArrowLeft size={14} /> Back to store
        </Link>
      </form>
    </div>
  );
}

export function StaffUnavailableScreen({
  message,
  onRetry,
}: {
  message?: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="staff-login-shell">
      <div className="staff-login-card" role="alert">
        <img src="/adhel-logo.png" width={174} height={32} alt="Adhel Mart" />
        <span className="staff-login-badge">
          <ShieldCheck size={14} /> Staff portal
        </span>
        <h1>Portal unavailable</h1>
        <p>
          {message ||
            "Live staff data could not be reached, and there is no verified cached workspace on this device."}
        </p>
        <button type="button" onClick={onRetry}>
          <RefreshCw size={15} /> Retry connection
        </button>
        <Link href="/" className="staff-login-back">
          <ArrowLeft size={14} /> Back to store
        </Link>
      </div>
    </div>
  );
}
