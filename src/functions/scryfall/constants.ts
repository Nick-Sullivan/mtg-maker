export const SCRYFALL_API_BASE = "https://api.scryfall.com";
// Scryfall allows 2 requests/second to /cards/search, /cards/named and
// /cards/collection, and 10/second to everything else. Going faster gets a
// 429 and a 60 second lockout. https://scryfall.com/docs/api/rate-limits
export const MIN_GAP_SEARCH_MS = 500;
export const MIN_GAP_DEFAULT_MS = 100;
// Upper bound on how long to wait when Scryfall says to back off
export const MAX_RATE_LIMIT_WAIT_MS = 65_000;
// Most identifiers /cards/collection accepts in one request
export const COLLECTION_BATCH_SIZE = 75;
export const CORS_PROXY_URL =
  "https://re3rmgpmh5mw36msge24mcx5qa0hftgk.lambda-url.ap-southeast-2.on.aws/";
