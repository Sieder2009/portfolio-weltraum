// The stars in the sky for the people who starred the repository on GitHub: each one gets a star with a rarity, as
// with loot in games (Gewöhnlich … Mythisch), and one of twenty kinds per rarity. Rarity, kind and place in the
// sky come from the GitHub name alone, so everyone sees the same star for the same person, on every visit.
// The rarer, the bigger the star and the richer its design (see src/three/gazerStars.ts, which draws them).

export interface Rarity {
  id: string;
  name: string;
  /** colour of the rarity (label, note, tip) */
  color: string;
  /** chance in percent */
  chance: number;
  /** drawn size in CSS pixels (the whole sprite, halo and rays included) */
  size: number;
}

export const RARITIES: Rarity[] = [
  { id: "gewoehnlich", name: "Gewöhnlich", color: "#b8bfcc", chance: 44, size: 16 },
  { id: "ungewoehnlich", name: "Ungewöhnlich", color: "#5fd36a", chance: 26, size: 26 },
  { id: "selten", name: "Selten", color: "#4aa8ff", chance: 15, size: 40 },
  { id: "episch", name: "Episch", color: "#b066ff", chance: 9, size: 58 },
  { id: "legendaer", name: "Legendär", color: "#ffb02e", chance: 5, size: 84 },
  { id: "mythisch", name: "Mythisch", color: "#ff4f7a", chance: 1, size: 120 },
];

/**
 * How a kind of star looks. Everything left out is off. Colours as hex: `core` the hot centre, `glow` the halo,
 * rings and other parts.
 */
export interface StarLook {
  name: string;
  core: number;
  glow: number;
  /** number of rays (diffraction spikes or flares), their length (0…1 of the sprite) and how fast they turn */
  spikes?: number;
  spikeLen?: number;
  spin?: number;
  /** rings around the star, the first at radius `ringR` (0…1) */
  rings?: number;
  ringR?: number;
  /** a companion star circling it */
  binary?: boolean;
  /** two beams sweeping round, like a pulsar */
  beams?: boolean;
  /** spiral arms */
  arms?: number;
  /** flickering corona, 0…1 */
  corona?: number;
  /** small moons/sparks circling it */
  orbiters?: number;
  /** a dark disc in front of the core, only a bright rim stays (eclipse) */
  eclipse?: boolean;
  /** a cloud of gas around it, 0…1 */
  nebula?: number;
  /** the outline of a polygon (crystal), number of corners */
  sides?: number;
  /** colours run through the rainbow */
  rainbow?: boolean;
  /** breathing brightness, speed */
  pulse?: number;
}

