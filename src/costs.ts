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

/** A subscription usage reading the provider sent with a response (Claude: `five_hour`, `seven_day`). */
export type QuotaSnapshot = { window: string; at: number; utilization: number; resetsAt: number };

/** Share of each subscription window this run consumed (1 = a whole window), and the last readings. */
export type QuotaUse = { used: Record<string, number>; last: QuotaSnapshot[]; chained: boolean };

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
  quota: QuotaUse | null;
  /** Wall-clock time of the agent session (missing on entries recorded before it was tracked). */
  durationMs?: number;
  error?: string;
};

type ApiSession = {
  id: string;
  model?: { id: string; providerID: string };
  cost?: number;
  tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } };
};

type ApiMessage = {
  type: string;
  time?: { completed?: number; created?: number };
  native?: { rateLimit?: { unifiedWindows?: Record<string, { utilization: number; resetsAt: number }> } };
};

type ApiModel = { id: string; providerID: string; name?: string; cost?: { input: number; output: number; cache?: { read: number; write: number } }[] };

const ZERO: Tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };

const api = <T>(path: string, cwd: string): T => (JSON.parse(must('opencode', ['api', 'get', path], cwd)) as { data: T }).data;

/** Every item of a paginated list endpoint (pages of at most 200, following `cursor.next`). */
const apiAll = <T>(path: string, cwd: string, cursor: string | null = null): T[] => {
  const sep = path.includes('?') ? '&' : '?';
  const page = JSON.parse(must('opencode', ['api', 'get', `${path}${sep}limit=200${cursor ? `&cursor=${cursor}` : ''}`], cwd)) as {
    data: T[];
    cursor?: { next?: string };
  };
  return page.data.length === 200 && page.cursor?.next ? [...page.data, ...apiAll<T>(path, cwd, page.cursor.next)] : page.data;
};

const catalog = new Map<string, Map<string, Price>>();

const modelName = (m: ApiModel): string => (m.name ?? m.id).replace(/\s*\(.*\)\s*$/, '').toLowerCase();

/**
 * OpenCode's model catalog prices. A model without a price (for example a subscription provider
 * like claude-agent) takes the price of a priced model with the same name ("Claude Opus 5.5"),
 * which is its API list price. factory.json `pricing` overrides both.
 */
export const pricesFromCatalog = (models: ApiModel[]): Map<string, Price> => {
  const priced = models
    .filter((m) => m.cost?.length)
    .map((m): [ApiModel, Price] => {
      const [c] = m.cost ?? [];
      return [m, { input: c.input, output: c.output, cacheRead: c.cache?.read ?? 0, cacheWrite: c.cache?.write ?? 0 }];
    });
  const byName = new Map(priced.map(([m, p]) => [modelName(m), p]));
  const inherited = models
    .filter((m) => !m.cost?.length && byName.has(modelName(m)))
    .map((m): [string, Price] => [`${m.providerID}/${m.id}`, byName.get(modelName(m)) as Price]);
  return new Map([...inherited, ...priced.map(([m, p]): [string, Price] => [`${m.providerID}/${m.id}`, p])]);
};

/** Catalog prices with factory.json `pricing` overrides on top. */
export const priceTable = (cwd: string, overrides: Record<string, Price>): Map<string, Price> => {
  const key = JSON.stringify(overrides);
  const cached = catalog.get(key);
  if (cached) return cached;
  const table = new Map([...pricesFromCatalog(api<ApiModel[]>('/api/model', cwd)), ...Object.entries(overrides)]);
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
  const children = apiAll<ApiSession>(`/api/session?parentID=${id}`, cwd);
  return [self, ...children.flatMap((c) => sessionTree(c.id, id, cwd, prices))];
};

const snapshotsOf = (sessionIDs: string[], cwd: string): QuotaSnapshot[] =>
  sessionIDs
    .flatMap((id) => apiAll<ApiMessage>(`/api/session/${id}/message?type=assistant`, cwd))
    .filter((m) => m.native?.rateLimit?.unifiedWindows)
    .flatMap((m) =>
      Object.entries(m.native?.rateLimit?.unifiedWindows ?? {}).map(([window, w]) => ({
        window,
        at: m.time?.completed ?? m.time?.created ?? 0,
        utilization: w.utilization,
        resetsAt: w.resetsAt,
      })),
    )
    .sort((a, b) => a.at - b.at);

/**
 * Utilization only rises within a window and is reported in whole percent, so usage is the sum of
 * the rises between consecutive readings. A new window (another `resetsAt`) starts again from zero.
 */
