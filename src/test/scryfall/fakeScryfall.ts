import { defaultCards, FakeCard } from "./cards";

// A stand-in for api.scryfall.com, installed as global.fetch. It serves the
// endpoints the app uses from a fixed list of cards and behaves like the real
// API where that matters to the app:
//   - rate limits: 2/sec on search-type endpoints, 10/sec elsewhere, then a
//     60 second lockout of 429s
//   - search results come in pages of 175, newest first for order=released
//   - tokens only show up in searches with include:extras
//   - /cards/collection takes at most 75 identifiers
// Anything the fake doesn't understand (a new endpoint or query syntax) is
// recorded and fails the test on uninstall(), so the fake has to be extended
// deliberately instead of the app quietly getting empty results.

const API = "https://api.scryfall.com";
const PAGE_SIZE = 175;
const LOCKOUT_MS = 60_000;
const SEARCH_PATHS = ["/cards/search", "/cards/named", "/cards/collection"];
const LIMIT_PER_SECOND = { search: 2, default: 10 };

export interface LoggedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body?: unknown;
  time: number;
  status: number;
}

interface FailOptions {
  count?: number;
  // Seconds; null sends no Retry-After header
  retryAfter?: number | null;
}

export interface FakeScryfall {
  requests: LoggedRequest[];
  // Requests that got a 429, for asserting the app stayed under the limits
  rateLimited: () => LoggedRequest[];
  // Make the next request(s) fail with this status, whatever they are
  failNext: (status: number, options?: FailOptions) => void;
  addCards: (...cards: FakeCard[]) => void;
  // Restores fetch, and throws if the app made a request the fake can't serve
  uninstall: () => void;
}

type Group = keyof typeof LIMIT_PER_SECOND;

const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const error = (status: number, details: string, headers = {}) =>
  json(status, { object: "error", status, details }, headers);

const lower = (value: string | undefined) => (value ?? "").toLowerCase();

const nameMatches = (card: FakeCard, name: string) =>
  lower(card.name) === lower(name) ||
  !!card.card_faces?.some((face) => lower(face.name) === lower(name));

const newestFirst = (a: FakeCard, b: FakeCard) =>
  b.released_at.localeCompare(a.released_at);

