import Lenis from "lenis";
import { about, projectById } from "../content";
import { HOME_ACCENT, sectionBySlug, sectionOfProject, sections } from "../config/sections";
import { Universe, webglAvailable, type PickTarget } from "../three/universe";
import type { Frame, Journey } from "../three/cameraRig";
import {
  Labels,
  renderDock,
  renderHero,
  renderLoader,
  renderLost,
  renderMenu,
  renderStops,
  renderTopbar,
  setDockActive,
  setLoaderProgress,
  setLoaderSky,
  setSoundButton,
  setThumbnails,
} from "./components";
import { watchStargazers, watchStars } from "./stargazers";
import { GazerLabels, showsProfile } from "./gazerLabels";
import { RARITIES, STAR_KINDS, starFor, type GazerStar, type Stargazer } from "./starKinds";
import type { GameHandle } from "../game/shooter";
import { sampleHeading } from "./nameSample";
import { Sound } from "./sound";
import { projectView, sectionView, toggleSkill } from "./views";
import { ICON, coarsePointer, copyText, nextFrame, reducedMotion, reveal, toast, wait } from "./util";

/** stop 0 is the start (the sun), 1…n the planets */
interface Route {
  stop: number;
  projectId: string | null;
  /** the mini game (#/spiel) */
  game?: boolean;
  /** an address that leads nowhere (shown on the 404 overlay) */
  notFound?: string;
  /** a project the planet in the address doesn't have (the planet is shown, with a note) */
  missingProject?: string;
}

/** The scroll range in which the camera holds at a stop; between two ranges it travels. */
interface StopRange {
  start: number;
  end: number;
  /** where navigation to this stop scrolls to */
  land: number;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
/** the address of the mini game */
const GAME_HASH = "#/spiel";
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const root = document.documentElement;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerpFrame = (a: Frame, b: Frame, t: number): Frame => ({
  width: b.width,
  height: b.height,
  offsetX: a.offsetX + (b.offsetX - a.offsetX) * t,
  offsetY: a.offsetY + (b.offsetY - a.offsetY) * t,
  freeWidth: a.freeWidth + (b.freeWidth - a.freeWidth) * t,
  freeHeight: a.freeHeight + (b.freeHeight - a.freeHeight) * t,
});

export class App {
  private stage = $("#stage");
  private canvas = $<HTMLCanvasElement>("#webgl");
  private labelsEl = $("#labels");
  private topbar = $("#topbar");
  private journeyEl = $("#journey");
  private hero = $("#hero");
  private panel = $("#panel");
  private scrim = $("#scrim");
  private dock = $("#dock");
  private menu = $("#menu");
  private lostEl = $("#lost");
  private loader = $("#loader");
  private panelScroll!: HTMLElement;
  private panelContent!: HTMLElement;
  private signs: HTMLElement[] = [];

  private lenis: Lenis;
  private universe: Universe | null = null;
  private labels: Labels | null = null;
  private sound = new Sound();

  private ranges: StopRange[] = [];
  private frames: { overview: Frame; planet: Frame } | null = null;
  private position = 0;
  private current = -1;
  private lastTime = 0;
  private measureQueued = false;
  private drawer: { projectId: string; pushed: boolean; returnFocus: HTMLElement | null } | null = null;
  /** the 404 overlay, while it is open */
  private lost: { returnFocus: HTMLElement | null } | null = null;
  private keyboardNav = false;
  private hoverPlanet: number | null = null;
  private hoverMoon: string | null = null;
  private started = false;
  /** the intro where the name forms behind a passing ship (null when it is not running) */
  private naming: { startScroll: number; width: number; height: number; fallback: number } | null = null;
  private game: GameHandle | null = null;
  private gameLoading = false;
  private shipTip = document.createElement("div");
  private mousePointer = false;
  /** the stars in the sky for the people who starred the repository, and their names */
  private gazers: GazerStar[] = [];
  private gazerLabels: GazerLabels | null = null;
  /** on touch screens the first tap on such a star tells whose it is, a second one opens the profile */
  private tappedGazer: { login: string; until: number } | null = null;

  constructor() {
    this.lenis = new Lenis({
      autoRaf: false,
      smoothWheel: !reducedMotion.matches,
      lerp: 0.085,
      wheelMultiplier: 0.9,
    });
    // (no scrolling while the loader is up)
    this.lenis.stop();
  }

