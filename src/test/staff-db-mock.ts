/**
 * Banco de mentira para os testes da equipe no admin (Funcionários, Gerentes, Comissões, Pedidos).
 * Uso: `vi.mock("@/integrations/supabase/client", async () => (await import("./staff-db-mock")).clientModule);`
 * Filtra de verdade (eq, in, is, or, range) e corta em 1000 linhas sem `range`, como o PostgREST.
 */
import { vi } from "vitest";

type Row = Record<string, unknown>;
export interface Write { table: string; op: "insert" | "update" | "delete"; payload?: Row | Row[]; filters: string[] }

export const db = {
  tables: {} as Record<string, Row[]>,
  writes: [] as Write[],
  /** "tabela" ou "tabela:insert|update|delete|select" devolve erro. */
  fail: new Map<string, string>(),
  /** Segura as escritas até `release()`. */
  hold: false,
  pending: [] as (() => void)[],
  rpc: vi.fn(async (_name: string, _args?: unknown) => ({ data: null as unknown, error: null as { message: string } | null })),
  invoke: vi.fn(async (_name: string, _opts?: unknown) => ({ data: { success: true } as unknown, error: null as unknown })),
  release() { const p = db.pending; db.pending = []; p.forEach((f) => f()); },
  reset() {
    db.tables = {}; db.writes = []; db.fail = new Map(); db.hold = false; db.pending = [];
    db.rpc.mockReset(); db.rpc.mockImplementation(async () => ({ data: null, error: null }));
    db.invoke.mockReset(); db.invoke.mockImplementation(async () => ({ data: { success: true }, error: null }));
  },
  writesTo(table: string) { return db.writes.filter((w) => w.table === table); },
};

let seq = 0;
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const described: string[] = [];
  let mode: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row | Row[] | undefined;
  let range: [number, number] | null = null;
  let limit: number | null = null;
  let single = false;
  let head = false;
  const q: Record<string, unknown> = {};
  const add = (d: string, f: (r: Row) => boolean) => { described.push(d); filters.push(f); return q; };
  q.select = (_c?: string, o?: { head?: boolean }) => { if (o?.head) head = true; return q; };
  q.eq = (c: string, v: unknown) => add(`${c}=${String(v)}`, (r) => r[c] === v);
  q.neq = (c: string, v: unknown) => add(`${c}!=${String(v)}`, (r) => r[c] !== v);
  q.in = (c: string, v: unknown[]) => add(`${c} in`, (r) => v.includes(r[c]));
  q.is = (c: string, v: unknown) => add(`${c} is ${String(v)}`, (r) => (r[c] ?? null) === v);
  q.or = (expr: string) => add(`or ${expr}`, (r) => expr.split(",").some((part) => { const [c, op, ...v] = part.split("."); return op === "eq" && String(r[c] ?? "") === v.join("."); }));
  q.order = () => q;
  q.limit = (n: number) => { limit = n; return q; };
  q.range = (a: number, b: number) => { range = [a, b]; return q; };
  q.single = () => { single = true; return q; };
  q.maybeSingle = () => { single = true; return q; };
  q.insert = (p: Row | Row[]) => { mode = "insert"; payload = p; return q; };
  q.update = (p: Row) => { mode = "update"; payload = p; return q; };
  q.delete = () => { mode = "delete"; return q; };
  q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
    const err = db.fail.get(`${table}:${mode}`) ?? db.fail.get(table);
    if (err) return Promise.resolve({ data: null, error: { message: err }, count: null }).then(ok, bad);
    const rows = (db.tables[table] ??= []);
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    if (mode !== "select") {
      db.writes.push({ table, op: mode, payload, filters: described });
      const run = () => {
        if (mode === "insert") {
          const made = (Array.isArray(payload) ? payload : [payload as Row]).map((p) => ({ id: `new${++seq}`, created_at: new Date().toISOString(), ...p }));
          rows.push(...made);
          return { data: single ? made[0] : made, error: null };
        }
        if (mode === "update") { hit.forEach((r) => Object.assign(r, payload)); return { data: hit, error: null }; }
        db.tables[table] = rows.filter((r) => !hit.includes(r));
        return { data: hit, error: null };
      };
      if (!db.hold) return Promise.resolve(run()).then(ok, bad);
      return new Promise((res) => db.pending.push(() => res(run()))).then(ok, bad);
    }
    let out = range ? hit.slice(range[0], range[1] + 1) : hit.slice(0, 1000);
    if (limit !== null) out = out.slice(0, limit);
    const data = head ? null : single ? (out[0] ?? null) : out.map((r) => ({ ...r }));
    return Promise.resolve({ data, error: null, count: hit.length }).then(ok, bad);
  };
  return q;
}

export const clientModule = {
  supabase: {
    from: (t: string) => query(t),
    rpc: (name: string, args?: unknown) => db.rpc(name, args),
    functions: { invoke: (name: string, opts?: unknown) => db.invoke(name, opts) },
    auth: { getUser: async () => ({ data: { user: { id: "adm", email: "adm@exemplo.com" } }, error: null }) },
  },
};
