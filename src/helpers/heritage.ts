/**
 * Inclusive heritage catalog shared by the dating profile and discovery
 * preference validators.
 *
 * The old model asked for one value from a single ethnicity enum, which could
 * not express "Ghanaian, specifically Asante" or "African American with
 * Caribbean roots". Heritage is therefore tiered:
 *
 *   tier 1  primary connection  GHANAIAN | AFRICAN_DIASPORA | CONTINENTAL_AFRICAN | OPEN_TO_ALL
 *   tier 2  a searchable detail, only when tier 1 calls for it
 *           - Ghanaian groups (all major groupings, not four)
 *           - diaspora roots
 *
 * Values are stored as strings so the catalog can grow without a database
 * migration, and every write is normalized against the catalog here.
 */

export const HERITAGE_IDENTITIES = [
  { value: "GHANAIAN", label: "Ghanaian" },
  { value: "AFRICAN_DIASPORA", label: "African Diaspora" },
  { value: "CONTINENTAL_AFRICAN", label: "Continental African" },
  { value: "OPEN_TO_ALL", label: "Open to All" },
] as const;

export const GHANAIAN_HERITAGE_GROUPS = [
  {
    group: "Akan",
    options: [
      { value: "AKAN", label: "Akan" },
      { value: "ASANTE", label: "Asante" },
      { value: "FANTE", label: "Fante" },
      { value: "AKUAPEM", label: "Akuapem" },
      { value: "BONO", label: "Bono" },
    ],
  },
  {
    group: "Ga-Adangbe",
    options: [{ value: "GA_ADANGME", label: "Ga-Adangbe" }],
  },
  { group: "Ewe", options: [{ value: "EWE", label: "Ewe" }] },
  {
    group: "Nkonya Tepo",
    options: [{ value: "NKONYA_TEPO", label: "Nkonya Tepo" }],
  },
  {
    group: "Mole-Dagbani",
    options: [{ value: "MOLE_DAGBANI", label: "Mole-Dagbani" }],
  },
  { group: "Guan", options: [{ value: "GUAN", label: "Guan" }] },
  { group: "Gurma", options: [{ value: "GURMA", label: "Gurma" }] },
  { group: "Grusi", options: [{ value: "GRUSI", label: "Grusi" }] },
  { group: "Mande", options: [{ value: "MANDE", label: "Mande" }] },
  { group: "Other", options: [{ value: "OTHER", label: "Other Ghanaian" }] },
] as const;

export const DIASPORA_ROOTS = [
  { value: "AFRICAN_AMERICAN", label: "African American" },
  { value: "JAMAICAN", label: "Jamaican" },
  { value: "TRINIDADIAN", label: "Trinidadian" },
  { value: "HAITIAN", label: "Haitian" },
  { value: "AFRO_BRAZILIAN", label: "Afro-Brazilian" },
  { value: "BLACK_BRITISH", label: "Black British" },
  { value: "BLACK_EUROPEAN", label: "Black European" },
  { value: "AFRO_LATINO", label: "Afro-Latino" },
  { value: "CARIBBEAN_OTHER", label: "Other Caribbean" },
  { value: "OTHER", label: "Other" },
] as const;

export const HERITAGE_CATALOG = {
  primaryHeritage: HERITAGE_IDENTITIES,
  ghanaianHeritage: GHANAIAN_HERITAGE_GROUPS,
  diasporaRoots: DIASPORA_ROOTS,
};

const HERITAGE_IDENTITY_VALUES = HERITAGE_IDENTITIES.map((option) => option.value);
const GHANAIAN_HERITAGE_VALUES = GHANAIAN_HERITAGE_GROUPS.flatMap((group) =>
  group.options.map((option) => option.value),
);
const DIASPORA_ROOT_VALUES = DIASPORA_ROOTS.map((option) => option.value);

const HERITAGE_IDENTITY_ALIASES: Record<string, string> = {
  GHANA: "GHANAIAN",
  DIASPORA: "AFRICAN_DIASPORA",
  AFRICAN_DESCENT: "AFRICAN_DIASPORA",
  AFRICAN: "CONTINENTAL_AFRICAN",
  CONTINENTAL_AFRICA: "CONTINENTAL_AFRICAN",
  OPEN: "OPEN_TO_ALL",
  ANY: "OPEN_TO_ALL",
  ALL: "OPEN_TO_ALL",
};

const GHANAIAN_HERITAGE_ALIASES: Record<string, string> = {
  ASHANTI: "ASANTE",
  GA: "GA_ADANGME",
  ADANGBE: "GA_ADANGME",
  GA_ADANGBE: "GA_ADANGME",
  ADANGME: "GA_ADANGME",
  NKONYA: "NKONYA_TEPO",
  TEPO: "NKONYA_TEPO",
  DAGOMBA: "MOLE_DAGBANI",
  MAMPRUSI: "MOLE_DAGBANI",
  NANUMBA: "MOLE_DAGBANI",
  GONJA: "GUAN",
};

const DIASPORA_ROOT_ALIASES: Record<string, string> = {
  AFRO_AMERICAN: "AFRICAN_AMERICAN",
  BLACK_AMERICAN: "AFRICAN_AMERICAN",
  JAMAICA: "JAMAICAN",
  TRINIDAD: "TRINIDADIAN",
  HAITI: "HAITIAN",
  BRAZILIAN: "AFRO_BRAZILIAN",
  BLACK_BRITAIN: "BLACK_BRITISH",
  BRITISH: "BLACK_BRITISH",
  AFRO_LATIN: "AFRO_LATINO",
  LATINO: "AFRO_LATINO",
  CARIBBEAN: "CARIBBEAN_OTHER",
};

function normalizeAgainst(
  value: string,
  allowed: readonly string[],
  aliases: Record<string, string>,
): string | null {
  if (typeof value !== "string") return null;
  const key = value
    .trim()
    .toUpperCase()
    .replace(/[\s\-/]+/g, "_");
  if (!key) return null;
  if (allowed.includes(key)) return key;
  return aliases[key] ?? null;
}

export function normalizeHeritageIdentity(value: string): string | null {
  return normalizeAgainst(value, HERITAGE_IDENTITY_VALUES, HERITAGE_IDENTITY_ALIASES);
}

export function normalizeGhanaianHeritage(value: string): string | null {
  return normalizeAgainst(value, GHANAIAN_HERITAGE_VALUES, GHANAIAN_HERITAGE_ALIASES);
}

export function normalizeDiasporaRoot(value: string): string | null {
  return normalizeAgainst(value, DIASPORA_ROOT_VALUES, DIASPORA_ROOT_ALIASES);
}
