import { hashOf } from "./construction.hash.js";

/**
 * Rule watch: keeps an eye on the official pages where Tamil Nadu building-rule orders are published and tells a person
 * when something new appears. It NEVER changes the rule pack. A change is only a flag for the licensed engineer to read the
 * new order and, if it matters, to update the pack by hand.
 *
 * Good manners, always on: robots.txt is read first and obeyed (a path it disallows is never fetched), the same page is
 * not fetched again within its minimum interval, pages are fetched one at a time, and the size of a download is capped.
 * The network call itself is injected (Fetcher) so every rule here is testable without internet.
 */
export const RULE_WATCH_AGENT = "RamsBuildingStudioRuleWatch";

export interface WatchSource {
  sourceId: string;
  title: string;
  url: string;
  /** linkIndex = a web page that lists orders; document = one PDF or file that should not change. */
  kind: "linkIndex" | "document";
  purpose: string;
  minimumHoursBetweenChecks: number;
}

/** The watch list. To watch another page, add a row here and nothing else. */
export const WATCH_SOURCES: WatchSource[] = [
  { sourceId: "dtcp-state-rules", title: "DTCP State Rules portal", url: "https://tcp.tn.gov.in/staterules", kind: "linkIndex", minimumHoursBetweenChecks: 6,
    purpose: "Lists the town-planning orders with their G.O. numbers. A new order or a changed link here is the earliest sign of an amendment." },
  { sourceId: "cmda-tncdbr-2019", title: "CMDA copy of TNCDBR 2019 (original text)", url: "https://cmdachennai.gov.in/pdfs/TNCDBR-2019.pdf", kind: "document", minimumHoursBetweenChecks: 24,
    purpose: "The un-amended 2019 rules. This file should never change; if it does, CMDA has replaced it." },
];

export interface WatchLink { text: string; href: string; looksLikeOrder: boolean }
export interface WatchSnapshot {
  sourceId: string;
  checkedAt: string;
  status: "ok" | "blockedByRobots" | "failed";
  httpStatus: number | null;
  contentType: string;
  byteLength: number;
  contentHash: string;
  textHash: string;
  links: WatchLink[];
  note: string;
}
export type WatchChangeKind = "firstSnapshot" | "linksChanged" | "textChanged" | "documentChanged" | "unchanged" | "blockedByRobots" | "failed";
export interface WatchChange {
  changeId: string;
  sourceId: string;
  detectedAt: string;
  kind: WatchChangeKind;
  addedLinks: WatchLink[];
  removedLinks: WatchLink[];
  /** G.O. numbers spotted in the added links, for example "G.O. Ms. No. 123". */
  newOrderReferences: string[];
  summary: string;
  reviewState: "needsEngineerReview" | "info" | "reviewed";
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string;
}
export interface WatchState { sourceId: string; latest: WatchSnapshot | null; changes: WatchChange[] }

export interface FetchResult { status: number; contentType: string; text: string | null; sha256: string; byteLength: number }
export type Fetcher = (url: string, options: { timeoutMilliseconds: number; maximumBytes: number; wantText: boolean }) => Promise<FetchResult>;

export const MAXIMUM_DOWNLOAD_BYTES = 25 * 1024 * 1024;
export const FETCH_TIMEOUT_MILLISECONDS = 20_000;
export const MAXIMUM_CHANGES_KEPT = 40;

/* ------------------------------------------------------------------ robots.txt */

