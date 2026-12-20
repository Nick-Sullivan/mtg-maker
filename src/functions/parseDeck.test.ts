import { parseDeck } from "./parseDeck";

// Each case here comes from a real export format or card that once parsed
// wrongly, so they are pinned down individually.

const parseOne = (line: string) => {
  const { cards } = parseDeck(line);
  expect(cards).toHaveLength(1);
  return cards[0];
};

describe("parseDeck", () => {
  describe("quantity and name", () => {
    it.each([
      ["1x Skullclamp", 1],
      ["4 Skullclamp", 4],
      ["Skullclamp", 1],
    ])("reads %p", (line, quantity) => {
      expect(parseOne(line)).toMatchObject({ quantity, name: "Skullclamp" });
    });

    it("counts total and unique cards", () => {
      expect(parseDeck("2x Skullclamp\n3 Forest\n\n")).toMatchObject({
        numCards: 5,
        numUniqueCards: 2,
      });
    });
  });

  describe("printing info", () => {
    it("reads this app's [SET:NUM] format", () => {
      expect(parseOne("1x Hornet Queen [M15:178]")).toMatchObject({
        name: "Hornet Queen",
        requestedSet: "M15",
        requestedCollectorNumber: "178",
      });
    });

    it("treats a blank [:] as no printing", () => {
      const card = parseOne("1x Rockfall Vale [:]");
      expect(card.name).toBe("Rockfall Vale");
      expect(card.requestedSet).toBeUndefined();
    });

    it("reads [CUSTOM] alongside a printing", () => {
      expect(parseOne("1x Skullclamp [CUSTOM] [MSC:210]")).toMatchObject({
        name: "Skullclamp",
        hasCustomImage: true,
        requestedSet: "MSC",
      });
    });

    it.each([
      ["1x Aang, at the Crossroads (TLA) 203", "TLA", "203"],
      // Promo collector numbers carry a letter
      ["1x Lotus Cobra (PZNR) 203p", "PZNR", "203p"],
      // Some exports give the set with no collector number
      ["1x Juggernaut (2ED)", "2ED", undefined],
    ])("reads Moxfield's (SET) number from %p", (line, set, number) => {
      const card = parseOne(line);
      expect(card.requestedSet).toBe(set);
      expect(card.requestedCollectorNumber).toBe(number);
      expect(card.name).not.toMatch(/\(/);
    });

    it.each(["1x Skullclamp (C19) 222 *F*", "1x Skullclamp (C19) 222 #Ramp"])(
      "drops Moxfield's finish and category suffixes from %p",
      (line) => {
        expect(parseOne(line)).toMatchObject({
          name: "Skullclamp",
          requestedSet: "C19",
          requestedCollectorNumber: "222",
        });
      },
    );

    it("prefers [SET:NUM] over a Moxfield suffix", () => {
      expect(parseOne("1x Skullclamp (C19) 222 [MSC:210]")).toMatchObject({
        requestedSet: "MSC",
        requestedCollectorNumber: "210",
      });
    });
  });

  describe("double faced cards", () => {
    it.each([
      "1x My Precious / Allure of Power",
      "1x My Precious // Allure of Power",
    ])("normalises %p to Scryfall's ' // '", (line) => {
      expect(parseOne(line).name).toBe("My Precious // Allure of Power");
    });
  });

  describe("lines that aren't cards", () => {
    it.each([
      "Commander",
      "Commander (1)",
      "SIDEBOARD:",
      "Deck",
      "Maybeboard (3)",
      "Tokens",
      // A header that an earlier load wrote back out as a card line
      "1x SIDEBOARD:",
    ])("skips the section header %p", (header) => {
      expect(parseDeck(`${header}\n1x Skullclamp`).cards).toEqual([
        expect.objectContaining({ name: "Skullclamp" }),
      ]);
    });

    it("skips Arena's About section, including the deck name", () => {
      const { cards } = parseDeck(
        "About\nName Xira Insects\n\nDeck\n1 Skullclamp\n1 Forest",
      );
      expect(cards.map((card) => card.name)).toEqual(["Skullclamp", "Forest"]);
    });

    it("skips a stray Arena deck name line", () => {
      expect(parseDeck("Name My Deck\n1 Skullclamp").cards).toHaveLength(1);
    });

    it("keeps Name Dropping, the one real card that starts with 'Name '", () => {
      expect(parseOne("1x Name Dropping").name).toBe("Name Dropping");
    });
  });
});