  async start() {
    renderTopbar(this.topbar);
    renderHero(this.hero);
    renderStops(this.journeyEl, (i) => sectionView(sections[i]));
    this.signs = [...this.journeyEl.querySelectorAll<HTMLElement>(".travel-sign")];
    renderDock(this.dock);
    renderMenu(this.menu);
    renderLoader(this.loader);
    this.buildPanel();
    this.bindEvents();
    this.observeReveals();
    this.measure();

    if (webglAvailable()) {
      try {
        await this.startUniverse();
      } catch (err) {
        console.warn("3D-Szene nicht verfügbar, Textansicht wird verwendet.", err);
        this.universe?.stop();
        this.universe = null;
      }
    }
    if (!this.universe) {
      root.classList.add("no-webgl");
      setLoaderProgress(this.loader, 1, "Startklar");
      const loop = (t: number) => {
        this.frame(t);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    await Promise.race([document.fonts?.ready, wait(1500)]);
    // (now the layout is final: the framing again, and the black hole placed for it)
    this.computeFrames();
    if (this.frames) this.universe?.placeBlackHole(this.frames.overview);
    this.measure();
    this.started = true;
    // Every star on GitHub sends a ship into the battle, and lights a star in the sky with the name of who gave it
    // (?sterne=alle or ?sterne=episch etc. shows all kinds of stars instead).
    const gallery = new URLSearchParams(location.search).get("sterne");
    if (gallery) this.showStarGallery(gallery);
    else watchStargazers((list, fresh) => this.onStargazers(list, fresh));
    watchStars((count, before) => this.onStars(count, before));

    await this.hideLoader(this.parse(location.hash));
  }

  /**
   * The repository's stars on GitHub: the star squadron has a ship for each; new stars drop out of hyperspace
   * (once the loading screen is gone, so they can be seen), with a note.
   */
  private onStars(count: number, before: number | null) {
    const arriving = before === null || count > before;
    const apply = () => {
      this.universe?.setStarShips(count, arriving);
      if (before === null || count <= before) return;
      const n = count - before;
      const ships = this.universe && !reducedMotion.matches;
      toast(
        n === 1
          ? `★ Ein neuer Stern auf GitHub${ships ? " – ein Schiff springt in die Schlacht" : ""}`
          : `★ ${n} neue Sterne auf GitHub${ships ? ` – ${n} Schiffe springen in die Schlacht` : ""}`,
      );
    };
    if (!arriving) return apply();
    this.afterLoading(apply);
  }

  /** runs `fn` once the loading screen is gone (at once if it is) */
  private afterLoading(fn: () => void) {
    if (!root.classList.contains("is-loading")) return fn();
    const later = () => (root.classList.contains("is-loading") ? window.setTimeout(later, 400) : window.setTimeout(fn, 700));
    later();
  }

  /**
   * Who starred the repository: a star in the sky for each, with the name. New ones flare up (once the loading
   * screen is gone), with a note that says whose star it is and how rare.
   */
  private onStargazers(list: Stargazer[], fresh: string[]) {
    const stars = list.map(starFor);
    const freshSet = new Set(fresh);
    const apply = () => {
      this.gazers = stars;
      this.universe?.setGazers(stars, { fresh: freshSet, avoid: this.gazerAvoid() });
      const news = stars.filter((s) => freshSet.has(s.login));
      if (!news.length) return;
      const best = news.reduce((a, b) => (b.tier > a.tier ? b : a));
      toast(
        news.length === 1
          ? `★ Neuer Stern am Himmel: ${best.login} – ${best.rarity.name}: ${best.look.name}`
          : `★ ${news.length} neue Sterne am Himmel: ${news.map((s) => s.login).join(", ")}`,
        6000,
      );
    };
    if (!fresh.length) return apply();
    this.afterLoading(apply);
  }

  /** what lies over the overview's sky (as it is at the top of the page): no star goes behind it */
  private gazerAvoid() {
    const boxes: { left: number; top: number; right: number; bottom: number }[] = [];
    const add = (el: Element | null, scrolls: boolean) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dy = scrolls ? window.scrollY : 0;
      boxes.push({ left: r.left - 12, right: r.right + 12, top: r.top + dy - 12, bottom: r.bottom + dy + 12 });
    };
    add(this.hero.querySelector(".hero-inner"), true);
    add(this.topbar, false);
    add(this.dock, false);
    return boxes;
  }

  /**
   * All kinds of stars at once (?sterne=alle), or the twenty of one rarity (?sterne=episch, or 1…6); ?sterne=probe60
   * puts 60 made-up stargazers into the sky, to see how they are spread.
   */
  private showStarGallery(which: string) {
    const key = which.toLowerCase();
    const probe = /^probe(\d*)$/.exec(key);
    if (probe) {
      const n = Math.min(400, Number(probe[1] || 40));
      this.gazers = Array.from({ length: n }, (_, i) => starFor({ login: `probe-${i + 1}`, at: "" }));
      this.universe?.setGazers(this.gazers, { avoid: this.gazerAvoid() });
      return;
    }
    const one = RARITIES.findIndex((r, i) => r.id === key || r.name.toLowerCase() === key || String(i + 1) === key);
    const tiers = one >= 0 ? [one] : RARITIES.map((_, i) => i);
    const stars: GazerStar[] = [];
    const layout: [number, number][] = [];
    for (const [row, tier] of tiers.entries()) {
      STAR_KINDS[tier].forEach((look, kind) => {
        stars.push({ login: look.name, at: "", tier, kind, rarity: RARITIES[tier], look, place: [kind / 20, tier / 6], demo: true });
        if (one >= 0) layout.push([((kind % 5) / 4 - 0.5) * 0.84, (0.5 - Math.floor(kind / 5) / 3) * 0.8]);
        else layout.push([(kind / 19 - 0.5) * 0.94, (0.5 - row / 5) * 0.86]);
      });
    }
    const frame = this.frames?.overview;
    const scale = one >= 0 ? 1 : Math.min(1, Math.max(0.2, ((frame?.freeWidth ?? 1200) * 0.94) / 19 / 120));
    this.gazers = stars;
    this.universe?.setGazers(stars, { layout, scale });
    if (this.gazerLabels) this.gazerLabels.names = one >= 0;
  }

  /** what the tip and the note say about a star in the sky */
  private gazerText(g: GazerStar) {
    if (g.demo) return `${g.rarity.name} · ${g.look.name} · Art ${g.kind + 1}/20`;
    const date = g.at ? new Date(g.at) : null;
    const since = date && !isNaN(date.getTime()) ? ` · seit ${date.toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" })}` : "";
    return `★ ${g.login} · ${g.rarity.name}: ${g.look.name}${since}`;
  }

  // ---------- 3D ----------

  private async startUniverse() {
    const universe = new Universe({
      canvas: this.canvas,
      bodies: sections.map((s) => s.body),
      reducedMotion: reducedMotion.matches,
      lowPower: coarsePointer.matches || (navigator.hardwareConcurrency ?? 8) <= 4,
      onHover: (t) => this.onSceneHover(t),
      onSelect: (t) => this.onSceneSelect(t),
      onFrame: (f) => {
        this.labels?.update(f);
        this.gazerLabels?.update(f.gazers, f.gazerFade);
      },
      beforeFrame: (time) => this.frame(time),
      onProgress: (p, label) => setLoaderProgress(this.loader, p * 0.9, label),
      onSky: (picture) => setLoaderSky(this.loader, picture),
      onWarp: (phase) => (phase === "enter" ? this.sound.jump() : this.sound.dropOut()),
    });
    this.universe = universe;
    this.computeFrames();
    // (the sky is laid out for the overview's framing: the Milky Way and the black hole go where they show well)
    if (this.frames) universe.setFrame(this.frames.overview);
    await universe.init();
    setThumbnails(universe.thumbnails(160));
    this.labels = new Labels(this.labelsEl, {
      select: (i) => this.goToStop(i + 1),
      hover: (i) => {
        this.hoverPlanet = i;
        universe.setExternalHover(i === null ? null : { type: "planet", index: i });
        this.labels?.setHover(i, this.hoverMoon);
        if (i !== null) this.sound.blip(1 + i * 0.04);
      },
      hoverMoon: (id) => {
        this.hoverMoon = id;
        const s = id ? sectionOfProject(id) : undefined;
        universe.setExternalHover(id && s ? { type: "moon", index: s.number - 1, projectId: id } : null);
        this.labels?.setHover(this.hoverPlanet, id);
      },
    });
    this.gazerLabels = new GazerLabels(this.labelsEl);
    this.computeFrames();
    setLoaderProgress(this.loader, 1, "Startklar");
    universe.start();
  }

  private onSceneHover(t: PickTarget | null) {
    this.stage.classList.toggle("is-pointing", !!t);
    this.labels?.setHover(t?.type === "planet" ? t.index : null, t?.type === "moon" ? t.projectId : null);
    // (a ship of the star squadron says which star on GitHub it stands for)
    if (t?.type === "ship") this.shipTip.textContent = t.star ? `GitHub-Stern Nr. ${t.star} · Klicken: Minispiel` : "Klicken: Minispiel starten";
    this.shipTip.style.removeProperty("--tip-c");
    // (a star in the sky says whose it is, how rare and which kind)
    const gazer = t?.type === "gazer" ? this.gazers[t.index] : undefined;
    if (gazer) {
      this.shipTip.textContent = this.gazerText(gazer) + (gazer.demo ? "" : " · Klicken: Profil");
      this.shipTip.style.setProperty("--tip-c", gazer.rarity.color);
    }
    // (not over the card of the star it points at)
    const tip = t?.type === "ship" || (!!gazer && this.gazerLabels?.cardLogin !== gazer.login);
    this.shipTip.classList.toggle("is-on", tip && this.mousePointer);
    if (t) {
      const pitch = { planet: 1 + (t.type === "planet" ? t.index : 0) * 0.04, moon: 1.5, ship: 1.8, gazer: 2 + (gazer?.tier ?? 0) * 0.08, sun: 0.8 };
      this.sound.blip(pitch[t.type]);
    }
  }

  private onSceneSelect(t: PickTarget) {
    if (t.type === "sun") this.goToStop(0);
    else if (t.type === "planet") this.goToStop(t.index + 1);
    else if (t.type === "ship") this.openGame(true);
    else if (t.type === "gazer") this.selectGazer(t.index);
    else this.open(`#/${sections[t.index].slug}/${t.projectId}`);
  }

  /**
   * A click on a star in the sky: a rare one opens the card with its owner's profile, any other the GitHub profile
   * of whose it is (on touch screens: the second tap).
   */
  private selectGazer(index: number) {
    const g = this.gazers[index];
    if (!g) return;
    // (a rare star shows its owner's profile on the page, with the way to GitHub on the card)
    if (showsProfile(g)) {
      this.tappedGazer = null;
      this.gazerLabels?.openCard(index);
      this.shipTip.classList.remove("is-on");
      return;
    }
    const now = performance.now();
    const second = this.tappedGazer?.login === g.login && now < this.tappedGazer.until;
    if (g.demo || (!this.mousePointer && !second)) {
      toast(this.gazerText(g) + (g.demo ? "" : " · nochmal tippen: Profil"), 4000);
      this.tappedGazer = { login: g.login, until: now + 4000 };
      return;
    }
    this.tappedGazer = null;
    window.open(`https://github.com/${encodeURIComponent(g.login)}`, "_blank", "noopener,noreferrer");
  }

  // ---------- The mini game (a click on a ship, or #/spiel) ----------

  private async openGame(push: boolean) {
    if (this.game || this.gameLoading) return;
    this.gameLoading = true;
    this.closeMenu(false);
    if (this.lost) this.closeLost(true);
    if (this.drawer) this.closeDrawer(true);
    if (this.naming) this.finishNaming(true);
    this.shipTip.classList.remove("is-on");
    const returnFocus = document.activeElement as HTMLElement | null;
    try {
      const { openGame } = await import("../game/shooter");
      // (the address shows the game while it is open; a pushed entry lets "back" close it)
      const pushed = push && location.hash !== GAME_HASH;
      if (pushed) history.pushState(null, "", GAME_HASH);
      else if (location.hash !== GAME_HASH) history.replaceState(null, "", GAME_HASH);
      this.universe?.stop();
      this.lenis.stop();
      root.classList.add("game-open");
      this.game = openGame({
        audio: this.sound,
        reducedMotion: reducedMotion.matches,
        onClose: () => this.afterGame(pushed, returnFocus),
      });
      document.title = ["Sternenschwarm", about.siteTitle || about.name].join(" – ");
    } catch (err) {
      console.warn("Das Spiel konnte nicht geladen werden.", err);
      toast("Das Spiel konnte nicht geladen werden");
    } finally {
      this.gameLoading = false;
    }
  }

  private afterGame(pushed: boolean, returnFocus: HTMLElement | null) {
    this.game = null;
    root.classList.remove("game-open");
    if (!document.hidden) this.universe?.start();
    if (!this.drawer && this.menu.hidden) this.lenis.start();
    const section = this.current > 0 ? sections[this.current - 1] : null;
    if (location.hash === GAME_HASH) {
      if (pushed) history.back();
      else history.replaceState(null, "", section ? `#/${section.slug}` : "#/");
    }
    document.title = [section?.name, about.siteTitle || about.name].filter(Boolean).join(" – ");
    returnFocus?.focus?.({ preventScroll: true });
  }

  // ---------- The journey: scroll position → where the camera is ----------

  /** Runs every frame, before the 3D scene updates. */
  private frame(time: number) {
    const dt = this.lastTime ? Math.min((time - this.lastTime) / 1000, 0.1) : 0.016;
    this.lastTime = time;
    this.lenis.raf(time);
    if (!this.ranges.length) return;

    // Scrolling during the name intro skips it: the heading shows at once.
    if (this.naming && Math.abs(this.lenis.scroll - this.naming.startScroll) > 4) this.finishNaming(true);

    const j = this.journeyAt(this.lenis.scroll);
    this.universe?.setJourney(j);

    const position = j.from + (j.to - j.from) * j.t;
    this.sound.flight(dt > 0 ? (position - this.position) / dt : 0);
    this.sound.warp(this.universe?.warpLevel ?? 0);
    this.position = position;

    const stop = j.from === j.to ? j.from : j.t < 0.5 ? j.from : j.to;
    if (stop !== this.current) this.onStop(stop);

    // The planet's framing slides from the overview (beside the hero) to beside the card.
    if (this.frames && this.universe) {
      const a = j.from > 0 ? 1 : 0;
      const b = j.to > 0 ? 1 : 0;
      this.universe.setFrame(lerpFrame(this.frames.overview, this.frames.planet, a + (b - a) * smooth(0, 1, j.t)));
    }

    // "Next stop" signs appear while approaching a planet.
    this.signs.forEach((sign) => {
      const n = Number(sign.parentElement!.dataset.travel);
      const show = j.to === n && j.from !== j.to ? smooth(0.12, 0.45, j.t) * (1 - smooth(0.82, 0.97, j.t)) : 0;
      sign.style.opacity = show.toFixed(3);
      sign.style.setProperty("--p", j.to === n ? j.t.toFixed(3) : "0");
    });
    this.dock.style.setProperty("--progress", (position / sections.length).toFixed(4));
  }

  private journeyAt(y: number): Journey {
    const r = this.ranges;
    if (y <= r[0].end) return { from: 0, to: 0, t: 0, hold: clamp01(y / Math.max(1, r[0].end)) };
    for (let i = 1; i < r.length; i++) {
      if (y < r[i].start) {
        return { from: i - 1, to: i, t: clamp01((y - r[i - 1].end) / Math.max(1, r[i].start - r[i - 1].end)), hold: 0 };
      }
      if (y <= r[i].end) return { from: i, to: i, t: 0, hold: clamp01((y - r[i].start) / Math.max(1, r[i].end - r[i].start)) };
    }
    const last = r.length - 1;
    return { from: last, to: last, t: 0, hold: 1 };
  }

  /** Arrived at (or left for) a new stop: colours, dock, address, title. */
  private onStop(stop: number) {
    const first = this.current === -1;
    this.current = stop;
    const section = stop > 0 ? sections[stop - 1] : null;
    root.style.setProperty("--accent", section?.accent ?? HOME_ACCENT);
    setDockActive(this.dock, stop);
    if (!this.drawer && !this.lost && this.started) {
      const hash = section ? `#/${section.slug}` : "#/";
      if (location.hash !== hash && !(hash === "#/" && !location.hash)) history.replaceState(null, "", hash);
      document.title = [section?.name, about.siteTitle || about.name].filter(Boolean).join(" – ");
    }
    if (!first && this.started) this.sound.blip(stop ? 1 + stop * 0.05 : 0.8);
  }

  /** Where each stop's scroll range lies. Measured again whenever the layout changes. */
  private measure() {
    const vh = window.innerHeight;
    const desktop = window.innerWidth >= 900;
    const scrollY = window.scrollY;
    const max = document.documentElement.scrollHeight - vh;
    const ranges: StopRange[] = [{ start: 0, end: this.hero.offsetHeight * 0.1, land: 0 }];
    this.journeyEl.querySelectorAll<HTMLElement>(".stop-planet").forEach((el) => {
      const top = el.getBoundingClientRect().top + scrollY;
      const bottom = top + el.offsetHeight;
      const start = top - vh * (desktop ? 0.7 : 0.55);
      const end = Math.max(bottom - vh * (desktop ? 0.4 : 0.3), start + vh * 0.3);
      const land = Math.min(Math.max(top - vh * (desktop ? 0.16 : 0.5), start), end);
      ranges.push({ start, end, land });
    });
    const last = ranges[ranges.length - 1];
    last.end = Math.max(last.end, max);
    this.ranges = ranges;
  }

  private queueMeasure() {
    if (this.measureQueued) return;
    this.measureQueued = true;
    requestAnimationFrame(() => {
      this.measureQueued = false;
      // (after a resize the particles of the name intro would aim at the old layout)
      if (this.naming && (window.innerWidth !== this.naming.width || window.innerHeight !== this.naming.height)) this.finishNaming(true);
      this.universe?.resize();
      this.computeFrames();
      this.measure();
    });
  }

  /** Which part of the screen the scene gets: beside the hero (overview) and beside the cards (planets). */
  private computeFrames() {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const desktop = W >= 900;
    const top = desktop ? 80 : 64;
    const dock = desktop ? 100 : 86;
    const cardW = Math.round(Math.min(600, Math.max(400, W * 0.38)));
    const gutter = Math.min(56, Math.max(20, W * 0.04));
    root.style.setProperty("--card-w", `${cardW}px`);
    const rect = (x0: number, y0: number, x1: number, y1: number): Frame => ({
      width: W,
      height: H,
      offsetX: W / 2 - (x0 + x1) / 2,
      offsetY: H / 2 - (y0 + y1) / 2,
      freeWidth: Math.max(1, x1 - x0),
      freeHeight: Math.max(1, y1 - y0),
    });
    this.labels?.setPlanetRight(desktop ? W - cardW - gutter : W);
    if (desktop) {
      this.frames = {
        overview: rect(W >= 1100 ? W * 0.3 : 0, top, W, H - dock),
        planet: rect(0, top, W - cardW - gutter, H - dock * 0.5),
      };
    } else {
      const inner = this.hero.querySelector<HTMLElement>(".hero-inner");
      const heroTop = inner ? inner.getBoundingClientRect().top + window.scrollY : H * 0.55;
      this.frames = {
        overview: rect(0, top, W, Math.max(top + 180, Math.min(heroTop, H) - 8)),
        planet: rect(0, top, W, H * 0.52),
      };
    }
  }

  // ---------- Navigation ----------

  private parse(hash: string): Route {
    if (hash === GAME_HASH) return { stop: 0, projectId: null, game: true };
    const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decode);
    if (!parts.length) return { stop: 0, projectId: null };
    // (addresses are matched without regard to case: "#/Kontakt" is the contact planet too)
    const [first, second] = parts.map((p) => p.toLowerCase());
    const section = sectionBySlug(first);
    if (!section) {
      // Older links name only the project; anything else leads nowhere.
      const s = sectionOfProject(first);
      return s ? { stop: s.number, projectId: first } : { stop: 0, projectId: null, notFound: decode(hash) };
    }
    if (!second) return { stop: section.number, projectId: null };
    const project = section.projects.find((p) => p.id === second);
    return project ? { stop: section.number, projectId: project.id } : { stop: section.number, projectId: null, missingProject: parts[1] };
  }