export const consumed = (readings: QuotaSnapshot[]): number =>
  readings.slice(1).reduce((sum, b, i) => {
    const a = readings[i];
    return sum + (a.resetsAt === b.resetsAt ? Math.max(0, b.utilization - a.utilization) : b.utilization);
  }, 0);

/**
 * Starts from the previous run's last reading when it is recent (back-to-back factory sessions),
 * so small runs still add up. After a longer gap, start from this run's first reading instead, so
 * your own use of the subscription in between isn't charged to the factory.
 */
export const quotaUse = (snapshots: QuotaSnapshot[], previous: QuotaSnapshot[], chainGapMs: number): QuotaUse | null => {
  if (!snapshots.length) return null;
  const windows = [...new Set(snapshots.map((s) => s.window))];
  const perWindow = windows.map((window) => {
    const own = snapshots.filter((s) => s.window === window);
    const before = previous.find((p) => p.window === window && own[0].at - p.at <= chainGapMs && own[0].at >= p.at);
    return { window, used: consumed(before ? [before, ...own] : own), last: own.at(-1) as QuotaSnapshot, chained: Boolean(before) };
  });
  return {
    used: Object.fromEntries(perWindow.map((w) => [w.window, w.used])),
    last: perWindow.map((w) => w.last),
    chained: perWindow.every((w) => w.chained),
  };
};

/** The newest reading per window across the whole ledger. */
export const lastReadings = (entries: CostEntry[]): QuotaSnapshot[] =>
  [...Map.groupBy(entries.flatMap((e) => e.quota?.last ?? []), (s) => s.window).values()].map((readings) =>
    readings.reduce((newest, s) => (s.at > newest.at ? s : newest)),
  );

/** Live usage of a running session and its subagents (tokens grow while it works). */
export const measureSession = (
  sessionID: string,
  cwd: string,
  overrides: Record<string, Price>,
): { sessions: SessionCost[]; tokens: Tokens; apiCost: number; models: string[] } => {
  const sessions = sessionTree(sessionID, null, cwd, priceTable(cwd, overrides));
  return {
    sessions,
    tokens: sessions.reduce((sum, s) => addTokens(sum, s.tokens), ZERO),
    apiCost: sessions.reduce((sum, s) => sum + (s.apiCost ?? 0), 0),
    models: [...new Set(sessions.map((s) => s.model))],
  };
};

