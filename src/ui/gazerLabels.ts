import type { GazerScreen } from "../three/gazerStars";
import { RARE_TIER, avatarUrl, type GazerStar } from "./starKinds";

/** at most this many names stay under their stars (the rarest first); the others show when pointed at */
const MAX_NAMES = 40;
const CARD_W = 290;

/** whether a star shows its owner's GitHub profile (a rare one, of a real person) */
export const showsProfile = (s: GazerStar) => s.tier >= RARE_TIER && !s.demo;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
  const e = document.createElement(tag);
  e.className = className;
  // (everything that comes from GitHub is set as text, never as markup)
  if (text !== undefined) e.textContent = text;
  return e;
};

const avatarImg = (s: GazerStar, size: number, className: string) => {
  const src = avatarUrl(s.avatar, size * 2);
  if (!src) return null;
  const img = el("img", className);
  img.src = src;
  img.alt = "";
  img.width = img.height = size;
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  return img;
};

/**
 * The names under the stars of the people who starred the repository, in the colour of the star's rarity; a rare
 * star shows its owner's GitHub picture beside the name, and a click on it opens a card with the profile.
 * They show in the overview and fade out on the way to a planet and in hyperspace.
 */
export class GazerLabels {
  private el: HTMLElement;
  private items: HTMLElement[] = [];
  private shown = new Set<number>();
  private key = "";
  private fade = -1;
  private gazers: GazerScreen[] = [];
  private card: { el: HTMLElement; index: number; login: string } | null = null;
  /** false: only the stars, no names (the gallery of all kinds) */
  names = true;

  constructor(parent: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "glabels";
    this.el.setAttribute("aria-hidden", "true");
    parent.after(this.el);
    // (the card closes with Escape and with a press anywhere else; a click on another star opens that one's card)
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeCard();
    });
    document.addEventListener("pointerdown", (e) => {
      if (this.card && !this.card.el.contains(e.target as Node)) this.closeCard();
    });
  }

  update(gazers: GazerScreen[], fade: number) {
    this.gazers = gazers;
    const key = gazers.map((g) => `${g.star.login}${showsProfile(g.star) && g.star.avatar ? "+" : ""}`).join();
    if (key !== this.key) this.build(gazers, key);
    const f = this.names ? Math.round(fade * 50) / 50 : 0;
    if (f !== this.fade) {
      this.fade = f;
      this.el.style.opacity = String(f);
      this.el.style.visibility = f > 0 ? "" : "hidden";
    }
    if (this.card) this.placeCard(fade);
    if (f <= 0) return;
    gazers.forEach((g, i) => {
      const item = this.items[i];
      if (!item) return;
      const on = g.visible && this.shown.has(i);
      item.style.display = on ? "" : "none";
      if (on) item.style.transform = `translate3d(${g.x.toFixed(1)}px, ${(g.y + Math.max(g.r * 0.66, 8)).toFixed(1)}px, 0)`;
    });
  }

  private build(gazers: GazerScreen[], key: string) {
    this.key = key;
    this.el.textContent = "";
    this.items = gazers.map((g) => {
      const s = g.star;
      const item = el("div", `glabel glabel-t${s.tier}`);
      item.style.setProperty("--c", s.rarity.color);
      const img = showsProfile(s) ? avatarImg(s, s.tier >= 4 ? 22 : 18, "glabel-avatar") : null;
      if (img) {
        item.classList.add("has-avatar");
        item.append(img);
      }
      item.append(el("span", "glabel-name", s.login));
      this.el.appendChild(item);
      return item;
    });
    const order = gazers.map((_, i) => i).sort((a, b) => gazers[b].star.tier - gazers[a].star.tier || a - b);
    this.shown = new Set(order.slice(0, MAX_NAMES));
    // (a card whose star is gone closes; one whose star moved in the list follows it)
    if (this.card) {
      const index = gazers.findIndex((g) => g.star.login === this.card!.login);
      if (index < 0) this.closeCard();
      else this.card.index = index;
    }
  }

  /** whose card is open (null: none) */
  get cardLogin() {
    return this.card?.login ?? null;
  }

  /** The card with the GitHub profile of a star's owner, beside the star. */
  openCard(index: number) {
    const s = this.gazers[index]?.star;
    if (!s) return;
    this.closeCard();
    const card = el("div", `gcard gcard-t${s.tier}`);
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", `GitHub-Profil von ${s.login}`);
    card.style.setProperty("--c", s.rarity.color);

    const close = el("button", "gcard-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Schließen");
    close.addEventListener("click", () => this.closeCard());

    const head = el("div", "gcard-head");
    const img = avatarImg(s, 56, "gcard-avatar");
    if (img) head.append(img);
    const names = el("div", "gcard-names");
    const p = s.profile;
    names.append(el("b", "gcard-name", p?.name || s.login));
    if (p?.name) names.append(el("span", "gcard-login", `@${s.login}`));
    head.append(names);
    card.append(close, head);

    if (p?.bio) card.append(el("p", "gcard-bio", p.bio));
    const star = el("p", "gcard-star");
    star.append(el("span", "gcard-rarity", `★ ${s.rarity.name}`), document.createTextNode(` · ${s.look.name}`));
    card.append(star);

    const facts: string[] = [];
    if (p?.followers !== undefined) facts.push(`${p.followers} Follower`);
    if (p?.repos !== undefined) facts.push(`${p.repos} Repos`);
    const date = s.at ? new Date(s.at) : null;
    if (date && !isNaN(date.getTime())) facts.push(`Stern seit ${date.toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" })}`);
    if (facts.length) card.append(el("p", "gcard-facts", facts.join(" · ")));

    const link = el("a", "gcard-link", "GitHub-Profil ansehen ↗");
    link.href = `https://github.com/${encodeURIComponent(s.login)}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    card.append(link);

    document.body.appendChild(card);
    this.card = { el: card, index, login: s.login };
    this.placeCard(1);
    requestAnimationFrame(() => card.classList.add("is-on"));
  }

  closeCard() {
    if (!this.card) return;
    const card = this.card.el;
    this.card = null;
    card.classList.remove("is-on");
    window.setTimeout(() => card.remove(), 250);
  }

  /** Beside its star (on the side with room), inside the screen; it closes when the overview is left. */
  private placeCard(fade: number) {
    const c = this.card!;
    const g = this.gazers[c.index];
    if (!g || fade < 0.05) return this.closeCard();
    c.el.style.visibility = g.visible ? "" : "hidden";
    const W = window.innerWidth;
    const H = window.innerHeight;
    const w = Math.min(CARD_W, W - 24);
    const h = c.el.offsetHeight || 220;
    // (clear of the star and of the name under it; below the top bar and above the dock)
    const gap = Math.max(g.r * 0.6, 10) + 60;
    let x = g.x + gap + w <= W - 12 ? g.x + gap : g.x - gap - w;
    x = Math.min(Math.max(12, x), W - 12 - w);
    const desktop = W >= 900;
    const y = Math.max(desktop ? 84 : 70, Math.min(g.y - h / 2, H - (desktop ? 108 : 94) - h));
    c.el.style.width = `${w}px`;
    c.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }
}