  /** Every in-page link ("#/…") comes through here. */
  private open(hash: string) {
    if (hash === GAME_HASH) {
      this.openGame(true);
      return;
    }
    const route = this.parse(hash);
    this.closeMenu(false);
    if (route.notFound) {
      if (this.drawer) this.closeDrawer(false);
      history.pushState(null, "", hash);
      this.showLost(route.notFound);
      return;
    }
    if (this.lost) this.closeLost(true);
    if (route.missingProject) this.noteMissing(route.missingProject);
    if (route.projectId) {
      if (this.drawer) history.replaceState(null, "", hash);
      else history.pushState(null, "", hash);
      this.showProject(route.stop, route.projectId, this.drawer ? this.drawer.pushed : true);
      return;
    }
    // (closing through a link, e.g. "← Web" in the drawer: the address goes back to the planet too)
    if (this.drawer) this.closeDrawer(true);
    this.goToStop(route.stop);
  }

  /** Flies there: the page scrolls to the stop and the camera follows the scroll. */
  private goToStop(stop: number, onArrive?: () => void) {
    const range = this.ranges[Math.max(0, Math.min(stop, this.ranges.length - 1))];
    if (!range) return;
    const distance = Math.abs(stop - this.position);
    const done = () => {
      if (this.keyboardNav) {
        const title = stop > 0 ? document.getElementById(`title-${sections[stop - 1].slug}`) : document.getElementById("hero-title");
        title?.focus({ preventScroll: true });
      }
      onArrive?.();
    };
    if (reducedMotion.matches || Math.abs(this.lenis.scroll - range.land) < 4) {
      this.lenis.scrollTo(range.land, { immediate: true, force: true });
      done();
      return;
    }
    const duration = Math.min(3.4, 1.2 + distance * 0.4);
    // A hop to the neighbouring planet stays in normal space (hyperspace is for fast scrolling and long jumps).
    this.universe?.calmFlight(distance < 1.5 ? duration + 0.4 : 0);
    this.lenis.scrollTo(range.land, {
      duration,
      easing: easeInOutCubic,
      force: true,
      onComplete: () => {
        this.universe?.calmFlight(0);
        done();
      },
    });
  }