export const installFakeScryfall = (
  cards: FakeCard[] = defaultCards(),
): FakeScryfall => {
  const db = [...cards];
  const requests: LoggedRequest[] = [];
  const unsupported: string[] = [];
  const failures: { status: number; retryAfter: number | null }[] = [];
  const recent: Record<Group, number[]> = { search: [], default: [] };
  let lockedUntil = 0;

  // ---- search query parsing: only the forms the app sends ----

  const parseQuery = (q: string) => {
    let rest = q;
    const take = (pattern: RegExp) => {
      const match = rest.match(pattern);
      if (match) rest = rest.replace(match[0], " ");
      return match;
    };
    const includeExtras = !!take(/\binclude:extras\b/);
    const exact = take(/!"([^"]+)"/);
    const oracle = take(/\boracleid:(\S+)/);
    const text = rest.trim();
    if (/[:!"()]/.test(text)) return null; // unsupported syntax
    return {
      includeExtras,
      exactName: exact?.[1],
      oracleId: oracle?.[1],
      text,
    };
  };

  const search = (params: URLSearchParams): Response => {
    const q = params.get("q") ?? "";
    const parsed = parseQuery(q);
    const unique = params.get("unique") ?? "cards";
    const order = params.get("order") ?? "name";
    if (
      !parsed ||
      !["prints", "cards"].includes(unique) ||
      !["released", "edhrec"].includes(order)
    ) {
      unsupported.push(`search ${params.toString()}`);
      throw new Error(`Fake Scryfall can't handle search: ${q}`);
    }

    let results = db.filter(
      (card) =>
        (parsed.includeExtras || !card.extra) &&
        (!parsed.exactName || nameMatches(card, parsed.exactName)) &&
        (!parsed.oracleId || card.oracle_id === parsed.oracleId) &&
        parsed.text
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean)
          .every((word) => lower(card.name).includes(word)),
    );
    if (order === "released") results.sort(newestFirst);
    if (unique === "cards") {
      const seen = new Set<string>();
      results = results.filter((card) => {
        if (seen.has(card.oracle_id)) return false;
        seen.add(card.oracle_id);
        return true;
      });
    }
    if (results.length === 0) {
      return error(404, "Your query didn't match any cards.");
    }

    const page = Number(params.get("page") ?? "1");
    const pageResults = results.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const hasMore = page * PAGE_SIZE < results.length;
    const next = new URLSearchParams(params);
    next.set("page", String(page + 1));
    return json(200, {
      object: "list",
      total_cards: results.length,
      has_more: hasMore,
      next_page: hasMore ? `${API}/cards/search?${next}` : undefined,
      data: pageResults,
    });
  };

  // ---- other endpoints ----

  const collection = (body: unknown): Response => {
    const identifiers = (body as { identifiers?: unknown[] })?.identifiers;
    if (
      !Array.isArray(identifiers) ||
      identifiers.length < 1 ||
      identifiers.length > 75
    ) {
      return error(
        400,
        "The `identifiers` list must have at least 1 and no more than 75 references.",
      );
    }
    const data: FakeCard[] = [];
    const not_found: unknown[] = [];
    for (const identifier of identifiers as Record<string, string>[]) {
      let found: FakeCard | undefined;
      if (identifier.set && identifier.collector_number) {
        found = db.find(
          (card) =>
            lower(card.set) === lower(identifier.set) &&
            lower(card.collector_number) === lower(identifier.collector_number),
        );
      } else if (identifier.name) {
        // Real Scryfall picks a "default" printing; newest is close enough
        found = db
          .filter((card) => nameMatches(card, identifier.name))
          .sort(newestFirst)[0];
      } else {
        unsupported.push(`collection identifier ${JSON.stringify(identifier)}`);
      }
      if (found) data.push(found);
      else not_found.push(identifier);
    }
    return json(200, { object: "list", not_found, data });
  };

  const named = (params: URLSearchParams): Response => {
    const exact = params.get("exact");
    if (!exact) {
      unsupported.push(`named ${params.toString()}`);
      throw new Error("Fake Scryfall only supports /cards/named?exact=");
    }
    const found = db
      .filter((card) => nameMatches(card, exact))
      .sort(newestFirst)[0];
    return found ? json(200, found) : error(404, "No card found.");
  };

  const bySetAndNumber = (set: string, number: string): Response => {
    const found = db.find(
      (card) =>
        lower(card.set) === lower(set) &&
        lower(card.collector_number) === lower(number),
    );
    return found ? json(200, found) : error(404, "No card found.");
  };

  // ---- rate limiting ----

  const rateLimit = (group: Group, now: number): Response | null => {
    if (now < lockedUntil) {
      return error(429, "You are being rate-limited.", {
        "Retry-After": String(Math.ceil((lockedUntil - now) / 1000)),
      });
    }
    recent[group] = recent[group].filter((time) => time > now - 1000);
    recent[group].push(now);
    if (recent[group].length > LIMIT_PER_SECOND[group]) {
      lockedUntil = now + LOCKOUT_MS;
      return error(429, "You are being rate-limited.", {
        "Retry-After": String(LOCKOUT_MS / 1000),
      });
    }
    return null;
  };

  // ---- routing ----

  const route = (method: string, url: URL, body: unknown): Response => {
    const path = url.pathname;
    if (method === "GET" && path === "/cards/search") {
      return search(url.searchParams);
    }
    if (method === "POST" && path === "/cards/collection") {
      return collection(body);
    }
    if (method === "GET" && path === "/cards/named") {
      return named(url.searchParams);
    }
    const setNumber = path.match(/^\/cards\/([^/]+)\/([^/]+)$/);
    if (method === "GET" && setNumber) {
      return bySetAndNumber(
        decodeURIComponent(setNumber[1]),
        decodeURIComponent(setNumber[2]),
      );
    }
    unsupported.push(`${method} ${path}`);
    throw new Error(`Fake Scryfall has no route for ${method} ${path}`);
  };

  const fakeFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const now = Date.now();
    const log = (response: Response) => {
      requests.push({
        method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body,
        time: now,
        status: response.status,
      });
      return response;
    };

    if (url.origin !== API) {
      unsupported.push(`${method} ${url.origin}${url.pathname}`);
      throw new Error(`Fake Scryfall only serves ${API}, not ${url.origin}`);
    }

    const forced = failures.shift();
    if (forced) {
      return log(
        error(
          forced.status,
          "Forced failure",
          forced.retryAfter === null
            ? {}
            : { "Retry-After": String(forced.retryAfter) },
        ),
      );
    }

    const group: Group = SEARCH_PATHS.some((p) => url.pathname.startsWith(p))
      ? "search"
      : "default";
    const limited = rateLimit(group, now);
    if (limited) return log(limited);

    return log(route(method, url, body));
  };

  const originalFetch = global.fetch;
  global.fetch = fakeFetch as typeof fetch;

  return {
    requests,
    rateLimited: () => requests.filter((request) => request.status === 429),
    failNext: (status, { count = 1, retryAfter = 60 } = {}) => {
      for (let i = 0; i < count; i++) failures.push({ status, retryAfter });
    },
    addCards: (...newCards) => db.push(...newCards),
    uninstall: () => {
      global.fetch = originalFetch;
      if (unsupported.length > 0) {
        throw new Error(
          `The app made requests the fake Scryfall doesn't support:\n${unsupported.join("\n")}`,
        );
      }
    },
  };
};
