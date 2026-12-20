import { ScryfallCard } from "../../types";

// Card data served by the fake Scryfall. The printings are illustrative, not
// a copy of Scryfall's data, but each group below exists to capture something
// real about how Scryfall's data is shaped.

// Fields Scryfall returns that the app doesn't read, but the fake needs
export interface FakeCard extends ScryfallCard {
  oracle_id: string;
  released_at: string;
  // Tokens and other "extras" are hidden from search without include:extras
  extra?: boolean;
}

const image_uris = (id: string) => ({
  small: `https://cards.scryfall.io/small/front/${id}.jpg`,
  normal: `https://cards.scryfall.io/normal/front/${id}.jpg`,
  large: `https://cards.scryfall.io/large/front/${id}.jpg`,
  png: `https://cards.scryfall.io/png/front/${id}.png`,
  art_crop: `https://cards.scryfall.io/art_crop/front/${id}.jpg`,
  border_crop: `https://cards.scryfall.io/border_crop/front/${id}.jpg`,
});

const oracleIdFor = (name: string) =>
  `oracle-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export const makeCard = (
  overrides: Partial<FakeCard> & Pick<FakeCard, "name" | "set">,
): FakeCard => {
  const collector_number = overrides.collector_number ?? "1";
  const id = overrides.id ?? `${overrides.set}-${collector_number}`;
  return {
    id,
    oracle_id: oracleIdFor(overrides.name),
    set_name: overrides.set.toUpperCase(),
    collector_number,
    released_at: "2020-01-01",
    image_uris: overrides.card_faces ? undefined : image_uris(id),
    ...overrides,
  };
};

// Several printings of one card, released a year apart in the order given
const printingsOf = (
  name: string,
  printings: [set: string, collector_number: string][],
  extra: Partial<FakeCard> = {},
): FakeCard[] =>
  printings.map(([set, collector_number], index) =>
    makeCard({
      name,
      set,
      collector_number,
      released_at: `${2010 + index}-06-01`,
      ...extra,
    }),
  );

// "Fireball" starts with "Fire", the front face of Fire // Ice, so a deck
// with both breaks any lookup that relies on prefix matching alone
const fire = [
  ...printingsOf("Fireball", [
    ["lea", "149"],
    ["m10", "136"],
  ]),
  ...["apc", "dmr"].map((set, index) =>
    makeCard({
      name: "Fire // Ice",
      set,
      collector_number: String(128 + index),
      released_at: `${2001 + index * 20}-06-04`,
      card_faces: [
        { name: "Fire", image_uris: image_uris(`${set}-fire`) },
        { name: "Ice", image_uris: image_uris(`${set}-ice`) },
      ],
    }),
  ),
];

const skullclamp = printingsOf("Skullclamp", [
  ["dst", "140"],
  ["c19", "222"],
  ["msc", "210"],
]);

// A double-faced card: images live on the faces, not the card
const myPrecious = ["hob", "hoa"].map((set, index) =>
  makeCard({
    name: "My Precious // Allure of Power",
    set,
    collector_number: String(176 + index),
    released_at: `2026-08-1${index}`,
    card_faces: [
      { name: "My Precious", image_uris: image_uris(`${set}-front`) },
      { name: "Allure of Power", image_uris: image_uris(`${set}-back`) },
    ],
  }),
);

// Tokens share a name across many different cards: every Insect variant has
// its own oracle id, but all of them are valid art for an "Insect" proxy
const insectVariants = [
  { power: "1", toughness: "1", oracle_text: "Flying" },
  { power: "1", toughness: "1", oracle_text: "Flying, deathtouch" },
  { power: "1", toughness: "1", oracle_text: "" },
  { power: "6", toughness: "1", oracle_text: "Shroud" },
  { power: "1", toughness: "1", oracle_text: "Flying, haste" },
  { power: "0", toughness: "1", oracle_text: "Flying" },
];
export const INSECT_VARIANT_COUNT = insectVariants.length;
const insects = insectVariants.flatMap((variant, variantIndex) =>
  [0, 1, 2].map((printingIndex) =>
    makeCard({
      name: "Insect",
      set: `tin${variantIndex}${printingIndex}`,
      collector_number: "1",
      oracle_id: `oracle-insect-${variantIndex}`,
      released_at: `${2005 + variantIndex * 3 + printingIndex}-03-01`,
      extra: true,
      ...variant,
    }),
  ),
);

// More printings than fit on one 175-card page of search results
export const FOREST_PRINTING_COUNT = 200;
const forests = Array.from({ length: FOREST_PRINTING_COUNT }, (_, index) =>
  makeCard({
    name: "Forest",
    set: `for${index}`,
    collector_number: String(250 + index),
    released_at: new Date(Date.UTC(1993, 7, 5 + index * 30))
      .toISOString()
      .slice(0, 10),
  }),
);

export const defaultCards = (): FakeCard[] => [
  ...fire,
  ...skullclamp,
  ...myPrecious,
  ...insects,
  ...forests,
];

// Distinct filler cards for testing large decks
export const fillerCards = (count: number): FakeCard[] =>
  Array.from({ length: count }, (_, index) =>
    makeCard({
      name: `Filler Card ${index + 1}`,
      set: "fil",
      collector_number: String(index + 1),
    }),
  );