  private go(dir: 1 | -1) {
    const target = Math.max(0, Math.min(sections.length, Math.round(this.position) + dir));
    this.goToStop(target);
  }

  // ---------- Project drawer ----------

  private buildPanel() {
    this.panel.innerHTML = `
      <div class="panel-bar">
        <span class="pb-name"></span>
        <button class="pb-btn pb-close" type="button" aria-label="Projekt schließen">${ICON.close}</button>
      </div>
      <div class="panel-scroll" tabindex="-1" data-lenis-prevent><div class="panel-content"></div></div>`;
    this.panelScroll = this.panel.querySelector(".panel-scroll")!;
    this.panelContent = this.panel.querySelector(".panel-content")!;
    this.panel.setAttribute("inert", "");
  }

  private showProject(stop: number, projectId: string, pushed: boolean) {
    const section = sections[stop - 1];
    const project = projectById(projectId);
    if (!section || !project) return;
    const opening = !this.drawer;
    this.drawer = { projectId, pushed, returnFocus: opening ? (document.activeElement as HTMLElement | null) : this.drawer!.returnFocus };
    this.universe?.highlightMoon(projectId);
    this.labels?.setCurrent(projectId);
    document.title = [project.shortTitle, section.name, about.siteTitle || about.name].join(" – ");

    const render = () => {
      if (this.drawer?.projectId !== projectId) return;
      this.panel.style.setProperty("--accent", section.accent);
      this.panel.querySelector(".pb-name")!.textContent = section.name;
      this.panelContent.classList.remove("is-in");
      this.panelContent.innerHTML = projectView(section, project);
      this.panelScroll.scrollTop = 0;
      reveal(this.panelContent);
      this.panel.classList.add("is-open");
      this.panel.removeAttribute("inert");
      this.scrim.classList.add("is-on");
      root.classList.add("drawer-open");
      this.lenis.stop();
      this.panel.querySelector<HTMLElement>("#panel-title")?.focus({ preventScroll: true });
    };
    // Far from its planet: fly there first, then open.
    if (opening && Math.abs(this.position - stop) > 0.3) this.goToStop(stop, render);
    else render();
  }

