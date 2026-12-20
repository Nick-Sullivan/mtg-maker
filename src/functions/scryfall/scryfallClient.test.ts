import {
  FakeScryfall,
  installFakeScryfall,
} from "../../test/scryfall/fakeScryfall";
import { runWithTimers } from "../../test/scryfall/timers";

type ScryfallClient = typeof import("./scryfallClient");

let client: ScryfallClient;
let scryfall: FakeScryfall;

beforeEach(async () => {
  jest.useFakeTimers();
  // Fresh module so pacing state doesn't leak between tests
  jest.resetModules();
  client = await import("./scryfallClient");
  scryfall = installFakeScryfall();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  scryfall.uninstall();
  jest.useRealTimers();
});

const API = "https://api.scryfall.com";
const searchUrl = `${API}/cards/search?q=${encodeURIComponent('!"Skullclamp"')}&unique=prints&order=released`;
const namedUrl = `${API}/cards/named?exact=Skullclamp`;
const printingUrl = `${API}/cards/dst/140`;
const collection = () =>
  client.scryfallFetch(`${API}/cards/collection`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifiers: [{ name: "Skullclamp" }] }),
  });

const startTimes = () => {
  const [first, ...rest] = scryfall.requests.map((request) => request.time);
  return [0, ...rest.map((time) => time - first)];
};

describe("scryfallFetch", () => {
  it("starts search-type requests at least 500ms apart", async () => {
    const responses = await runWithTimers(
      Promise.all([
        client.scryfallFetch(searchUrl),
        collection(),
        client.scryfallFetch(namedUrl),
        client.scryfallFetch(searchUrl),
      ]),
    );

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200, 200,
    ]);
    expect(startTimes()).toEqual([0, 500, 1000, 1500]);
  });

  it("starts other requests at least 100ms apart", async () => {
    await runWithTimers(
      Promise.all([1, 2, 3].map(() => client.scryfallFetch(printingUrl))),
    );

    expect(startTimes()).toEqual([0, 100, 200]);
  });

  it("doesn't hold up other requests behind slow searches", async () => {
    await runWithTimers(
      Promise.all([
        client.scryfallFetch(searchUrl),
        client.scryfallFetch(searchUrl),
        client.scryfallFetch(printingUrl),
        client.scryfallFetch(printingUrl),
      ]),
    );

    const time = (path: string) =>
      scryfall.requests
        .filter((request) => request.path.startsWith(path))
        .map((request) => request.time - scryfall.requests[0].time);
    expect(time("/cards/search")).toEqual([0, 500]);
    expect(time("/cards/dst")).toEqual([0, 100]);
  });

  it.each([
    { retryAfter: 2, expectedWait: 2_000 },
    { retryAfter: 600, expectedWait: 65_000 },
    { retryAfter: null, expectedWait: 60_000 },
  ])(
    "waits $expectedWait ms after a 429 with Retry-After $retryAfter, then retries",
    async ({ retryAfter, expectedWait }) => {
      scryfall.failNext(429, { retryAfter });

      const response = await runWithTimers(client.scryfallFetch(searchUrl));

      expect(response.status).toBe(200);
      const [limited, retried] = startTimes();
      expect(retried - limited).toBeGreaterThanOrEqual(expectedWait);
      expect(retried - limited).toBeLessThan(expectedWait + 600);
    },
  );

  it("gives up after one retry", async () => {
    scryfall.failNext(429, { count: 2, retryAfter: 1 });

    const response = await runWithTimers(client.scryfallFetch(searchUrl));

    expect(response.status).toBe(429);
    expect(scryfall.requests).toHaveLength(2);
  });
});
