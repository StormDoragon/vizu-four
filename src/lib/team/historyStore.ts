import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { parseWorkflow } from "@/lib/workflow/parser";
import { parseBreakpointSelection } from "@/lib/workflow/breakpointSelection";
import { normalizeTeamEmail } from "./identity";
import type { HistoryDetails, HistorySummary } from "./historyTypes";

const MAX_YAML_BYTES = 128 * 1024;
const MAX_PER_OWNER = 30;
const MAX_TOTAL = 2_000;
const MAX_MEMBERS = 32;
const MAX_AUDIT = 100;
const SCHEMA_VERSION = 2;

export class HistoryError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Fields = Record<string, unknown>;

function exactFields(fields: Fields, names: string[], optional: string[] = []) {
  if (Object.keys(fields).some(key => !names.includes(key) && !optional.includes(key)) || names.some(name => !Object.hasOwn(fields, name))) {
    throw new HistoryError(400, "Unexpected or missing fields in the history request.");
  }
}

function draft(fields: Fields, previousBreakpoints: string[] = []) {
  const title = typeof fields.title === "string" ? fields.title.trim() : "";
  const yaml = fields.workflowYaml;
  if (!title || title.length > 100 || /[\r\n\t]/.test(title)) throw new HistoryError(400, "Use a title of 1 to 100 characters.");
  if (typeof yaml !== "string" || Buffer.byteLength(yaml) > MAX_YAML_BYTES) throw new HistoryError(400, "Save a workflow of up to 128 KiB.");
  const { workflow } = parseWorkflow(yaml);
  if (!workflow) throw new HistoryError(400, "The saved source must be a valid workflow.");
  const breakpoints = parseBreakpointSelection(workflow, fields.breakpoints === undefined ? previousBreakpoints : fields.breakpoints);
  if (!breakpoints) throw new HistoryError(400, "Choose up to 128 distinct breakpoints on steps in this workflow.");
  return { title, yaml, jobs: Object.keys(workflow.jobs).length, breakpoints };
}

const SCHEMA = `
  CREATE TABLE metadata(keyId TEXT NOT NULL);
  CREATE TABLE saves (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, title BLOB NOT NULL, yaml BLOB NOT NULL,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, jobCount INTEGER NOT NULL, version INTEGER NOT NULL,
    breakpoints BLOB
  );
  CREATE INDEX saves_owner ON saves(owner);
  CREATE TABLE members (
    id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE, email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('viewer','editor')), PRIMARY KEY(id,email)
  );
  CREATE INDEX members_email ON members(email);
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL REFERENCES saves(id) ON DELETE CASCADE,
    actor TEXT NOT NULL, action TEXT NOT NULL, subject TEXT, at TEXT NOT NULL
  );
  CREATE INDEX events_save ON events(id,seq);
`;

type SummaryRow = Omit<HistorySummary, "title"> & { title: Uint8Array };
const VISIBLE = `SELECT s.id,s.title,s.owner,s.createdAt,s.updatedAt,s.jobCount,s.version,
  CASE WHEN s.owner=?1 THEN 'owner' ELSE m.role END AS role
  FROM saves s LEFT JOIN members m ON m.id=s.id AND m.email=?1
  WHERE (s.owner=?1 OR m.email IS NOT NULL)`;

/** One private SQLite file. Every operation gets a transaction and closes its handle. */
export class HistoryStore {
  private constructor(private readonly db: DatabaseSync, private readonly key: Buffer) {}

