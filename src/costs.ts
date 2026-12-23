import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { must } from './sh.ts';

export type Tokens = { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number };

/** USD per million tokens. */
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type SessionCost = {
  id: string;
  parentID: string | null;
  model: string;
  tokens: Tokens;
  reportedCost: number;
  apiCost: number | null;
};

export type CostMeta = { stage: string; item: string | null; pr: number | null };

export type CostEntry = CostMeta & {
  at: string;
  agent: string;
  title: string;
  sessionID: string;
  sessions: SessionCost[];
  tokens: Tokens;
  reportedCost: number;
  apiCost: number;
  unpriced: number;
  error?: string;
};

type ApiSession = {
  id: string;
  model?: { id: string; providerID: string };
  cost?: number;
  tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } };
};

type ApiModel = { id: string; providerID: string; cost?: { input: number; output: number; cache?: { read: number; write: number } }[] };

const ZERO: Tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };

const api = <T>(path: string, cwd: string): T => (JSON.parse(must('opencode', ['api', 'get', path], cwd)) as { data: T }).data;

const catalog = new Map<string, Map<string, Price>>();

/** OpenCode's model catalog prices, with factory.json `pricing` overrides on top. */
export const priceTable = (cwd: string, overrides: Record<string, Price>): Map<string, Price> => {
  const key = JSON.stringify(overrides);
  const cached = catalog.get(key);
  if (cached) return cached;
  const fromCatalog = api<ApiModel[]>('/api/model', cwd)
    .filter((m) => m.cost?.length)
    .map((m): [string, Price] => {
      const [c] = m.cost ?? [];
      return [`${m.providerID}/${m.id}`, { input: c.input, output: c.output, cacheRead: c.cache?.read ?? 0, cacheWrite: c.cache?.write ?? 0 }];
    });
  const table = new Map([...fromCatalog, ...Object.entries(overrides)]);
  catalog.set(key, table);
  return table;
};

export const apiCost = (tokens: Tokens, price: Price | undefined): number | null =>
  price
    ? (tokens.input * price.input +
        (tokens.output + tokens.reasoning) * price.output +
        tokens.cacheRead * price.cacheRead +
        tokens.cacheWrite * price.cacheWrite) /
      1_000_000
    : null;

const toTokens = (t: ApiSession['tokens']): Tokens =>
  t ? { input: t.input, output: t.output, reasoning: t.reasoning, cacheRead: t.cache.read, cacheWrite: t.cache.write } : ZERO;

export const addTokens = (a: Tokens, b: Tokens): Tokens => ({
  input: a.input + b.input,
  output: a.output + b.output,
  reasoning: a.reasoning + b.reasoning,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
});

/** A session and all its subagent sessions, depth first. */
const sessionTree = (id: string, parentID: string | null, cwd: string, prices: Map<string, Price>): SessionCost[] => {
  const s = api<ApiSession>(`/api/session/${id}`, cwd);
  const model = s.model ? `${s.model.providerID}/${s.model.id}` : 'unknown';
  const tokens = toTokens(s.tokens);
  const self: SessionCost = { id, parentID, model, tokens, reportedCost: s.cost ?? 0, apiCost: apiCost(tokens, prices.get(model)) };
  const children = api<ApiSession[]>(`/api/session?parentID=${id}&limit=500`, cwd);
  return [self, ...children.flatMap((c) => sessionTree(c.id, id, cwd, prices))];
};

export const recordSession = (
  ledger: string,
  cwd: string,
  overrides: Record<string, Price>,
  run: { sessionID: string; agent: string; title: string; meta: CostMeta },
): CostEntry => {
  const base = { at: new Date().toISOString(), agent: run.agent, title: run.title, sessionID: run.sessionID, ...run.meta };
  const entry: CostEntry = (() => {
    try {
      const sessions = sessionTree(run.sessionID, null, cwd, priceTable(cwd, overrides));
      return {
        ...base,
        sessions,
        tokens: sessions.reduce((sum, s) => addTokens(sum, s.tokens), ZERO),
        reportedCost: sessions.reduce((sum, s) => sum + s.reportedCost, 0),
        apiCost: sessions.reduce((sum, s) => sum + (s.apiCost ?? 0), 0),
        unpriced: sessions.filter((s) => s.apiCost === null).length,
      };
    } catch (e) {
      return { ...base, sessions: [], tokens: ZERO, reportedCost: 0, apiCost: 0, unpriced: 0, error: String(e).slice(0, 500) };
    }
  })();
  appendFileSync(ledger, `${JSON.stringify(entry)}\n`);
  return entry;
};

