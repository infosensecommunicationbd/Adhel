// Nightly data backup for the adhel-mart Supabase database.
//
// Runs via Windows Task Scheduler (task "AdhelMartDBBackup", daily 02:00) or
// manually with: node scripts/backup-db.mjs
//
// Reads the Postgres connection URI from AdhelBackups/db-url.txt (kept OUTSIDE
// the repo so the password never reaches git), dumps every public table as
// JSON into AdhelBackups/daily/YYYY-MM-DD/snapshot.json, logs to backup.log,
// and prunes daily folders older than RETENTION_DAYS.
//
// The snapshot shape matches the manual snapshot taken on 2026-08-06:
//   { taken_at, project, method, tables: { <table>: [rows] } }
// Schema is not dumped here - it lives in supabase/migrations in git.

import { readFileSync, writeFileSync, mkdirSync, appendFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const BACKUP_ROOT = "C:/Users/Administrator/Documents/AdhelBackups";
const DB_URL_FILE = join(BACKUP_ROOT, "db-url.txt");
const LOG_FILE = join(BACKUP_ROOT, "backup.log");
const RETENTION_DAYS = 30;

function log(line) {
  const stamp = new Date().toISOString();
  appendFileSync(LOG_FILE, `${stamp} ${line}\n`);
  console.log(line);
}

async function main() {
  mkdirSync(join(BACKUP_ROOT, "daily"), { recursive: true });

  if (!existsSync(DB_URL_FILE)) {
    throw new Error(`missing ${DB_URL_FILE} - paste the Supabase Session Pooler URI there (see README.md)`);
  }
  const dbUrl = readFileSync(DB_URL_FILE, "utf8").trim();
  if (!dbUrl.startsWith("postgresql://") || dbUrl.includes("PASTE-")) {
    throw new Error("db-url.txt still contains the placeholder - paste the real Session Pooler URI (see README.md)");
  }

  const client = new pg.Client({
    connectionString: dbUrl,
    // Supabase pooler enforces TLS; skip local chain verification for reliability
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    const { rows: tableRows } = await client.query(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'
       order by table_name`,
    );

    const tables = {};
    let totalRows = 0;
    for (const { table_name } of tableRows) {
      const { rows } = await client.query(
        `select coalesce(json_agg(t), '[]'::json) as data from "public"."${table_name}" t`,
      );
      tables[table_name] = rows[0].data;
      totalRows += tables[table_name].length;
    }

    // storage file listing (metadata only; the files themselves stay in Supabase Storage)
    const { rows: storageRows } = await client.query(
      `select coalesce(json_agg(json_build_object(
         'bucket', bucket_id, 'name', name,
         'size', metadata->>'size', 'created_at', created_at)), '[]'::json) as data
       from storage.objects`,
    );
    tables.storage_objects_listing = storageRows[0].data;
    totalRows += tables.storage_objects_listing.length;

    const day = new Date().toISOString().slice(0, 10);
    const outDir = join(BACKUP_ROOT, "daily", day);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      join(outDir, "snapshot.json"),
      JSON.stringify(
        {
          taken_at: new Date().toISOString(),
          project: "the hosted Supabase project",
          method: "pg direct via session pooler",
          tables,
        },
        null,
        1,
      ),
    );

    // prune folders older than RETENTION_DAYS (folder names are YYYY-MM-DD)
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400_000).toISOString().slice(0, 10);
    for (const name of readdirSync(join(BACKUP_ROOT, "daily"))) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(name) && name < cutoff) {
        rmSync(join(BACKUP_ROOT, "daily", name), { recursive: true, force: true });
      }
    }

    log(`OK ${Object.keys(tables).length} tables ${totalRows} rows -> daily/${day}/snapshot.json`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  log(`FAIL ${err.message}`);
  process.exit(1);
});
