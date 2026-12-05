"use client";

/* Settings > Backup: the whole shop in one file, for moving to another
   Supabase project — every table plus every uploaded picture. Download here,
   point the site at the new project, run the migrations, sign in, restore.

   Restoring REPLACES what the signed-in server holds, so the button stays
   disabled until the word "replace" is typed. Both directions are admin-only:
   the RPCs refuse anyone else regardless of what this screen shows. */

import { DatabaseBackup, Download, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { backupFileName, manifestSummary } from "../../lib/backup";
import {
  exportFullBackup,
  openBackupArchive,
  restoreFullBackup,
  type BackupArchive,
  type RestoreResult,
} from "../../lib/supabase/backup";
import { createClient } from "../../lib/supabase/client";
import { getPublicSupabaseConfig } from "../../lib/supabase/env";
import type { DataState } from "./admin-data";

type BackupSectionProps = {
  dataState: DataState;
  onToast: (message: string) => void;
};

export function BackupSection({ dataState, onToast }: BackupSectionProps) {
  const [busy, setBusy] = useState<"export" | "restore" | null>(null);
  const [progress, setProgress] = useState("");
  const [pending, setPending] = useState<BackupArchive | null>(null);
  const [confirmWord, setConfirmWord] = useState("");
  const [result, setResult] = useState<RestoreResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (dataState !== "live") {
    return (
      <section className="admin-card admin-empty-state" aria-label="Backup">
        Backup needs the live database. Connect Supabase and sign in again to
        download or restore a backup.
      </section>
    );
  }

  const download = async () => {
    setBusy("export");
    setResult(null);
    try {
      const { url } = getPublicSupabaseConfig();
      const { archive, manifest } = await exportFullBackup(
        createClient(),
        url,
        setProgress,
      );
      const blob = new Blob([archive as unknown as BlobPart], {
        type: "application/zip",
      });
      /* Same shape as lib/csv.ts downloadCsv: an anchor that was never in the
         document does not reliably start a download in Firefox, and revoking
         the object URL in the same tick can cancel the one that did start. */
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = backupFileName(new Date(manifest.createdAt));
      link.hidden = true;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      const summary = manifestSummary(manifest);
      onToast(
        `Backup ready: ${summary.rows.toLocaleString("en-US")} rows and ${summary.files} pictures.`,
      );
    } catch (error) {
      onToast(
        error instanceof Error ? error.message : "The backup could not be made.",
      );
    } finally {
      setBusy(null);
      setProgress("");
    }
  };

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setResult(null);
    setConfirmWord("");
    try {
      setPending(await openBackupArchive(await file.arrayBuffer()));
    } catch (error) {
      setPending(null);
      onToast(
        error instanceof Error ? error.message : "That file could not be read.",
      );
    }
  };

  const restore = async () => {
    if (!pending) return;
    setBusy("restore");
    try {
      const { url } = getPublicSupabaseConfig();
      const outcome = await restoreFullBackup(
        createClient(),
        url,
        pending,
        setProgress,
      );
      setResult(outcome);
      setPending(null);
      setConfirmWord("");
      const rows = Object.values(outcome.tables).reduce(
        (sum, count) => sum + count,
        0,
      );
      onToast(
        `Restore complete: ${rows.toLocaleString("en-US")} rows and ${outcome.uploaded} pictures.`,
      );
    } catch (error) {
      onToast(
        error instanceof Error ? error.message : "The restore failed.",
      );
    } finally {
      setBusy(null);
      setProgress("");
    }
  };

  const summary = pending ? manifestSummary(pending.manifest) : null;

  return (
    <section className="connect-ai" aria-label="Backup and restore">
      <div className="admin-card">
        <div className="inventory-heading"><h2>Download a full backup</h2></div>
        <p className="form-note">
          One .zip file with everything: products, stock and its full history,
          orders, customers, vendors, purchase orders, reports data, storefront
          settings — and every uploaded picture. Keep it somewhere safe; it is
          also the file you restore on a new server.
        </p>
        <div className="form-actions">
          <button
            type="button"
            className="admin-primary-button"
            disabled={busy !== null}
            onClick={() => void download()}
          >
            <Download size={16} />
            {busy === "export" ? "Preparing backup…" : "Download backup"}
          </button>
        </div>
        {busy === "export" && progress ? (
          <p className="form-note" role="status">{progress}</p>
        ) : null}
      </div>

      <div className="admin-card">
        <div className="inventory-heading"><h2>Moving to another server</h2></div>
        <ol className="connect-ai-steps">
          <li>Download a backup here first.</li>
          <li>
            Create the new Supabase project and apply this repository&apos;s
            migrations to it (<code>supabase db push</code>), which also
            creates the three picture buckets.
          </li>
          <li>
            Point the site at the new project (<code>NEXT_PUBLIC_SUPABASE_URL</code>{" "}
            and <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>) and deploy.
          </li>
          <li>
            Sign in there with your admin email — create the account first in
            Supabase Auth if it does not exist yet.
          </li>
          <li>Open this page on the new server and restore the file below.</li>
        </ol>
        <p className="form-note">
          Staff sign-ins are matched by email: anyone who signs up on the new
          server with the same email keeps their role and history. Passwords
          never travel in the backup.
        </p>
      </div>

      <div className="admin-card">
        <div className="inventory-heading"><h2>Restore a backup</h2></div>
        <p className="form-note">
          Restoring replaces everything this server currently holds with the
          contents of the file — data and pictures alike. There is no undo.
        </p>
        <div className="form-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            style={{ display: "none" }}
            onChange={(event) => void pickFile(event)}
          />
          <button
            type="button"
            className="admin-primary-button"
            disabled={busy !== null}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={16} />
            Choose backup file
          </button>
        </div>

        {pending && summary ? (
          <>
            <p className="form-note">
              Backup from{" "}
              <strong>
                {new Date(pending.manifest.createdAt).toLocaleString("en-GB")}
              </strong>{" "}
              of <strong>{pending.manifest.storageUrl}</strong>:{" "}
              {summary.rows.toLocaleString("en-US")} rows across{" "}
              {summary.tables} tables, plus {summary.files} pictures.
            </p>
            <label className="field-label" htmlFor="backup-confirm">
              Type <strong>replace</strong> to confirm that everything on this
              server will be overwritten
            </label>
            <input
              id="backup-confirm"
              type="text"
              value={confirmWord}
              autoComplete="off"
              onChange={(event) => setConfirmWord(event.target.value)}
            />
            <div className="form-actions">
              <button
                type="button"
                className="admin-primary-button"
                disabled={
                  busy !== null || confirmWord.trim().toLowerCase() !== "replace"
                }
                onClick={() => void restore()}
              >
                <DatabaseBackup size={16} />
                {busy === "restore" ? "Restoring…" : "Replace this server's data"}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setPending(null);
                  setConfirmWord("");
                }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : null}
        {busy === "restore" && progress ? (
          <p className="form-note" role="status">{progress}</p>
        ) : null}

        {result ? (
          <p className="form-note" role="status">
            Restored{" "}
            {Object.values(result.tables)
              .reduce((sum, count) => sum + count, 0)
              .toLocaleString("en-US")}{" "}
            rows and {result.uploaded} pictures.
            {result.failedUploads.length
              ? ` ${result.failedUploads.length} picture(s) could not be uploaded: ${result.failedUploads.slice(0, 5).join(", ")}${result.failedUploads.length > 5 ? "…" : ""}`
              : ""}
            {" "}Reload the portal to see the restored data.
          </p>
        ) : null}
      </div>
    </section>
  );
}