interface RobotsRule { allow: boolean; path: string }
/** Reads the group that names our agent, or the "*" group, as the robots.txt standard describes. */
export const parseRobots = (text: string, agent = RULE_WATCH_AGENT): RobotsRule[] => {
  const groups: { agents: string[]; rules: RobotsRule[] }[] = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === "allow" || field === "disallow") && current) {
      current.rules.push({ allow: field === "allow", path: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  const name = agent.toLowerCase();
  const specific = groups.filter((group) => group.agents.some((candidate) => candidate !== "*" && name.includes(candidate)));
  const chosen = specific.length > 0 ? specific : groups.filter((group) => group.agents.includes("*"));
  return chosen.flatMap((group) => group.rules);
};

/** The longest matching rule wins; on a tie Allow wins; an empty Disallow allows everything. */
export const isAllowedByRobots = (rules: RobotsRule[], pathAndQuery: string): boolean => {
  let best: RobotsRule | null = null;
  for (const rule of rules) {
    if (rule.path === "") continue;
    const pattern = rule.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
    if (!new RegExp(`^${pattern}`).test(pathAndQuery)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
};

/* ------------------------------------------------------------------ reading a page */

const decodeEntities = (text: string): string => text.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
const stripTags = (html: string): string => decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const ORDER_PATTERN = /G\.?\s?O\.?\s*\(?\s*(?:Ms|Rt|D)?\.?\s*\)?\s*(?:No\.?|Number)?\s*[:.]?\s*(\d{1,4})/i;
const LOOKS_LIKE_ORDER = (text: string, href: string): boolean => ORDER_PATTERN.test(text) || /\.pdf(\?|#|$)/i.test(href) || /amend|rule|notification|gazette/i.test(text);

// export const extractLinks = (html: string, baseUrl: string): WatchLink[] => {
//   const withoutScripts = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
//   const found = new Map<string, WatchLink>();
//   const pattern = /<a\b[^>]*?href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
//   let match: RegExpExecArray | null = pattern.exec(withoutScripts);
//   while (match !== null && found.size < 3000) {
//     let href: string;
//     try { href = new URL(decodeEntities(match[1]), baseUrl).toString(); } catch { match = pattern.exec(withoutScripts); continue; }
//     if (/^(javascript|mailto|tel):/i.test(href)) { match = pattern.exec(withoutScripts); continue; }
//     const text = stripTags(match[2]).slice(0, 300);
//     const key = `${href}\u0000${text}`;
//     if (!found.has(key)) found.set(key, { text, href, looksLikeOrder: LOOKS_LIKE_ORDER(text, href) });
//     match = pattern.exec(withoutScripts);
//   }
//   return [...found.values()];
// };


export const extractLinks = (html: string, baseUrl: string): WatchLink[] => {
  const withoutScripts = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  const found = new Map<string, WatchLink>();
  const pattern = /<a\b[^>]*?href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null = pattern.exec(withoutScripts);
  while (match !== null && found.size < 3000) {
    const rawHref = match[1];
    const rawText = match[2];
    if (rawHref === undefined || rawText === undefined) { match = pattern.exec(withoutScripts); continue; }
    let href: string;
    try { href = new URL(decodeEntities(rawHref), baseUrl).toString(); } catch { match = pattern.exec(withoutScripts); continue; }
    if (/^(javascript|mailto|tel):/i.test(href)) { match = pattern.exec(withoutScripts); continue; }
    const text = stripTags(rawText).slice(0, 300);
    const key = `${href}\u0000${text}`;
    if (!found.has(key)) found.set(key, { text, href, looksLikeOrder: LOOKS_LIKE_ORDER(text, href) });
    match = pattern.exec(withoutScripts);
  }
  return [...found.values()];
};

/** The words on the page without scripts, styles and obviously changing parts such as visitor counters. */
export const visibleText = (html: string): string => stripTags(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ")).replace(/\b(visitors?|hits?|counter)\b\s*[:\-]?\s*\d[\d,]*/gi, " ");

export const orderReferencesIn = (links: WatchLink[]): string[] => {
  const references = new Set<string>();
  for (const link of links) {
    const match = ORDER_PATTERN.exec(link.text);
    if (match) references.add(`G.O. No. ${match[1]}`);
  }
  return [...references];
};

export const diffLinks = (previous: WatchLink[], next: WatchLink[]): { added: WatchLink[]; removed: WatchLink[] } => {
  const keyOf = (link: WatchLink): string => `${link.href}\u0000${link.text}`;
  const before = new Set(previous.map(keyOf));
  const after = new Set(next.map(keyOf));
  return { added: next.filter((link) => !before.has(keyOf(link))), removed: previous.filter((link) => !after.has(keyOf(link))) };
};

/* ------------------------------------------------------------------ one check */

export interface CheckOutcome {
  skipped: boolean;
  /** When skipped, the earliest time the next real fetch is allowed. */
  nextAllowedAt: string | null;
  snapshot: WatchSnapshot | null;
  change: WatchChange | null;
}

const emptySnapshot = (source: WatchSource, now: Date, status: WatchSnapshot["status"], note: string, httpStatus: number | null): WatchSnapshot => ({
  sourceId: source.sourceId, checkedAt: now.toISOString(), status, httpStatus, contentType: "", byteLength: 0, contentHash: "", textHash: "", links: [], note,
});

const makeChange = (source: WatchSource, now: Date, kind: WatchChangeKind, summary: string, extra: Partial<WatchChange> = {}): WatchChange => ({
  changeId: hashOf({ sourceId: source.sourceId, at: now.toISOString(), kind, summary }), sourceId: source.sourceId, detectedAt: now.toISOString(), kind,
  addedLinks: [], removedLinks: [], newOrderReferences: [], summary,
  reviewState: kind === "unchanged" ? "info" : kind === "firstSnapshot" || kind === "blockedByRobots" || kind === "failed" ? "info" : "needsEngineerReview",
  reviewedBy: null, reviewedAt: null, reviewNote: "", ...extra,
});

export const checkSource = async (source: WatchSource, state: WatchState | null, fetcher: Fetcher, now: Date): Promise<CheckOutcome> => {
  const lastCheckedAt = state?.latest ? Date.parse(state.latest.checkedAt) : Number.NaN;
  if (Number.isFinite(lastCheckedAt)) {
    const nextAllowed = lastCheckedAt + source.minimumHoursBetweenChecks * 3_600_000;
    if (now.getTime() < nextAllowed) return { skipped: true, nextAllowedAt: new Date(nextAllowed).toISOString(), snapshot: null, change: null };
  }
  const url = new URL(source.url);
  const options = { timeoutMilliseconds: FETCH_TIMEOUT_MILLISECONDS, maximumBytes: MAXIMUM_DOWNLOAD_BYTES };

  // 1. robots.txt first.
  let robotsRules: RobotsRule[] = [];
  try {
    const robots = await fetcher(`${url.origin}/robots.txt`, { ...options, maximumBytes: 512 * 1024, wantText: true });
    if (robots.status >= 500) {
      const snapshot = emptySnapshot(source, now, "failed", `The site's robots.txt could not be read (HTTP ${robots.status}), so nothing was fetched.`, robots.status);
      return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "failed", snapshot.note) };
    }
    if (robots.status === 200 && robots.text) robotsRules = parseRobots(robots.text);
  } catch (error) {
    const snapshot = emptySnapshot(source, now, "failed", `The site's robots.txt could not be reached (${error instanceof Error ? error.message : "network error"}), so nothing was fetched.`, null);
    return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "failed", snapshot.note) };
  }
  if (!isAllowedByRobots(robotsRules, `${url.pathname}${url.search}`)) {
    const snapshot = emptySnapshot(source, now, "blockedByRobots", "The site's robots.txt does not allow automated access to this address. Open it by hand and look for changes.", null);
    return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "blockedByRobots", snapshot.note) };
  }

  // 2. the page itself.
  let result: FetchResult;
  try {
    result = await fetcher(source.url, { ...options, wantText: source.kind === "linkIndex" });
  } catch (error) {
    const snapshot = emptySnapshot(source, now, "failed", `The page could not be reached (${error instanceof Error ? error.message : "network error"}).`, null);
    return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "failed", snapshot.note) };
  }
  if (result.status < 200 || result.status >= 300) {
    const snapshot = emptySnapshot(source, now, "failed", `The page answered HTTP ${result.status}.`, result.status);
    return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "failed", snapshot.note) };
  }
  const links = source.kind === "linkIndex" && result.text ? extractLinks(result.text, source.url) : [];
  const snapshot: WatchSnapshot = {
    sourceId: source.sourceId, checkedAt: now.toISOString(), status: "ok", httpStatus: result.status, contentType: result.contentType, byteLength: result.byteLength,
    contentHash: result.sha256, textHash: result.text ? hashOf(visibleText(result.text)) : "", links, note: "",
  };

  // 3. compare with the last good snapshot.
  const before = state?.latest && state.latest.status === "ok" ? state.latest : null;
  if (!before) return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "firstSnapshot", `First look at this page: ${links.length} link(s), ${result.byteLength.toLocaleString("en-IN")} bytes. Later checks are compared with this.`) };
  if (source.kind === "document") {
    if (before.contentHash === snapshot.contentHash) return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "unchanged", "The file is identical to the last check.") };
    return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "documentChanged", `The file changed (${before.byteLength.toLocaleString("en-IN")} to ${result.byteLength.toLocaleString("en-IN")} bytes). Download it and compare with the copy the rule pack was built from.`) };
  }
  const { added, removed } = diffLinks(before.links, links);
  if (added.length > 0 || removed.length > 0) {
    const orders = orderReferencesIn(added);
    const parts = [`${added.length} new link(s)`, `${removed.length} removed`];
    if (orders.length > 0) parts.push(`orders spotted: ${orders.join(", ")}`);
    return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "linksChanged", `${parts.join("; ")}. An engineer should read what is new.`, { addedLinks: added.slice(0, 100), removedLinks: removed.slice(0, 100), newOrderReferences: orders }) };
  }
  if (before.textHash !== snapshot.textHash) return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "textChanged", "The words on the page changed but no link was added or removed (a date, a title or a note may have been edited).") };
  return { skipped: false, nextAllowedAt: null, snapshot, change: makeChange(source, now, "unchanged", "Nothing new since the last check.") };
};