/** twenty kinds for each rarity, from plain to grand */
export const STAR_KINDS: StarLook[][] = [
  // Gewöhnlich: small points of light, told apart by colour and a hint of form
  [
    { name: "Roter Zwerg", core: 0xffd2b0, glow: 0xff5a3a },
    { name: "Oranger Zwerg", core: 0xffe2c0, glow: 0xff9a3c },
    { name: "Gelber Zwerg", core: 0xfff4d8, glow: 0xffd24a },
    { name: "Weißer Zwerg", core: 0xffffff, glow: 0xcfe0ff },
    { name: "Brauner Zwerg", core: 0xe8b090, glow: 0x9a4a2a },
    { name: "Blauer Funke", core: 0xeef6ff, glow: 0x5a9bff },
    { name: "Grüner Schimmer", core: 0xeaffef, glow: 0x5fd38a },
    { name: "Glutpunkt", core: 0xffe0c8, glow: 0xff3a1a, pulse: 1.2 },
    { name: "Mondstaub", core: 0xf4f0e8, glow: 0xa8a49a },
    { name: "Eisfunke", core: 0xf0ffff, glow: 0x8ef0ff },
    { name: "Bernsteinstern", core: 0xfff0d0, glow: 0xe0a040 },
    { name: "Rosenstaub", core: 0xffe8f0, glow: 0xff7aa8 },
    { name: "Doppelpunkt", core: 0xfff6e0, glow: 0xffc070, binary: true },
    { name: "Kleiner Kreuzer", core: 0xffffff, glow: 0xb0c8ff, spikes: 4, spikeLen: 0.55 },
    { name: "Flackerlicht", core: 0xfff8e8, glow: 0xffb060, pulse: 3.2 },
    { name: "Nebelfleck", core: 0xe8f0ff, glow: 0x7a8cff, nebula: 0.35 },
    { name: "Kupferstern", core: 0xffe0c8, glow: 0xc8643a },
    { name: "Fliederstern", core: 0xf6eeff, glow: 0xb08cff },
    { name: "Aschestern", core: 0xe0e0e0, glow: 0x6a6a72 },
    { name: "Polarstern", core: 0xffffff, glow: 0x9ad8ff, spikes: 4, spikeLen: 0.7 },
  ],
  // Ungewöhnlich: short rays, companions, a first ring
  [
    { name: "Smaragdkreuz", core: 0xf0fff4, glow: 0x3ad66a, spikes: 4, spikeLen: 0.8 },
    { name: "Jadestern", core: 0xeafff0, glow: 0x4ab87a, spikes: 6, spikeLen: 0.6 },
    { name: "Zwillingssonne", core: 0xfff4d0, glow: 0xffb040, binary: true, spikes: 4, spikeLen: 0.5 },
    { name: "Grüner Ring", core: 0xf0fff0, glow: 0x6ae07a, rings: 1, ringR: 0.5 },
    { name: "Laubfunke", core: 0xf4ffe8, glow: 0x8ad04a, pulse: 2 },
    { name: "Mintkristall", core: 0xf0fffa, glow: 0x5ae0c0, sides: 4 },
    { name: "Waldnebel", core: 0xe8ffe8, glow: 0x3aa860, nebula: 0.6 },
    { name: "Giftstern", core: 0xf8ffd8, glow: 0xa8f030, spikes: 4, spikeLen: 0.7, spin: 0.3 },
    { name: "Seegras-Doppel", core: 0xe8fff4, glow: 0x30c890, binary: true },
    { name: "Olivlicht", core: 0xf8f8e0, glow: 0x98a838, rings: 1, ringR: 0.38 },
    { name: "Grüner Riese", core: 0xf0fff0, glow: 0x50ff70, corona: 0.3 },
    { name: "Türkisfunke", core: 0xf0ffff, glow: 0x30d8d0, spikes: 6, spikeLen: 0.5, spin: 0.2 },
    { name: "Mooslicht", core: 0xeef8e0, glow: 0x6a9a3a, nebula: 0.4, pulse: 1 },
    { name: "Wächterstern", core: 0xffffff, glow: 0x60e080, orbiters: 1 },
    { name: "Limettenblitz", core: 0xfaffe0, glow: 0xc0ff40, spikes: 8, spikeLen: 0.45 },
    { name: "Grünes Auge", core: 0xe0ffe8, glow: 0x20c060, rings: 1, ringR: 0.3, pulse: 1.5 },
    { name: "Pfefferminzstern", core: 0xffffff, glow: 0x80ffd0, sides: 6 },
    { name: "Irrlicht", core: 0xe8fff8, glow: 0x70ffb0, pulse: 4, nebula: 0.3 },
    { name: "Grüner Pfeil", core: 0xf8fff0, glow: 0x50d040, spikes: 3, spikeLen: 0.75 },
    { name: "Frühlingsstern", core: 0xfffff0, glow: 0x90e060, spikes: 4, spikeLen: 0.6, rings: 1, ringR: 0.45 },
  ],
  // Selten: rays and rings together, crystals, first moons
  [
    { name: "Saphirstern", core: 0xf0f8ff, glow: 0x3a8cff, spikes: 4, spikeLen: 0.9, rings: 1, ringR: 0.45 },
    { name: "Blauer Riese", core: 0xffffff, glow: 0x4a90ff, corona: 0.5, spikes: 6, spikeLen: 0.6 },
    { name: "Eiskristall", core: 0xf4ffff, glow: 0x80d8ff, sides: 6, spikes: 6, spikeLen: 0.7 },
    { name: "Ozeanauge", core: 0xe8f8ff, glow: 0x2070e0, rings: 2, ringR: 0.32 },
    { name: "Kobaltdoppel", core: 0xf0f4ff, glow: 0x3050ff, binary: true, rings: 1, ringR: 0.55 },
    { name: "Gletscherlicht", core: 0xffffff, glow: 0xa0e0ff, nebula: 0.6, spikes: 4, spikeLen: 0.8 },
    { name: "Mondhüter", core: 0xf0f8ff, glow: 0x60a0ff, orbiters: 2, rings: 1, ringR: 0.42 },
    { name: "Sturmstern", core: 0xf0faff, glow: 0x40b0ff, spikes: 8, spikeLen: 0.7, spin: 0.5 },
    { name: "Tiefseeperle", core: 0xe0f0ff, glow: 0x1a5ac0, pulse: 1.5, rings: 1, ringR: 0.25, nebula: 0.4 },
    { name: "Himmelsrad", core: 0xffffff, glow: 0x5ab0ff, spikes: 12, spikeLen: 0.5, spin: 0.4 },
    { name: "Azurprisma", core: 0xf4fbff, glow: 0x30a0ff, sides: 3, rings: 1, ringR: 0.6 },
    { name: "Frostdiamant", core: 0xffffff, glow: 0x90f0ff, sides: 4, spikes: 4, spikeLen: 0.9 },
    { name: "Blauer Pulsar", core: 0xf0f8ff, glow: 0x50a0ff, beams: true },
    { name: "Wellenstern", core: 0xe8f8ff, glow: 0x40c0ff, rings: 3, ringR: 0.26, pulse: 1.2 },
    { name: "Nordlichtstern", core: 0xf0fff8, glow: 0x40e0c0, nebula: 0.7, corona: 0.3 },
    { name: "Indigokern", core: 0xe8e8ff, glow: 0x4a40e0, corona: 0.4, rings: 1, ringR: 0.5 },
    { name: "Zwillingsblau", core: 0xf0f8ff, glow: 0x40a0ff, binary: true, spikes: 4, spikeLen: 0.8 },
    { name: "Kometenkern", core: 0xffffff, glow: 0x70c0ff, orbiters: 1, spikes: 2, spikeLen: 0.95 },
    { name: "Lapislicht", core: 0xe8f0ff, glow: 0x2a60d0, sides: 5, pulse: 1 },
    { name: "Cyanspirale", core: 0xf0ffff, glow: 0x30e0ff, arms: 2 },
  ],
  // Episch: turning rays, double rings, beams, spirals, gas clouds
  [
    { name: "Amethystkrone", core: 0xfaf0ff, glow: 0xa050ff, spikes: 8, spikeLen: 0.85, spin: 0.3, rings: 2, ringR: 0.35 },
    { name: "Violetter Pulsar", core: 0xf8f0ff, glow: 0xb060ff, beams: true, rings: 1, ringR: 0.3 },
    { name: "Nebula Purpura", core: 0xfff0ff, glow: 0xc040ff, nebula: 1, spikes: 4, spikeLen: 0.9 },
    { name: "Seelenspirale", core: 0xf8f0ff, glow: 0x9040ff, arms: 2, corona: 0.3 },
    { name: "Dreimondstern", core: 0xfaf4ff, glow: 0xb080ff, orbiters: 3, rings: 1, ringR: 0.5 },
    { name: "Schattenprisma", core: 0xf0e8ff, glow: 0x8040e0, sides: 6, rings: 2, ringR: 0.3, spin: 0.2 },
    { name: "Magentaherz", core: 0xfff0fa, glow: 0xff40d0, pulse: 2, corona: 0.6, spikes: 6, spikeLen: 0.6 },
    { name: "Doppelnova", core: 0xfff0ff, glow: 0xc060ff, binary: true, rings: 2, ringR: 0.4 },
    { name: "Arkanwirbel", core: 0xf8f0ff, glow: 0xa040ff, arms: 3, spikes: 4, spikeLen: 0.7 },
    { name: "Orchideenstern", core: 0xfff4ff, glow: 0xe070ff, spikes: 5, spikeLen: 0.8, spin: 0.4, nebula: 0.5 },
    { name: "Gewitterkern", core: 0xf4f0ff, glow: 0x7a50ff, corona: 0.9, pulse: 3 },
    { name: "Mitternachtsrad", core: 0xf0e8ff, glow: 0x6030d0, spikes: 16, spikeLen: 0.6, spin: 0.6, rings: 1, ringR: 0.25 },
    { name: "Traumfänger", core: 0xfff0ff, glow: 0xd080ff, rings: 3, ringR: 0.28, orbiters: 2 },
    { name: "Lila Leuchtturm", core: 0xffffff, glow: 0xa060ff, beams: true, spikes: 4, spikeLen: 0.6 },
    { name: "Geisternebel", core: 0xf8f4ff, glow: 0x9080ff, nebula: 0.9, orbiters: 2 },
    { name: "Hexenstern", core: 0xf8e8ff, glow: 0xb030ff, sides: 5, spikes: 5, spikeLen: 0.85, spin: -0.3 },
    { name: "Plasmaauge", core: 0xfff0ff, glow: 0xff50ff, rings: 1, ringR: 0.35, corona: 0.7 },
    { name: "Kristallnova", core: 0xffffff, glow: 0xc090ff, sides: 8, spikes: 8, spikeLen: 0.75, pulse: 1 },
    { name: "Zeitwirbel", core: 0xf8f0ff, glow: 0x8a50ff, arms: 4, spin: 0.5 },
    { name: "Dunkle Mondsichel", core: 0xf4ecff, glow: 0xa070ff, eclipse: true, spikes: 4, spikeLen: 0.6 },
  ],
  // Legendär: coronas, spiral galaxies, many moons, eclipses, golden fire
  [
    { name: "Goldene Sonne", core: 0xfffaf0, glow: 0xffb020, corona: 1, spikes: 12, spikeLen: 0.8, spin: 0.15, rings: 1, ringR: 0.4 },
    { name: "Phönixstern", core: 0xfff4e0, glow: 0xff7a10, corona: 1, arms: 3, pulse: 1.5 },
    { name: "Sonnenfinsternis", core: 0xffffff, glow: 0xffc040, eclipse: true, corona: 1, spikes: 8, spikeLen: 0.9 },
    { name: "Königsspirale", core: 0xfff8e8, glow: 0xffa030, arms: 2, orbiters: 3, rings: 1, ringR: 0.55 },
    { name: "Drachenauge", core: 0xfff0d0, glow: 0xff6a00, rings: 2, ringR: 0.3, beams: true, corona: 0.6 },
    { name: "Bernsteingalaxie", core: 0xfff6e0, glow: 0xe8a040, arms: 4, nebula: 0.7 },
    { name: "Goldkrone", core: 0xffffff, glow: 0xffd040, sides: 8, spikes: 16, spikeLen: 0.7, spin: 0.25, orbiters: 4 },
    { name: "Doppelsonne", core: 0xfff8e0, glow: 0xffb840, binary: true, corona: 0.8, rings: 2, ringR: 0.42 },
    { name: "Titanenherz", core: 0xfff4e8, glow: 0xff9020, pulse: 2.2, corona: 1, rings: 3, ringR: 0.3 },
    { name: "Himmelsschmiede", core: 0xffffff, glow: 0xffa040, spikes: 6, spikeLen: 1, spin: 0.5, nebula: 0.6, orbiters: 2 },
    { name: "Sonnenrad", core: 0xfffaf0, glow: 0xffc030, spikes: 24, spikeLen: 0.65, spin: 0.35, rings: 1, ringR: 0.3 },
    { name: "Goldener Pulsar", core: 0xffffff, glow: 0xffc850, beams: true, orbiters: 3, corona: 0.5 },
    { name: "Feuerspirale", core: 0xfff0e0, glow: 0xff5020, arms: 3, spikes: 4, spikeLen: 0.9, corona: 0.6 },
    { name: "Ringwelt", core: 0xfff8f0, glow: 0xffb060, rings: 4, ringR: 0.24, orbiters: 4 },
    { name: "Löwenstern", core: 0xfff4d8, glow: 0xffa818, corona: 1, sides: 6, spikes: 6, spikeLen: 0.85 },
    { name: "Ewige Flamme", core: 0xffeedd, glow: 0xff7020, nebula: 1, corona: 0.8, pulse: 3 },
    { name: "Krone der Finsternis", core: 0xfff8e0, glow: 0xffd070, eclipse: true, rings: 2, ringR: 0.4, orbiters: 3 },
    { name: "Sternenthron", core: 0xffffff, glow: 0xffc040, sides: 4, rings: 2, ringR: 0.45, spikes: 8, spikeLen: 0.95, spin: -0.2 },
    { name: "Sonnenwirbel", core: 0xfff4e0, glow: 0xffb030, arms: 5, spin: 0.6, corona: 0.5 },
    { name: "Goldener Komet", core: 0xffffff, glow: 0xffd880, orbiters: 6, spikes: 2, spikeLen: 1, nebula: 0.5 },
  ],
  // Mythisch: everything at once, in shifting colours
  [
    { name: "Regenbogennova", core: 0xffffff, glow: 0xff5080, rainbow: true, corona: 1, spikes: 12, spikeLen: 0.9, spin: 0.3, rings: 2, ringR: 0.35 },
    { name: "Weltenspirale", core: 0xfff4f8, glow: 0xff4060, rainbow: true, arms: 3, orbiters: 5, nebula: 0.8 },
    { name: "Ursonne", core: 0xffffff, glow: 0xff3050, corona: 1, rings: 3, ringR: 0.28, pulse: 1.5, spikes: 8, spikeLen: 1 },
    { name: "Schwarze Sonne", core: 0xffffff, glow: 0xff2a50, eclipse: true, corona: 1, arms: 2, rings: 2, ringR: 0.42 },
    { name: "Herz des Kosmos", core: 0xfff0f4, glow: 0xff4080, rainbow: true, pulse: 2, nebula: 1, corona: 0.8, orbiters: 3 },
    { name: "Zwillingsgötter", core: 0xffffff, glow: 0xff5070, binary: true, beams: true, rings: 2, ringR: 0.4, corona: 0.7 },
    { name: "Ewiges Auge", core: 0xfff8f8, glow: 0xff3a6a, rings: 4, ringR: 0.22, beams: true, eclipse: true },
    { name: "Prisma der Zeit", core: 0xffffff, glow: 0xff60a0, rainbow: true, sides: 6, spikes: 6, spikeLen: 1, spin: 0.4, rings: 2, ringR: 0.3 },
    { name: "Galaxienkrone", core: 0xfff8f0, glow: 0xff4a4a, arms: 4, orbiters: 8, rings: 1, ringR: 0.6, corona: 0.6 },
    { name: "Supernova", core: 0xffffff, glow: 0xff7040, nebula: 1, rings: 3, ringR: 0.3, spikes: 16, spikeLen: 0.95, pulse: 1 },
    { name: "Sternenseele", core: 0xfff4ff, glow: 0xe040ff, rainbow: true, arms: 2, corona: 1, beams: true },
    { name: "Ursprung", core: 0xffffff, glow: 0xff3060, rainbow: true, sides: 3, rings: 3, ringR: 0.3, orbiters: 6, spin: 0.5 },
    { name: "Blutmond-Nova", core: 0xffe8e8, glow: 0xff1a3a, eclipse: true, nebula: 0.9, spikes: 8, spikeLen: 1, corona: 0.8 },
    { name: "Himmelsdrache", core: 0xffffff, glow: 0xff4040, arms: 5, spin: 0.8, corona: 1, orbiters: 4 },
    { name: "Ewige Doppelsonne", core: 0xffffff, glow: 0xff6080, rainbow: true, binary: true, arms: 2, rings: 2, ringR: 0.45, pulse: 1.2 },
    { name: "Thron der Sterne", core: 0xfffaf8, glow: 0xff3a70, sides: 8, spikes: 24, spikeLen: 0.85, spin: 0.25, rings: 3, ringR: 0.26, corona: 0.6 },
    { name: "Kosmischer Leuchtturm", core: 0xffffff, glow: 0xff4a8a, beams: true, rainbow: true, orbiters: 4, nebula: 0.7 },
    { name: "Unendlichkeit", core: 0xfff8ff, glow: 0xff50c0, rainbow: true, rings: 5, ringR: 0.2, pulse: 2.5 },
    { name: "Sternenschmiede", core: 0xffffff, glow: 0xff5030, corona: 1, nebula: 1, spikes: 6, spikeLen: 1, spin: -0.4, orbiters: 6 },
    { name: "Anfang und Ende", core: 0xffffff, glow: 0xff2050, rainbow: true, eclipse: true, arms: 3, rings: 2, ringR: 0.5, beams: true, corona: 1 },
  ],
];

