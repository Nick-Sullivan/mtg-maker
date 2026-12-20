import { installFakeScryfall } from "./fakeScryfall";

// The rate limit tests elsewhere only mean something if the fake really
// enforces Scryfall's limits, so check the fake itself here.

const search = (q: string) =>
  fetch(
    `https://api.scryfall.com/cards/search?q=${encodeURIComponent(q)}&unique=prints&order=released`,
  );

describe("fake Scryfall", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("rate limits searches above 2/sec, then locks out for 60s", async () => {
    const scryfall = installFakeScryfall();
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await search('!"Skullclamp"')).status);
    }
    expect(statuses).toEqual([200, 200, 429]);

    // Still locked out after the window would have cleared
    jest.advanceTimersByTime(5_000);
    expect((await search('!"Skullclamp"')).status).toBe(429);

    jest.advanceTimersByTime(60_000);
    expect((await search('!"Skullclamp"')).status).toBe(200);
    scryfall.uninstall();
  });

  it("allows 10/sec on other endpoints", async () => {
    const scryfall = installFakeScryfall();
    const statuses = [];
    for (let i = 0; i < 11; i++) {
      statuses.push(
        (await fetch("https://api.scryfall.com/cards/dst/140")).status,
      );
    }
    expect(statuses.filter((status) => status === 200)).toHaveLength(10);
    expect(statuses[10]).toBe(429);
    scryfall.uninstall();
  });

  it("hides tokens from searches without include:extras", async () => {
    const scryfall = installFakeScryfall();
    expect((await search('!"Insect"')).status).toBe(404);
    jest.advanceTimersByTime(1_000);
    expect((await search('!"Insect" include:extras')).status).toBe(200);
    scryfall.uninstall();
  });

  it("fails the test when the app sends a query it doesn't understand", async () => {
    const scryfall = installFakeScryfall();
    await expect(search("t:creature cmc>3")).rejects.toThrow();
    expect(() => scryfall.uninstall()).toThrow(/doesn't support/);
  });
});