/** Adds a change to the history. An "unchanged" result replaces a previous "unchanged" one so the list shows real events. */
export const recordOutcome = (state: WatchState | null, sourceId: string, outcome: CheckOutcome): WatchState => {
  const base: WatchState = state ?? { sourceId, latest: null, changes: [] };
  if (outcome.skipped || !outcome.snapshot || !outcome.change) return base;
  const keepsLatest = outcome.snapshot.status !== "ok" && base.latest && base.latest.status === "ok";
  // A failed or blocked check must not erase the last good snapshot the next comparison needs.
  const latest = keepsLatest && base.latest ? { ...base.latest, checkedAt: outcome.snapshot.checkedAt } : outcome.snapshot;
  const changes = outcome.change.kind === "unchanged" && base.changes[0]?.kind === "unchanged" ? base.changes.slice(1) : base.changes;
  return { sourceId, latest, changes: [outcome.change, ...changes].slice(0, MAXIMUM_CHANGES_KEPT) };
};

export const markReviewed = (state: WatchState, changeId: string, reviewer: string, note: string, now: Date): WatchState | null => {
  if (!state.changes.some((change) => change.changeId === changeId)) return null;
  return { ...state, changes: state.changes.map((change) => (change.changeId === changeId ? { ...change, reviewState: "reviewed" as const, reviewedBy: reviewer, reviewedAt: now.toISOString(), reviewNote: note.slice(0, 500) } : change)) };
};