/** a person who starred the repository: GitHub name and when (ISO time, may be empty) */
export interface Stargazer {
  login: string;
  at: string;
  /** the picture on GitHub (avatars.githubusercontent.com), if known */
  avatar?: string;
  /** what GitHub tells about the person; only fetched for rare stars (see RARE_TIER) */
  profile?: GazerProfile;
}

export interface GazerProfile {
  name?: string;
  bio?: string;
  followers?: number;
  repos?: number;
}

/** from this rarity on (Selten), a star shows its owner's GitHub profile: picture and name at the star, a card on click */
export const RARE_TIER = 2;

/** friends of the site: they always get one of the rarest stars (GitHub names, any case) */
const CHOSEN = new Set(["plattnericus", "ryhox"]);

/** a GitHub picture, or nothing: only https addresses on GitHub's picture server are used */
export function avatarUrl(url: unknown, size: number) {
  if (typeof url !== "string" || !/^https:\/\/avatars\.githubusercontent\.com\/[\w/?=&.-]+$/.test(url)) return null;
  return `${url}${url.includes("?") ? "&" : "?"}s=${size}`;
}

export interface GazerStar extends Stargazer {
  tier: number;
  kind: number;
  rarity: Rarity;
  look: StarLook;
  /** two numbers 0…1 for the place in the sky */
  place: [number, number];
  /** a star of the gallery of all kinds, not of a real person */
  demo?: boolean;
}

/** FNV-1a, 32 bit, then a little extra mixing: a steady number for a name */
function hash(text: string, salt: number) {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The star of a person: rarity, kind and place, always the same for the same GitHub name. */
export function starFor(g: Stargazer): GazerStar {
  const name = g.login.toLowerCase();
  let roll = hash(name, 1) * 100;
  let tier = 0;
  for (; tier < RARITIES.length - 1; tier++) {
    roll -= RARITIES[tier].chance;
    if (roll < 0) break;
  }
  if (CHOSEN.has(name)) tier = RARITIES.length - 1;
  const kind = Math.floor(hash(name, 2) * 20) % 20;
  return {
    ...g,
    tier,
    kind,
    rarity: RARITIES[tier],
    look: STAR_KINDS[tier][kind],
    place: [hash(name, 3), hash(name, 4)],
  };
}