  private closeDrawer(updateHistory: boolean) {
    const d = this.drawer;
    if (!d) return;
    this.drawer = null;
    this.panel.classList.remove("is-open");
    this.panel.setAttribute("inert", "");
    this.scrim.classList.remove("is-on");
    root.classList.remove("drawer-open");
    this.lenis.start();
    this.universe?.highlightMoon(null);
    this.labels?.setCurrent(null);
    const section = this.current > 0 ? sections[this.current - 1] : null;
    if (updateHistory) {
      if (d.pushed) history.back();
      else history.replaceState(null, "", section ? `#/${section.slug}` : "#/");
    }
    document.title = [section?.name, about.siteTitle || about.name].filter(Boolean).join(" – ");
    d.returnFocus?.focus?.({ preventScroll: true });
  }

  // ---------- Menu ----------

  private openMenu() {
    this.menu.hidden = false;
    root.classList.add("menu-open");
    this.lenis.stop();
    this.topbar.querySelector(".menu-btn")?.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => {
      this.menu.classList.add("is-open");
      const slug = this.current > 0 ? sections[this.current - 1].slug : "";
      const current = this.menu.querySelector<HTMLElement>(`.menu-link[href="#/${slug}"]`);
      (current ?? this.menu.querySelector<HTMLElement>(".menu-link"))?.focus({ preventScroll: true });
    });
  }