export const recordSession = (
  ledger: string,
  cwd: string,
  overrides: Record<string, Price>,
  run: { sessionID: string; agent: string; title: string; meta: CostMeta; chainGapMinutes: number; durationMs?: number },
): CostEntry => {
  const base = { at: new Date().toISOString(), agent: run.agent, title: run.title, sessionID: run.sessionID, ...run.meta, durationMs: run.durationMs };
  const previous = lastReadings(readLedger(ledger));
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
        quota: (() => {
          try {
            return quotaUse(snapshotsOf(sessions.map((s) => s.id), cwd), previous, run.chainGapMinutes * 60_000);
          } catch (e) {
            console.warn(`[factory] quota readings unavailable for ${run.sessionID}: ${String(e).slice(0, 200)}`);
            return null;
          }
        })(),
      };
    } catch (e) {
      return { ...base, sessions: [], tokens: ZERO, reportedCost: 0, apiCost: 0, unpriced: 0, quota: null, error: String(e).slice(0, 500) };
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

export const usd = (n: number): string => `$${n.toFixed(n > 0 && n < 1 ? 4 : 2)}`;

const millions = (n: number): string => `${(n / 1_000_000).toFixed(2)}M`;

export type Row = { key: string; runs: number; sessions: number; tokens: Tokens; apiCost: number; reportedCost: number; quota: Record<string, number> };

export const sumQuota = (entries: CostEntry[]): Record<string, number> =>
  entries.reduce<Record<string, number>>(
    (acc, e) => Object.entries(e.quota?.used ?? {}).reduce((a, [w, u]) => ({ ...a, [w]: (a[w] ?? 0) + u }), acc),
    {},
  );

export const windowLabel = (window: string): string => window.replace('five_hour', '5h').replace('seven_day', 'week').replaceAll('_', ' ');

export const percent = (n: number): string => `${Math.round(n * 100)}%`;

export const groupCosts = <E extends CostEntry>(entries: E[], keyOf: (e: E) => string): Row[] =>
  [...Map.groupBy(entries, keyOf).entries()]
    .map(([key, es]) => ({
      key,
      runs: es.length,
      sessions: es.reduce((n, e) => n + e.sessions.length, 0),
      tokens: es.reduce((t, e) => addTokens(t, e.tokens), ZERO),
      apiCost: es.reduce((n, e) => n + e.apiCost, 0),
      reportedCost: es.reduce((n, e) => n + e.reportedCost, 0),
      quota: sumQuota(es),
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
      quota: {},
    }))
    .sort((a, b) => b.apiCost - a.apiCost);

const table = (title: string, rows: Row[], windows: string[]): string => {
  const width = Math.max(title.length, ...rows.map((r) => r.key.length));
  const quotaHeader = windows.map((w) => windowLabel(w).padStart(9)).join('  ');
  const header = `${title.padEnd(width)}  ${'runs'.padStart(5)}  ${'sessions'.padStart(8)}  ${'input'.padStart(8)}  ${'output'.padStart(8)}  ${'cache rd'.padStart(9)}  ${'API cost'.padStart(10)}  ${'billed'.padStart(9)}${windows.length ? `  ${quotaHeader}` : ''}`;
  const lines = rows.map((r) => {
    const quota = windows.map((w) => (Object.keys(r.quota).length ? percent(r.quota[w] ?? 0) : '-').padStart(9)).join('  ');
    return `${r.key.padEnd(width)}  ${String(r.runs).padStart(5)}  ${String(r.sessions).padStart(8)}  ${millions(r.tokens.input + r.tokens.cacheWrite).padStart(8)}  ${millions(r.tokens.output + r.tokens.reasoning).padStart(8)}  ${millions(r.tokens.cacheRead).padStart(9)}  ${usd(r.apiCost).padStart(10)}  ${usd(r.reportedCost).padStart(9)}${windows.length ? `  ${quota}` : ''}`;
  });
  return [header, '-'.repeat(header.length), ...lines].join('\n');
};

/** The report over the ledgers of one or more projects, by project ID. */
export const costReport = (ledgers: Record<string, CostEntry[]>): string => {
  const several = Object.keys(ledgers).length > 1;
  const entries = Object.entries(ledgers)
    .flatMap(([project, ledger]) => ledger.map((e) => ({ ...e, project })))
    .sort((a, b) => a.at.localeCompare(b.at));
  if (!entries.length) return 'No agent sessions recorded yet.';
  const total = groupCosts(entries, () => 'total')[0];
  const unpriced = entries.reduce((n, e) => n + e.unpriced, 0);
  const errors = entries.filter((e) => e.error).length;
  const windows = Object.keys(total.quota).sort();
  const unchained = entries.filter((e) => e.quota && !e.quota.chained).length;
  return [
    `Factory cost: ${usd(total.apiCost)} API-equivalent, ${usd(total.reportedCost)} billed by providers`,
    ...(windows.length
      ? [
          `Subscription quota used: ${windows.map((w) => `${percent(total.quota[w])} of a ${windowLabel(w)} window (${total.quota[w].toFixed(2)} windows)`).join(', ')}`,
          `Quota now: ${quotaNow(entries)}`,
          ...(unchained ? [`${unchained} runs started after a gap and were measured from their own first reading, so they may slightly undercount.`] : []),
        ]
      : []),
    `${total.runs} agent runs, ${total.sessions} sessions (with subagents), ${entries[0].at.slice(0, 10)} to ${entries.at(-1)?.at.slice(0, 10)}`,
    ...(unpriced ? [`${unpriced} sessions used a model without a price (add it to "pricing" in factory.json); they count as $0.`] : []),
    ...(errors ? [`${errors} runs could not be measured (OpenCode API unreachable); see "error" in the ledger.`] : []),
    '',
    ...(several ? [table('By project', groupCosts(entries, (e) => e.project), windows), ''] : []),
    table('By agent', groupCosts(entries, (e) => e.agent), windows),
    '',
    table('By stage', groupCosts(entries, (e) => e.stage.split(':')[0]), windows),
    '',
    table('By backlog item', groupCosts(entries, (e) => `${several ? `${e.project} ` : ''}${e.item ?? '(none)'}`), windows),
    '',
    table('By model', byModel(entries), windows),
    '',
    table('By day', groupCosts(entries, (e) => e.at.slice(0, 10)).sort((a, b) => a.key.localeCompare(b.key)), windows),
  ].join('\n');
};

/** The latest utilization per window, as the provider last reported it. */
export const quotaNow = (entries: CostEntry[]): string =>
  lastReadings(entries)
    .sort((a, b) => a.window.localeCompare(b.window))
    .map((s) => {
      const resets = new Date(s.resetsAt * 1000);
      const stale = resets.getTime() < Date.now();
      return `${windowLabel(s.window)} ${stale ? '0% (reset since)' : `${percent(s.utilization)} (resets ${resets.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})`}`;
    })
    .join(', ') || 'no readings yet';

export const itemCost = (entries: CostEntry[], item: string): number =>
  entries.filter((e) => e.item === item).reduce((n, e) => n + e.apiCost, 0);