export const readLedger = (ledger: string): CostEntry[] =>
  existsSync(ledger)
    ? readFileSync(ledger, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as CostEntry)
    : [];

export const usd = (n: number): string => `$${n.toFixed(2)}`;

const millions = (n: number): string => `${(n / 1_000_000).toFixed(2)}M`;

type Row = { key: string; runs: number; sessions: number; tokens: Tokens; apiCost: number; reportedCost: number };

const group = (entries: CostEntry[], keyOf: (e: CostEntry) => string): Row[] =>
  [...Map.groupBy(entries, keyOf).entries()]
    .map(([key, es]) => ({
      key,
      runs: es.length,
      sessions: es.reduce((n, e) => n + e.sessions.length, 0),
      tokens: es.reduce((t, e) => addTokens(t, e.tokens), ZERO),
      apiCost: es.reduce((n, e) => n + e.apiCost, 0),
      reportedCost: es.reduce((n, e) => n + e.reportedCost, 0),
    }))
    .sort((a, b) => b.apiCost - a.apiCost);

/** Groups by model across individual sessions, since one agent run can use several models. */
const byModel = (entries: CostEntry[]): Row[] =>
  [...Map.groupBy(entries.flatMap((e) => e.sessions), (s) => s.model).entries()]
    .map(([key, ss]) => ({
      key: ss.some((s) => s.apiCost === null) ? `${key} (unpriced)` : key,
      runs: ss.length,
      sessions: ss.length,
      tokens: ss.reduce((t, s) => addTokens(t, s.tokens), ZERO),
      apiCost: ss.reduce((n, s) => n + (s.apiCost ?? 0), 0),
      reportedCost: ss.reduce((n, s) => n + s.reportedCost, 0),
    }))
    .sort((a, b) => b.apiCost - a.apiCost);

const table = (title: string, rows: Row[]): string => {
  const width = Math.max(title.length, ...rows.map((r) => r.key.length));
  const header = `${title.padEnd(width)}  ${'runs'.padStart(5)}  ${'sessions'.padStart(8)}  ${'input'.padStart(8)}  ${'output'.padStart(8)}  ${'cache rd'.padStart(9)}  ${'API cost'.padStart(10)}  ${'billed'.padStart(9)}`;
  const lines = rows.map(
    (r) =>
      `${r.key.padEnd(width)}  ${String(r.runs).padStart(5)}  ${String(r.sessions).padStart(8)}  ${millions(r.tokens.input + r.tokens.cacheWrite).padStart(8)}  ${millions(r.tokens.output + r.tokens.reasoning).padStart(8)}  ${millions(r.tokens.cacheRead).padStart(9)}  ${usd(r.apiCost).padStart(10)}  ${usd(r.reportedCost).padStart(9)}`,
  );
  return [header, '-'.repeat(header.length), ...lines].join('\n');
};

export const costReport = (entries: CostEntry[]): string => {
  if (!entries.length) return 'No agent sessions recorded yet.';
  const total = group(entries, () => 'total')[0];
  const unpriced = entries.reduce((n, e) => n + e.unpriced, 0);
  const errors = entries.filter((e) => e.error).length;
  return [
    `Factory cost: ${usd(total.apiCost)} API-equivalent, ${usd(total.reportedCost)} billed by providers`,
    `${total.runs} agent runs, ${total.sessions} sessions (with subagents), ${entries[0].at.slice(0, 10)} to ${entries.at(-1)?.at.slice(0, 10)}`,
    ...(unpriced ? [`${unpriced} sessions used a model without a price (add it to "pricing" in factory.json); they count as $0.`] : []),
    ...(errors ? [`${errors} runs could not be measured (OpenCode API unreachable); see "error" in the ledger.`] : []),
    '',
    table('By agent', group(entries, (e) => e.agent)),
    '',
    table('By stage', group(entries, (e) => e.stage.split(':')[0])),
    '',
    table('By backlog item', group(entries, (e) => e.item ?? '(none)')),
    '',
    table('By model', byModel(entries)),
    '',
    table('By day', group(entries, (e) => e.at.slice(0, 10)).sort((a, b) => a.key.localeCompare(b.key))),
  ].join('\n');
};

export const itemCost = (entries: CostEntry[], item: string): number =>
  entries.filter((e) => e.item === item).reduce((n, e) => n + e.apiCost, 0);