  private closeMenu(returnFocus = true) {
    if (this.menu.hidden) return;
    this.menu.classList.remove("is-open");
    root.classList.remove("menu-open");
    if (!this.drawer) this.lenis.start();
    this.topbar.querySelector(".menu-btn")?.setAttribute("aria-expanded", "false");
    window.setTimeout(() => {
      if (!this.menu.classList.contains("is-open")) this.menu.hidden = true;
    }, reducedMotion.matches ? 0 : 520);
    if (returnFocus) this.topbar.querySelector<HTMLElement>(".menu-btn")?.focus({ preventScroll: true });
  }

  // ---------- 404 overlay: an address inside the page that leads nowhere ----------

  private showLost(address: string) {
    this.closeMenu(false);
    if (this.naming) this.finishNaming(true);
    const opening = !this.lost;
    this.lost = { returnFocus: opening ? (document.activeElement as HTMLElement | null) : this.lost!.returnFocus };
    renderLost(this.lostEl, address);
    this.lostEl.hidden = false;
    root.classList.add("lost-open");
    this.lenis.stop();
    document.title = ["Nicht gefunden", about.siteTitle || about.name].join(" – ");
    requestAnimationFrame(() => {
      this.lostEl.classList.add("is-open");
      reveal(this.lostEl.querySelector<HTMLElement>(".lost-inner")!);
      this.lostEl.querySelector<HTMLElement>("#lost-title")?.focus({ preventScroll: true });
    });
  }

  /** `updateHistory`: the address goes back to where the camera is (the address that led nowhere is replaced). */
  private closeLost(updateHistory: boolean) {
    const lost = this.lost;
    if (!lost) return;
    this.lost = null;
    this.lostEl.classList.remove("is-open");
    root.classList.remove("lost-open");
    if (!this.drawer && this.menu.hidden && !this.game) this.lenis.start();
    const section = this.current > 0 ? sections[this.current - 1] : null;
    if (updateHistory) history.replaceState(null, "", section ? `#/${section.slug}` : "#/");
    document.title = [section?.name, about.siteTitle || about.name].filter(Boolean).join(" – ");
    window.setTimeout(() => {
      if (!this.lost) this.lostEl.hidden = true;
    }, reducedMotion.matches ? 0 : 600);
    lost.returnFocus?.focus?.({ preventScroll: true });
  }