  static open(directory: string, hexKey: string): HistoryStore {
    if (!path.isAbsolute(directory) || !/^[0-9a-f]{64}$/i.test(hexKey)) {
      throw new HistoryError(503, "Configure a private history directory and encryption key.");
    }
    // Optional at runtime so public/local installations can still start on Node 20.
    const sqlite = process.getBuiltinModule?.("node:sqlite");
    if (!sqlite) throw new HistoryError(503, "Private history requires Node.js 22.13 or later.");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, "history.sqlite");
    closeSync(openSync(file, "a", 0o600));
    if (process.platform !== "win32") chmodSync(file, 0o600);
    const db = new sqlite.DatabaseSync(file);
    const key = Buffer.from(hexKey, "hex");
    const keyId = createHmac("sha256", key).update("vizu-history/key-v1").digest("hex");
    try {
      db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON");
      const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
      const validKey = () => db.prepare("SELECT keyId FROM metadata").get()?.keyId === keyId;
      if (version() < SCHEMA_VERSION) {
        db.exec("BEGIN IMMEDIATE");
        if (version() === 0) {
          if (db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
            throw new HistoryError(503, "The history volume contains an unrecognized database.");
          }
          db.exec(SCHEMA);
          db.prepare("INSERT INTO metadata VALUES (?)").run(keyId);
          db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
        } else if (version() === 1 && validKey()) {
          // Existing source-only saves keep their ciphertext and reopen without breakpoints.
          db.exec(`ALTER TABLE saves ADD COLUMN breakpoints BLOB; PRAGMA user_version=${SCHEMA_VERSION}`);
        }
        db.exec("COMMIT");
      }
      if (version() !== SCHEMA_VERSION || !validKey()) {
        throw new HistoryError(503, "The configured key or history format does not match this database.");
      }
      return new HistoryStore(db, key);
    } catch (err) {
      db.close();
      throw err;
    }
  }

  close() { this.db.close(); }

  transaction<T>(write: boolean, operation: () => T): T {
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private encrypt(id: string, field: string, value: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(`vizu-history/v1/${id}/${field}`));
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  }

  private decrypt(id: string, field: string, bytes: Uint8Array): string {
    const cipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(`vizu-history/v1/${id}/${field}`));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
  }

  private summary(row: SummaryRow): HistorySummary {
    return { ...row, title: this.decrypt(row.id, "title", row.title) };
  }

  private visible(email: string, id: string): HistorySummary {
    const row = this.db.prepare(VISIBLE + " AND s.id=?2").get({ 1: email, 2: id }) as SummaryRow | undefined;
    if (!row) throw new HistoryError(404, "Saved workflow not found.");
    return this.summary(row);
  }

  private log(id: string, actor: string, action: string, subject: string | null = null) {
    this.db.prepare("INSERT INTO events(id,actor,action,subject,at) VALUES (?,?,?,?,?)").run(id, actor, action, subject, new Date().toISOString());
    this.db.prepare("DELETE FROM events WHERE id=? AND seq NOT IN (SELECT seq FROM events WHERE id=? ORDER BY seq DESC LIMIT ?)").run(id, id, MAX_AUDIT);
  }

  list(email: string): HistorySummary[] {
    const rows = this.db.prepare(VISIBLE + " ORDER BY s.updatedAt DESC,s.id ASC").all({ 1: email }) as SummaryRow[];
    return rows.map(row => this.summary(row));
  }

  create(email: string, fields: Fields): HistorySummary {
    exactFields(fields, ["title", "workflowYaml"], ["breakpoints"]);
    const { title, yaml, jobs, breakpoints } = draft(fields);
    const totals = this.db.prepare("SELECT count(*) AS total,count(CASE WHEN owner=? THEN 1 END) AS own FROM saves").get(email)!;
    if (Number(totals.own) >= MAX_PER_OWNER || Number(totals.total) >= MAX_TOTAL) throw new HistoryError(409, "History is full. Delete an old saved workflow before saving another.");
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.prepare("INSERT INTO saves(id,owner,title,yaml,createdAt,updatedAt,jobCount,version,breakpoints) VALUES(?,?,?,?,?,?,?,1,?)")
      .run(id, email, this.encrypt(id, "title", title), this.encrypt(id, "yaml", yaml), now, now, jobs, this.encrypt(id, "breakpoints", JSON.stringify(breakpoints)));
    this.log(id, email, "created");
    return this.visible(email, id);
  }

  details(email: string, id: string): HistoryDetails {
    const item = this.visible(email, id);
    const row = this.db.prepare("SELECT yaml,breakpoints FROM saves WHERE id=?").get(id)!;
    const details: HistoryDetails = {
      item, workflowYaml: this.decrypt(id, "yaml", row.yaml as Uint8Array),
      breakpoints: this.readBreakpoints(id, row.breakpoints as Uint8Array | null),
    };
    if (item.role === "owner") {
      details.members = this.db.prepare("SELECT email,role FROM members WHERE id=? ORDER BY email").all(id) as HistoryDetails["members"];
      details.audit = this.db.prepare("SELECT actor,action,subject,at FROM events WHERE id=? ORDER BY seq DESC").all(id) as HistoryDetails["audit"];
    }
    return details;
  }

  update(email: string, id: string, fields: Fields): HistorySummary {
    const item = this.visible(email, id);
    if (item.role === "viewer") throw new HistoryError(403, "Editor access is required.");
    exactFields(fields, ["title", "workflowYaml", "version"], ["breakpoints"]);
    if (fields.version !== item.version) throw new HistoryError(409, "This workflow changed. Reload it before saving.");
    const row = this.db.prepare("SELECT breakpoints FROM saves WHERE id=?").get(id)!;
    const { title, yaml, jobs, breakpoints } = draft(fields, this.readBreakpoints(id, row.breakpoints as Uint8Array | null));
    this.db.prepare("UPDATE saves SET title=?,yaml=?,jobCount=?,breakpoints=?,updatedAt=?,version=version+1 WHERE id=?")
      .run(this.encrypt(id, "title", title), this.encrypt(id, "yaml", yaml), jobs, this.encrypt(id, "breakpoints", JSON.stringify(breakpoints)), new Date().toISOString(), id);
    this.log(id, email, "updated");
    return this.visible(email, id);
  }

  private readBreakpoints(id: string, bytes: Uint8Array | null): string[] {
    return bytes === null ? [] : JSON.parse(this.decrypt(id, "breakpoints", bytes)) as string[];
  }

  member(email: string, id: string, fields: Fields): void {
    if (this.visible(email, id).role !== "owner") throw new HistoryError(403, "Only the owner can change sharing.");
    exactFields(fields, ["email", "role"]);
    const target = normalizeTeamEmail(typeof fields.email === "string" ? fields.email : null);
    if (!target || target === email) throw new HistoryError(400, "Choose another team member's email.");
    const role = fields.role;
    if (role !== null && role !== "viewer" && role !== "editor") throw new HistoryError(400, "Choose viewer, editor, or remove access.");
    const before = this.db.prepare("SELECT role FROM members WHERE id=? AND email=?").get(id, target);
    if ((before?.role ?? null) === role) return;
    if (role === null) {
      this.db.prepare("DELETE FROM members WHERE id=? AND email=?").run(id, target);
      this.log(id, email, "revoked", target);
    } else {
      if (!before && Number(this.db.prepare("SELECT count(*) AS n FROM members WHERE id=?").get(id)?.n) >= MAX_MEMBERS) throw new HistoryError(409, "This workflow already has 32 collaborators.");
      this.db.prepare("INSERT INTO members VALUES(?,?,?) ON CONFLICT(id,email) DO UPDATE SET role=excluded.role").run(id, target, role);
      this.log(id, email, role === "viewer" ? "shared-viewer" : "shared-editor", target);
    }
  }

  remove(email: string, id: string): void {
    if (this.visible(email, id).role !== "owner") throw new HistoryError(403, "Only the owner can delete this workflow.");
    this.db.prepare("DELETE FROM saves WHERE id=?").run(id);
  }
}
