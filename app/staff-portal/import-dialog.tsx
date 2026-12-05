"use client";

/* The spreadsheet import screen.
 *
 * Reading and validating the file happens in the browser, before anything is
 * written: staff see every row with its problems, fix the sheet, and pick it
 * again. Only when the preview holds usable rows does the parent start
 * creating records, one at a time, reporting each failure against the row it
 * came from.
 *
 * The dialog owns the file and its preview; the parent owns the run, because
 * only the parent has the Supabase client and the reload that follows. */

import { useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { buildCsv, downloadCsv } from "../../lib/csv";
import { readSpreadsheet, toTable } from "../../lib/spreadsheet";
import {
  buildImportPreview,
  importPlans,
  importTemplate,
  type ImportContext,
  type ImportKind,
  type ImportPreview,
  type ImportUnit,
} from "./import-data";

/* Progress of the parent's write loop. Absent until Import is pressed. */
export type ImportRun = {
  total: number;
  done: number;
  current: string;
  failures: Array<{ label: string; lines: number[]; message: string }>;
  finished: boolean;
};

const noun: Record<ImportKind, { one: string; many: string }> = {
  products: { one: "product", many: "products" },
  orders: { one: "order", many: "orders" },
  purchase_orders: { one: "purchase order", many: "purchase orders" },
  customers: { one: "customer", many: "customers" },
  vendors: { one: "vendor", many: "vendors" },
};

function countLabel(kind: ImportKind, count: number) {
  return `${count} ${count === 1 ? noun[kind].one : noun[kind].many}`;
}

export function ImportDialog({
  kind,
  context,
  run,
  onRun,
  onClose,
}: {
  kind: ImportKind;
  context: ImportContext;
  run: ImportRun | null;
  onRun: (units: ImportUnit[]) => void;
  onClose: () => void;
}) {
  const plan = importPlans[kind];
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [sheetName, setSheetName] = useState("");
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [showColumns, setShowColumns] = useState(false);
  const [dragging, setDragging] = useState(false);

  const running = run !== null && !run.finished;
  const readyCount = preview?.units.length ?? 0;
  const blockedRows = preview?.blockedRows ?? 0;
  const canImport =
    !!preview && !preview.missingRequired.length && readyCount > 0 && !running;

  const pickFile = async (file: File) => {
    setReading(true);
    setReadError(null);
    setPreview(null);
    setFileName(file.name);
    try {
      const grid = await readSpreadsheet(file);
      setSheetName(grid.sheetName);
      const table = toTable(grid.rows);
      if (!table.headers.length) {
        throw new Error("That sheet is empty — there is no header row to read.");
      }
      if (!table.rows.length) {
        throw new Error("That sheet has a header row but no data under it.");
      }
      setPreview(buildImportPreview(kind, table, context));
    } catch (error) {
      setPreview(null);
      setReadError(
        error instanceof Error ? error.message : "That file could not be read.",
      );
    } finally {
      setReading(false);
    }
  };

  const downloadTemplate = () => {
    const template = importTemplate(kind);
    downloadCsv(
      `adhel-${kind.replace(/_/g, "-")}-template`,
      buildCsv(template.headers, template.rows),
    );
  };

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={running ? () => undefined : onClose}
        aria-label="Close import"
        disabled={running}
      />
      <div
        className="admin-modal workflow-modal import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
      >
        <button
          className="modal-close"
          type="button"
          onClick={onClose}
          disabled={running}
          aria-label="Close import"
        >
          <X size={20} />
        </button>
        <header className="modal-heading">
          <span className="modal-icon">
            <FileSpreadsheet size={20} />
          </span>
          <div className="modal-heading-text">
            <h2 id="import-title">{plan.title}</h2>
            <p>{plan.summary}</p>
          </div>
        </header>

        <div className="workflow-form-body">
          {run ? (
            <ImportRunPanel kind={kind} run={run} />
          ) : (
            <>
              <section className="import-pick">
                <div
                  className={`import-dropzone${dragging ? " is-dragging" : ""}`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    const file = event.dataTransfer.files?.[0];
                    if (file) void pickFile(file);
                  }}
                >
                  <Upload size={22} />
                  <strong>{fileName || "Drop your Excel or CSV file here"}</strong>
                  <p>
                    {fileName
                      ? sheetName && sheetName !== fileName
                        ? `Sheet: ${sheetName}`
                        : "Checked below"
                      : plan.rowMeaning}
                  </p>
                  <div className="import-pick-actions">
                    <button
                      type="button"
                      className="admin-primary-button"
                      onClick={() => inputRef.current?.click()}
                      disabled={reading}
                    >
                      {reading ? (
                        <>
                          <RefreshCw size={15} /> Reading…
                        </>
                      ) : (
                        <>
                          <Upload size={15} />{" "}
                          {fileName ? "Choose another file" : "Choose file"}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="modal-secondary"
                      onClick={downloadTemplate}
                    >
                      <Download size={15} /> Template
                    </button>
                  </div>
                  <input
                    ref={inputRef}
                    type="file"
                    accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      /* Clearing the value lets the same file be picked again
                         once it has been fixed in Excel. */
                      event.target.value = "";
                      if (file) void pickFile(file);
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="import-columns-toggle"
                  onClick={() => setShowColumns((current) => !current)}
                  aria-expanded={showColumns}
                >
                  {showColumns ? "Hide" : "Show"} the columns this reads
                </button>
                {showColumns ? (
                  <div className="table-scroll import-columns">
                    <table className="inventory-table">
                      <thead>
                        <tr>
                          <th>Column</th>
                          <th>Needed</th>
                          <th>What it means</th>
                        </tr>
                      </thead>
                      <tbody>
                        {plan.columns.map((column) => (
                          <tr key={column.key}>
                            <td>
                              <strong>{column.label}</strong>
                            </td>
                            <td>{column.required ? "Required" : "Optional"}</td>
                            <td className="import-hint-cell">{column.hint}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>

              {readError ? (
                <p className="import-alert import-alert-bad">
                  <AlertTriangle size={15} /> {readError}
                </p>
              ) : null}

              {preview ? (
                <ImportPreviewPanel
                  kind={kind}
                  preview={preview}
                  readyCount={readyCount}
                  blockedRows={blockedRows}
                />
              ) : null}
            </>
          )}
        </div>

        <div className="workflow-form-footer">
          {run?.finished ? (
            <button
              type="button"
              className="admin-primary-button modal-primary"
              onClick={onClose}
            >
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                className="modal-secondary"
                onClick={onClose}
                disabled={running}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin-primary-button modal-primary"
                disabled={!canImport}
                onClick={() => preview && onRun(preview.units)}
              >
                {running
                  ? "Importing…"
                  : readyCount
                    ? `Import ${countLabel(kind, readyCount)}`
                    : "Import"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ImportPreviewPanel({
  kind,
  preview,
  readyCount,
  blockedRows,
}: {
  kind: ImportKind;
  preview: ImportPreview;
  readyCount: number;
  blockedRows: number;
}) {
  if (preview.missingRequired.length) {
    return (
      <p className="import-alert import-alert-bad">
        <AlertTriangle size={15} />
        This file has no <strong>{preview.missingRequired.join(", ")}</strong>{" "}
        column. Download the template to see the headings this reads, or rename the
        columns in your file to match.
      </p>
    );
  }

  return (
    <section className="import-preview">
      <div className="import-summary">
        <span className={readyCount ? "import-chip-good" : "import-chip-idle"}>
          <Check size={14} /> {countLabel(kind, readyCount)} ready
        </span>
        <span className={blockedRows ? "import-chip-bad" : "import-chip-idle"}>
          <AlertTriangle size={14} /> {blockedRows} row{blockedRows === 1 ? "" : "s"} to
          fix
        </span>
        <span className="import-chip-idle">{preview.rows.length} rows read</span>
      </div>

      {blockedRows ? (
        <p className="import-alert import-alert-warn">
          <AlertTriangle size={15} />
          Rows with a problem are not imported. Fix them in your spreadsheet and pick the
          file again, or import the good rows now and bring the rest across after.
        </p>
      ) : null}
      {preview.unmatchedHeaders.length ? (
        <p className="import-note">
          Ignored columns: {preview.unmatchedHeaders.join(", ")}.
        </p>
      ) : null}

      <div className="table-scroll import-preview-table">
        <table className="inventory-table">
          <thead>
            <tr>
              <th>Row</th>
              {preview.headers.map((header) => (
                <th key={header}>{header}</th>
              ))}
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => (
              <tr
                key={row.line}
                className={row.errors.length ? "import-row-bad" : undefined}
              >
                <td>{row.line}</td>
                {row.cells.map((cell, index) => (
                  <td key={`${row.line}-${index}`}>
                    {cell || <span className="import-blank">—</span>}
                  </td>
                ))}
                <td className="import-status-cell">
                  {row.errors.length ? (
                    <ul>
                      {row.errors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="import-ok">
                      <Check size={13} /> Ready
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview.units.length ? (
        <div className="import-groups">
          <h3>What will be created</h3>
          <ul>
            {preview.units.map((unit) => (
              <li key={`${unit.label}-${unit.lines[0] ?? 0}`}>
                <strong>{unit.label}</strong>
                <small>
                  {unit.lines.length === 1
                    ? `row ${unit.lines[0]}`
                    : `rows ${unit.lines[0]}–${unit.lines[unit.lines.length - 1]}`}
                </small>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ImportRunPanel({ kind, run }: { kind: ImportKind; run: ImportRun }) {
  const percent = run.total ? Math.round((run.done / run.total) * 100) : 0;
  const created = Math.max(run.done - run.failures.length, 0);

  return (
    <section className="import-run">
      <div className="import-progress" role="status" aria-live="polite">
        <div className="import-progress-bar">
          <span style={{ width: `${percent}%` }} />
        </div>
        <p>
          {run.finished
            ? `Finished — ${countLabel(kind, created)} created${
                run.failures.length ? `, ${run.failures.length} failed` : ""
              }.`
            : `${run.done} of ${run.total} · ${run.current}`}
        </p>
      </div>

      {run.finished && !run.failures.length ? (
        <p className="import-alert import-alert-good">
          <Check size={15} /> Everything in the file was imported.
        </p>
      ) : null}

      {run.failures.length ? (
        <div className="table-scroll">
          <table className="inventory-table">
            <thead>
              <tr>
                <th>Rows</th>
                <th>Record</th>
                <th>Why it failed</th>
              </tr>
            </thead>
            <tbody>
              {run.failures.map((failure) => (
                <tr
                  key={`${failure.label}-${failure.lines[0] ?? 0}`}
                  className="import-row-bad"
                >
                  <td>{failure.lines.join(", ") || "—"}</td>
                  <td>{failure.label}</td>
                  <td className="import-status-cell">{failure.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {run.finished && run.failures.length ? (
        <p className="import-note">
          The rows above were not created. Everything else went through, so re-import a
          file containing only these rows once they are corrected.
        </p>
      ) : null}
    </section>
  );
}