  /** A link to a project its planet doesn't have: the planet is shown, with a short note. */
  private noteMissing(id: string) {
    toast(`Projekt „${id}“ gibt es auf diesem Planeten nicht`);
  }

  // ---------- Loader, reveals ----------

  private async hideLoader(route: Route) {
    // Opened with a link to the game: straight into it.
    const wantsGame = !!route.game;
    // Opened with a link to a planet or a project: start right there, otherwise fly in from far away.
    const intro = route.stop === 0 && !wantsGame;
    await wait(reducedMotion.matches ? 0 : 250);
    // (the start: the loading screen jumps into hyperspace, and the scene drops out of it)
    this.loader.classList.toggle("is-jump", intro && !reducedMotion.matches);
    this.loader.classList.add("is-done");
    root.classList.remove("is-loading");
    // (scrolling only works once the page may scroll again: a stopped Lenis clips the page)
    this.lenis.start();
    if (wantsGame) window.setTimeout(() => this.openGame(false), 0);
    if (!intro) {
      await nextFrame();
      this.measure();
      const land = this.ranges[route.stop].land;
      this.lenis.scrollTo(land, { immediate: true, force: true });
      if (Math.abs(window.scrollY - land) > 2) {
        window.scrollTo(0, land);
        this.lenis.scrollTo(land, { immediate: true, force: true });
      }
    }
    if (route.projectId) this.showProject(route.stop, route.projectId, false);
    if (route.missingProject) window.setTimeout(() => this.noteMissing(route.missingProject!), reducedMotion.matches ? 0 : 900);
    if (intro) this.universe?.playIntro();
    window.setTimeout(() => this.loader.remove(), 1400);
    // Lost: the flight in plays behind the 404 overlay, and the start waits underneath, ready.
    if (route.notFound) {
      reveal(this.hero.querySelector<HTMLElement>(".hero-inner")!);
      this.showLost(route.notFound);
      return;
    }
    // The name gathers out of the stars; the rest of the hero follows once it is there.
    const naming = intro && !reducedMotion.matches && (await this.startNaming());
    if (!naming) {
      window.setTimeout(() => reveal(this.hero.querySelector<HTMLElement>(".hero-inner")!), intro && !reducedMotion.matches ? 900 : 0);
    }
  }

  private async startNaming() {
    const universe = this.universe;
    const title = this.hero.querySelector<HTMLElement>("#hero-title");
    if (!universe || !title) return false;
    this.hero.classList.add("name-intro");
    const sample = await sampleHeading(title).catch(() => null);
    if (!sample || sample.points.length < 80) {
      this.hero.classList.remove("name-intro");
      return false;
    }
    this.naming = {
      startScroll: this.lenis.scroll,
      width: window.innerWidth,
      height: window.innerHeight,
      // (should the frame loop stall, the heading still shows up)
      fallback: window.setTimeout(() => this.finishNaming(true), 12000),
    };
    universe.playNameIntro({
      points: sample.points,
      rect: sample.rect,
      // (the canvas fills the stage, which leaves out the scrollbar)
      viewport: { width: this.stage.clientWidth || window.innerWidth, height: this.stage.clientHeight || window.innerHeight },
      dot: sample.dot,
      onReveal: () => this.finishNaming(false),
    });
    return true;
  }

  /** The heading takes over from the particles (`abort`: right away, the particles vanish). */
  private finishNaming(abort: boolean) {
    if (!this.naming) return;
    window.clearTimeout(this.naming.fallback);
    this.naming = null;
    if (abort) this.universe?.endNameIntro();
    this.hero.classList.add("is-named");
    reveal(this.hero.querySelector<HTMLElement>(".hero-inner")!);
  }

  /** Card contents fade in as they scroll into view. */
  private observeReveals() {
    const io = new IntersectionObserver(
      (entries) => {
        let n = 0;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          el.style.setProperty("--d", String(n++ % 8));
          el.classList.add("in");
          io.unobserve(el);
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.04 },
    );
    this.journeyEl.querySelectorAll(".stop [data-r]").forEach((el) => io.observe(el));
  }

  // ---------- Events ----------

