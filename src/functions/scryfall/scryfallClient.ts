import { sleep } from "../sleep";
import {
  MAX_RATE_LIMIT_WAIT_MS,
  MIN_GAP_DEFAULT_MS,
  MIN_GAP_SEARCH_MS,
} from "./constants";

// Endpoints Scryfall limits to 2 requests per second
const SEARCH_PATHS = ["/cards/search", "/cards/named", "/cards/collection"];

// When the next request in each group is allowed to start. Requests reserve
// their slot synchronously, so concurrent callers queue up instead of bursting.
const nextSlot = { search: 0, default: 0 };

const waitForSlot = async (url: string) => {
  const { pathname } = new URL(url);
  const group = SEARCH_PATHS.some((path) => pathname.startsWith(path))
    ? "search"
    : "default";
  const gap = group === "search" ? MIN_GAP_SEARCH_MS : MIN_GAP_DEFAULT_MS;
  const now = Date.now();
  const start = Math.max(now, nextSlot[group]);
  nextSlot[group] = start + gap;
  if (start > now) await sleep(start - now);
};

// Fetch from the Scryfall API, paced to its rate limits. If Scryfall still
// says to back off, wait as long as it asks and retry once: carrying on after
// a 429 just fails every remaining request and risks an IP ban.
export const scryfallFetch = async (
  url: string,
  init?: RequestInit,
): Promise<Response> => {
  await waitForSlot(url);
  const response = await fetch(url, init);
  if (response.status !== 429) return response;

  const retryAfterSeconds = Number(response.headers.get("retry-after")) || 60;
  const waitMs = Math.min(retryAfterSeconds * 1000, MAX_RATE_LIMIT_WAIT_MS);
  console.warn(`Scryfall rate limited, retrying in ${waitMs / 1000}s`);
  await sleep(waitMs);
  await waitForSlot(url);
  return fetch(url, init);
};