  private bindEvents() {
    window.addEventListener("popstate", () => this.onPop());
    window.addEventListener("resize", () => this.queueMeasure());
    new ResizeObserver(() => this.queueMeasure()).observe(this.journeyEl);
    document.addEventListener("visibilitychange", () => {
      if (!this.universe) return;
      if (document.hidden) this.universe.stop();
      else if (!this.game) this.universe.start();
    });
    reducedMotion.addEventListener?.("change", () => this.universe?.setReducedMotion(reducedMotion.matches));

    // Pointer input on the 3D scene (vertical swipes stay with the page: they scroll the journey).
    const pos = (e: PointerEvent) => [e.clientX, e.clientY] as const;
    this.stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.mousePointer = e.pointerType === "mouse";
      this.universe?.pointerDown(...pos(e), e.pointerType !== "mouse");
      this.stage.classList.add("is-down");
    });
    this.stage.addEventListener("pointermove", (e) => {
      this.mousePointer = e.pointerType === "mouse";
      // (beside the pointer; on its left near the right edge)
      const tipW = this.shipTip.offsetWidth || 220;
      const tipX = e.clientX + 18 + tipW > window.innerWidth - 8 ? e.clientX - 18 - tipW : e.clientX + 18;
      this.shipTip.style.setProperty("--x", `${Math.max(8, tipX)}px`);
      this.shipTip.style.setProperty("--y", `${e.clientY + 20}px`);
      this.universe?.pointerMove(...pos(e), e.pointerType !== "mouse");
    });
    this.stage.addEventListener("pointerleave", () => this.shipTip.classList.remove("is-on"));
    this.shipTip.className = "ship-tip";
    this.shipTip.setAttribute("aria-hidden", "true");
    this.shipTip.textContent = "Klicken: Minispiel starten";
    document.body.appendChild(this.shipTip);
    this.stage.addEventListener("pointerup", (e) => {
      this.stage.classList.remove("is-down");
      this.universe?.pointerUp(...pos(e), e.pointerType !== "mouse");
    });
    this.stage.addEventListener("pointercancel", () => {
      this.stage.classList.remove("is-down");
      this.universe?.pointerCancel();
    });
    this.stage.addEventListener("pointerleave", () => this.universe?.pointerLeave());

    document.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      const hit = <T extends HTMLElement>(sel: string) => t.closest<T>(sel);
      // In-page links: the journey and the drawer handle them.
      const link = hit<HTMLAnchorElement>('a[href^="#/"], a[href="#"]');
      if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
        e.preventDefault();
        this.open(link.getAttribute("href") ?? "#/");
        return;
      }
      if (hit(".lost-close") || (this.lost && t === this.lostEl)) return this.closeLost(true);
      if (hit(".menu-btn")) return this.menu.hidden ? this.openMenu() : this.closeMenu();
      if (hit(".menu-close")) return this.closeMenu();
      if (hit(".sound-btn")) {
        setSoundButton(this.topbar, this.sound.toggle());
        return;
      }
      if (hit(".pb-close") || t === this.scrim) return this.closeDrawer(true);
      const skill = hit<HTMLButtonElement>(".chip-skill");
      if (skill) return toggleSkill(skill);
      const copy = hit<HTMLButtonElement>(".copy-handle");
      if (copy) {
        void copyText(copy.dataset.copy ?? "").then((ok) => toast(ok ? `„${copy.dataset.copy}“ kopiert` : "Kopieren nicht möglich"));
        return;
      }
      if (e.target === this.menu) this.closeMenu();
    });

    // Project cards point at their moon.
    this.journeyEl.addEventListener("pointerover", (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>("[data-project]");
      if (!this.drawer) this.universe?.highlightMoon(card?.dataset.project ?? null);
    });

    // Dock hover lights up its planet.
    this.dock.addEventListener("pointerover", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>(".dock-item");
      if (!item || !this.universe) return;
      const i = Number(item.dataset.index);
      this.universe.setExternalHover(i === 0 ? { type: "sun" } : { type: "planet", index: i - 1 });
    });
    this.dock.addEventListener("pointerleave", () => this.universe?.setExternalHover(null));

    window.addEventListener("pointerdown", () => {
      this.keyboardNav = false;
      if (this.sound.wanted && !this.sound.enabled) {
        this.sound.enable();
        setSoundButton(this.topbar, true);
      }
    });
    window.addEventListener("keydown", (e) => this.onKey(e));
  }

  private onPop() {
    // Back out of the game closes it; forward into it opens it again.
    if (location.hash === GAME_HASH) {
      if (!this.game) this.openGame(false);
      return;
    }
    if (this.game) {
      this.game.close();
      return;
    }
    const route = this.parse(location.hash);
    if (route.notFound) {
      if (this.drawer) this.closeDrawer(false);
      this.showLost(route.notFound);
      return;
    }
    if (this.lost) this.closeLost(false);
    if (route.missingProject) this.noteMissing(route.missingProject);
    if (route.projectId) {
      if (this.drawer?.projectId !== route.projectId) this.showProject(route.stop, route.projectId, false);
      return;
    }
    if (this.drawer) this.closeDrawer(false);
    if (Math.abs(this.position - route.stop) > 0.5) this.goToStop(route.stop);
  }

  private onKey(e: KeyboardEvent) {
    this.keyboardNav = true;
    // (the game has its own keys)
    if (this.game || this.gameLoading) return;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;

    if (this.lost) {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeLost(true);
      } else if (e.key === "Tab") {
        this.trapFocus(e, this.lostEl);
      }
      return;
    }
    if (!this.menu.hidden) {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeMenu();
      } else if (e.key === "Tab") {
        this.trapFocus(e, this.menu);
      }
      return;
    }
    if (this.drawer) {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeDrawer(true);
      } else if (e.key === "Tab") {
        this.trapFocus(e, this.panel);
      }
      return;
    }
    switch (e.key) {
      case "ArrowRight":
        e.preventDefault();
        this.go(1);
        break;
      case "ArrowLeft":
        e.preventDefault();
        this.go(-1);
        break;
      case "Escape":
        this.goToStop(0);
        break;
      case "m":
      case "M":
        this.openMenu();
        break;
      default:
        if (/^[0-9]$/.test(e.key) && Number(e.key) <= sections.length) this.goToStop(Number(e.key));
    }
  }

  private trapFocus(e: KeyboardEvent, container: HTMLElement) {
    const items = [...container.querySelectorAll<HTMLElement>("a, button, summary, [tabindex='0']")].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
}
