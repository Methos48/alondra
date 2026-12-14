// Combate 1 contra 1: dos tableros, héroes, maná, poderes almacenados (staf), IA.
import { Board, BlockSpec, Block, PowerSource, W, H } from './board.js';
import { Elem, ELEMS, BEATS, FIELDS, HeroDef, HERO_BY_ID, heroElem, RACES, Fx } from './data.js';
import { Rng, clamp } from './util.js';

export const BATTLE_TIME = 300;       // 5 minutos
export const TEAM_BATTLE_TIME = 480;  // 8 minutos
export const MANA_MAX = 10;
export const MANA_COST = [0, 3, 5, 7]; // por tipo de poder (1-3)
export const POWER_COOLDOWN = [0, 2, 5, 10];
export const STAFF_MAX = 3;
export function battleTargetIndex(side: number, count: number, alternate = false): number {
  if (count > 4) return (side + (side % 2 === 0 ? 3 : count - 1)) % count;
  return (side + (alternate && count === 4 ? count - 1 : 1)) % count;
}
export function battleAttackerIndex(side: number, count: number): number {
  if (count > 4) return (side + (side % 2 === 0 ? 1 : count - 3)) % count;
  return (side + count - 1) % count;
}
const ATTACK_DELAY = 1.1;
const ALTERNATE_CHAIN = 1;
const TEAM_COOLDOWN = 10;
const HOSTILE_EFFECTS = new Set(['frz', 'frzG', 'frzCols', 'blind', 'shuf', 'cvB', 'cvE', 'silence', 'drain']);

export interface HeroState { def: HeroDef; lvl: number; sk: number[] }
export interface SideCfg { name: string; level: number; clan: string; photo?: string | null; heroes: [HeroState, HeroState]; ai?: number; medal?: string }
export interface LastPower { heroId: string; idx: number; at: number }
export interface PowerWarning { at: number; power: PowerSource }
interface PendingPower extends PowerWarning { from: number; fx: Fx; multiplier: number }

export const skillBaseMultiplier = (level: number): number => 1 + 0.15 * level;
export const heroLevelMultiplier = (level: number): number => 1 + 0.05 * (level - 1);
export const heroBaseMultiplier = (heroLevel: number, skillLevel: number): number =>
  heroLevelMultiplier(heroLevel) * skillBaseMultiplier(skillLevel);

export class Side {
  board: Board;
  active = 0;
  staff: number[][] = [[1, 2, 3], [1, 2, 3]];
  cooldowns: number[][] = [[0, 0, 0], [0, 0, 0]]; // instante de disponibilidad por héroe y poder
  lastPowers: LastPower[] = [];
  pendingPowers: PendingPower[] = [];
  echoPower?: PowerSource;
  aiTimer = 0;
  alternate = false;
  alternateLastAttack: number | null = null;
  alternateCooldownUntil = 0;
  assistCooldownUntil = 0;
  constructor(public cfg: SideCfg, rng: Rng, public id: number) { this.board = new Board(rng); }
  get heroes(): [HeroState, HeroState] { return this.cfg.heroes; }
  get hero(): HeroState { return this.cfg.heroes[this.active]; }
}

export type BattleEvent =
  | { t: 'combo'; side: number; size: number; chain: number; tier: number }
  | { t: 'cast'; side: number; hero: string; idx: number; name: string }
  | { t: 'attack'; side: number; n: number }
  | { t: 'staff'; side: number; tier: number }
  | { t: 'denied'; side: number; why: string }
  | { t: 'blockIn'; side: number } | { t: 'blockFree'; side: number; block?: Block } | { t: 'match'; side: number; n: number; chain: number }
  | { t: 'swap'; side: number } | { t: 'row'; side: number } | { t: 'end'; result: 'win' | 'lose' | 'draw' }
  | { t: 'danger'; side: number };

export class Battle {
  sides: [Side, Side, ...Side[]];
  rng: Rng;
  time = 0;                   // segundos transcurridos de partida
  countdown = 3.2;
  state: 'ready' | 'play' | 'over' = 'ready';
  result: 'win' | 'lose' | 'draw' | null = null;
  events: BattleEvent[] = [];
  paused = false;

  constructor(a: SideCfg, b: SideCfg, public fieldIdx: number, seed?: number, extra?: SideCfg[]) {
    if (extra && ![2, 8, 16].includes(extra.length)) throw new Error('Cantidad de jugadores no admitida');
    this.rng = new Rng(seed);
    this.sides = [new Side(a, this.rng, 0), new Side(b, this.rng, 1)];
    if (extra) extra.forEach((cfg, i) => this.sides.push(new Side(cfg, this.rng, i + 2)));
    for (const s of this.sides) {
      const o = this.target(s);
      const sid = s.id;
      s.board.onCombo = (size, chain, top) => this.onCombo(s, o, size, chain, top);
      s.board.onClear = (n, e) => this.gainMana(s, n * 0.24 * (1 + 0.15 * Math.max(0, s.board.chain - 1)), e);
      s.board.onLose = () => this.finish(sid % 2 === 0 ? 'lose' : 'win');
      s.board.onEchoCombo = () => this.send(s, [{ w: 1 }], ATTACK_DELAY, s.echoPower);
      s.board.onEvent = (type, d) => {
        if (type === 'swap') this.events.push({ t: 'swap', side: sid });
        else if (type === 'blockIn') this.events.push({ t: 'blockIn', side: sid });
        else if (type === 'blockFree') this.events.push({ t: 'blockFree', side: sid, block: d });
        else if (type === 'match') this.events.push({ t: 'match', side: sid, n: d.n, chain: d.chain });
        else if (type === 'row') this.events.push({ t: 'row', side: sid });
      };
    }
  }

  private expireAlternate(s: Side): void {
    if (s.alternate && s.alternateLastAttack !== null && this.time >= s.alternateLastAttack + ALTERNATE_CHAIN) {
      s.alternate = false;
      s.alternateCooldownUntil = s.alternateLastAttack + ALTERNATE_CHAIN + TEAM_COOLDOWN;
      s.alternateLastAttack = null;
    }
  }

  private target(s: Side): Side {
    this.expireAlternate(s);
    return this.sides[battleTargetIndex(s.id, this.sides.length, s.alternate)];
  }

  private recordAttack(s: Side): void {
    if (s.alternate) s.alternateLastAttack = this.time;
  }

  selectAlternate(s: Side): boolean {
    this.expireAlternate(s);
    if (this.sides.length !== 4 || this.state !== 'play' || this.paused ||
        s.alternate || this.time < s.alternateCooldownUntil) return false;
    s.alternate = true;
    s.alternateLastAttack = null;
    return true;
  }

  helpAlly(s: Side): boolean {
    if (this.sides.length < 4 || this.state !== 'play' || this.paused || this.time < s.assistCooldownUntil) return false;
    s.assistCooldownUntil = this.time + TEAM_COOLDOWN;
    const ally = this.sides[(s.id + 2) % this.sides.length].board;
    const height = ally.topRow();
    if (!height) return true;
    const y = H - height;
    const row = ally.grid.slice(y * W, (y + 1) * W).map(cell =>
      cell?.kind === 'g' ? { ...cell, pop: 0 } : cell ? { ...cell } : null);
    for (let x = 0; x < W; x++) ally.grid[ally.idx(x, y)] = null;
    this.queue(s, [{ w: W, row }], ATTACK_DELAY);
    return true;
  }

  // ---------- reglas de poder ----------
  /** Multiplicador de potencia (nivel del héroe, habilidad y campo de combate). */
  powerMul(s: Side, h: HeroState, skillIdx: number): number {
    let m = heroBaseMultiplier(h.lvl, h.sk[skillIdx] || 0);
    const f = FIELDS[this.fieldIdx];
    const he = heroElem(h.def);
    if (he === f.elem) m *= 1.1;
    else if (BEATS[f.elem] === he) m *= 0.9;
    return m;
  }

  gainMana(s: Side, amount: number, e?: Elem): void {
    const o = this.target(s);
    let mul = 1;
    const f = FIELDS[this.fieldIdx];
    const he = heroElem(s.hero.def);
    if (he === f.elem) mul *= 1.2; else if (BEATS[f.elem] === he) mul *= 0.8;
    if (BEATS[he] === heroElem(o.hero.def)) mul *= 1.15;
    // rey + héroe de su raza: +20% de regeneración
    const [h1, h2] = s.heroes;
    if ((h1.def.king && h2.def.race === h1.def.race) || (h2.def.king && h1.def.race === h2.def.race)) mul *= 1.2;
    if (s.board.manaXT > 0) mul *= 2;
    if (e && heroElem(s.hero.def) === e) mul *= 1.1;
    s.board.mana = clamp(s.board.mana + amount * mul, 0, MANA_MAX);
  }

  private onCombo(s: Side, o: Side, size: number, chain: number, _top: Elem): void {
    const tier = size >= 10 ? 3 : size >= 6 ? 2 : size >= 4 ? 1 : 0;
    this.events.push({ t: 'combo', side: s.id, size, chain, tier });
    if (tier === 0) return;
    // bloque de ataque: combos 4-9 = barra de 3, 10+ = fila completa
    this.send(s, [{ w: tier === 3 ? W : 3, lvl: 1 }]);
  }

  /** Envía bloques al rival (con aviso en la barra del presagio). */
  send(from: Side, specs: BlockSpec[], delay = ATTACK_DELAY, power?: PowerSource): void {
    const to = this.target(from);
    this.recordAttack(from);
    const source = power ? HERO_BY_ID[power.heroId] : from.hero.def;
    const colored = specs.map(spec => ({ ...spec, element: spec.element ?? spec.cover ?? heroElem(source) }));
    if (to.board.shieldT > 0) { this.events.push({ t: 'denied', side: to.id, why: 'shield' }); return; }
    if (to.board.reflectT > 0) { this.queue(from, colored, delay, power); this.events.push({ t: 'denied', side: to.id, why: 'reflect' }); return; }
    this.queue(to, colored, delay, power);
    to.board.lastIn = colored.map(s => ({ ...s })); to.board.lastInAt = this.time;
    this.events.push({ t: 'attack', side: from.id, n: specs.length });
  }
  private queue(to: Side, specs: BlockSpec[], delay: number, power?: PowerSource): void {
    specs.forEach((sp, k) => to.board.pending.push({ at: to.board.time + delay + k * 0.14, spec: sp, ...(power ? { power } : {}) }));
  }

  // ---------- control del jugador ----------
  setActive(s: Side, i: 0 | 1): void { s.active = i; }

  raiseRow(s: Side): boolean {
    return this.state === 'play' && !this.paused && s.board.raiseRow();
  }

  canCast(s: Side, slot: number): string | null {
    const tier = s.staff[s.active][slot];
    if (tier === undefined) return 'vacío';
    if (s.cooldowns[s.active][tier - 1] > this.time + 1e-6) return 'recarga';
    if (s.board.silenceT > 0) return 'silencio';
    if (s.board.mana < MANA_COST[tier] - 1e-6) return 'maná';
    return null;
  }

  cast(s: Side, slot: number): boolean {
    const why = this.canCast(s, slot);
    if (why) { this.events.push({ t: 'denied', side: s.id, why }); return false; }
    const tier = s.staff[s.active][slot];
    s.cooldowns[s.active][tier - 1] = this.time + POWER_COOLDOWN[tier];
    s.board.mana -= MANA_COST[tier];
    const h = s.hero, sk = h.def.skills[tier - 1];
    const power = { heroId: h.def.id, idx: tier - 1 };
    const multiplier = this.powerMul(s, h, tier - 1);
    const times = s.board.dbl ? 2 : 1; s.board.dbl = false;
    for (let k = 0; k < times; k++) for (const fx of sk.fx) {
      if (HOSTILE_EFFECTS.has(fx.o)) {
        this.target(s).pendingPowers.push({ at: this.time + ATTACK_DELAY, from: s.id, fx, multiplier, power });
        this.recordAttack(s);
      }
      else this.applyFx(s, fx, multiplier, power);
    }
    s.lastPowers.unshift({ heroId: h.def.id, idx: tier - 1, at: this.time });
    s.lastPowers.length = Math.min(s.lastPowers.length, 2);
    this.events.push({ t: 'cast', side: s.id, hero: h.def.id, idx: tier - 1, name: sk.name });
    return true;
  }

  private applyFx(s: Side, fx: Fx, m: number, power: PowerSource, target?: Side): void {
    const me = s.board, o = target ?? this.target(s), ob = o.board, rng = this.rng;
    const n = Math.max(1, Math.round((fx.n ?? 1) * m));
    const t = (fx.t ?? 0) * (0.85 + 0.15 * m);
    switch (fx.o) {
      case 'blk': {
        const w = fx.w ?? 1, h = fx.h ?? 1, specs: BlockSpec[] = [];
        const cols: number[] = []; for (let c = 0; c + w <= W; c++) cols.push(c);
        let pool: number[] = [];
        for (let i = 0; i < n; i++) {
          if (!pool.length) pool = rng.shuffle(cols.slice());
          const x = fx.spread || n > 1 ? pool.pop()! : undefined;
          const x0 = x ?? rng.pick(cols);
          for (let k = 0; k < h; k++) specs.push({ w, lvl: fx.lvl ?? 1, cover: fx.cover, only: fx.only, immune: fx.immune, x: x0 });
        }
        this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'unl': {
        const bs = me.blocks().filter(b => b.w >= (fx.minWidth ?? 1)).sort((a, b) => a.y - b.y); // los más cercanos al tope primero
        let c = 0;
        for (const b of bs) { if (c >= n) break; me.unlock(b, 1, undefined, !!fx.full); c++; if (fx.mana) this.gainMana(s, fx.mana * 3); }
        break;
      }
      case 'unlAll': for (const b of me.blocks()) me.unlock(b, 1, undefined, true); break;
      case 'returnBlocks': {
        const blocks = me.blocks().sort((a, b) => a.y - b.y).slice(0, fx.n);
        const specs = blocks.map(b => ({ w: b.w, lvl: b.lvl, cover: b.cover, element: b.element, only: b.only, immune: b.immune, x: b.x }));
        for (const b of blocks) me.removeBlock(b);
        if (specs.length) this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'col': case 'colUnl': {
        let best = 0, bx = rng.int(W);
        for (let x = 0; x < W; x++) { let c = 0; for (let y = 0; y < H; y++) { const cell = me.grid[me.idx(x, y)]; if (cell && cell.kind === 'b') c += 2; else if (cell) c += 1; } if (c > best) { best = c; bx = x; } }
        for (let y = 0; y < H; y++) {
          const cell = me.grid[me.idx(bx, y)];
          if (!cell) continue;
          if (cell.kind === 'b') { if (fx.o === 'colUnl') me.unlock(cell, 1, undefined, true); else me.removeBlock(cell); }
          else if (fx.o === 'col') me.grid[me.idx(bx, y)] = null;
        }
        break;
      }
      case 'crater': {
        const rows = new Map<number, number>();
        for (const b of me.blocks()) rows.set(b.y, (rows.get(b.y) || 0) + 1);
        let by = -1, bs = -1;
        for (let y = 0; y < H - 1; y++) { const sc = (rows.get(y) || 0) + (rows.get(y + 1) || 0); if (sc > bs) { bs = sc; by = y; } }
        if (by >= 0) for (const b of me.blocks()) if (b.y === by || b.y === by + 1) me.unlock(b, 1, undefined, false);
        break;
      }
      case 'conv': {
        const cnt = me.elemCounts();
        const from: Elem | null = fx.from === 'min' ? ELEMS.slice().sort((a, b) => cnt[a] - cnt[b])[0] : fx.from === 'max' ? ELEMS.slice().sort((a, b) => cnt[b] - cnt[a])[0] : fx.from;
        const to: Elem = fx.to === 'max' ? ELEMS.slice().sort((a, b) => cnt[b] - cnt[a])[0] : fx.to;
        let c = 0;
        for (const { g } of rng.shuffle(me.gems())) { if (c >= n) break; if (g.e === from && from !== to) { g.e = to; g.ay = -0.3; c++; } }
        break;
      }
      case 'mana': this.gainMana(s, fx.n * (0.9 + 0.1 * m)); break;
      case 'shield': me.shieldT = t; break;
      case 'reflect': me.reflectT = t; break;
      case 'cpy': {
        if (me.lastIn.length) {
          const copy = me.lastIn.map(sp => ({ ...sp }));
          const rep = fx.mul ?? 1;
          const specs: BlockSpec[] = []; for (let i = 0; i < rep; i++) specs.push(...copy.map(c => ({ ...c })));
          this.send(s, specs, ATTACK_DELAY, power);
        }
        break;
      }
      case 'norise': me.noRiseT = t; break;
      case 'frz': ob.frozenT = t; break;
      case 'frzG': {
        let c = 0;
        for (const { g } of rng.shuffle(ob.gems())) {
          if (c >= n) break;
          if (fx.e && g.e !== fx.e) continue;
          g.frozen = t; c++;
        }
        break;
      }
      case 'frzCols': ob.colLockT = t; ob.colLockFrom = 0; ob.colLockTo = 2; break;
      case 'blind': ob.blindT = t; ob.blindF = fx.f ?? 1; break;
      case 'shuf': ob.shuffleGems(); break;
      case 'cvB': {
        let c = 0;
        for (const { g, x, y } of rng.shuffle(ob.gems())) {
          if (c >= n) break;
          if (fx.from && g.e !== fx.from) continue;
          if (!ob.supported(x, y) && y < H - 1) continue;
          const b: Block = { kind: 'b', id: 100000 + rng.int(1e6), x, y, w: 1, lvl: fx.lvl ?? 1,
            cover: fx.cover, element: fx.cover ?? heroElem(HERO_BY_ID[power.heroId]), ay: 0, flash: 0.4 };
          ob.grid[ob.idx(x, y)] = b; c++;
        }
        break;
      }
      case 'cvE': {
        let c = 0;
        for (const { g } of rng.shuffle(ob.gems())) { if (c >= n) break; if (g.e === fx.from) { g.e = fx.to; g.ay = -0.3; c++; } }
        break;
      }
      case 'silence': ob.silenceT = t; break;
      case 'drain': { const d = ob.mana * fx.pct; ob.mana -= d; this.gainMana(s, d); break; }
      case 'echo': me.echoT = t; s.echoPower = power; break;
      case 'autoUnl': me.autoUnlT = t; break;
      case 'manaX': me.manaXT = t; break;
      case 'dbl': me.dbl = true; break;
    }
  }

  // ---------- bucle ----------
  update(dt: number): void {
    if (this.paused || this.state === 'over') return;
    dt = Math.min(dt, 0.05);
    if (this.state === 'ready') {
      this.countdown -= dt;
      if (this.countdown <= 0) this.state = 'play';
      return;
    }
    const previousTime = this.time;
    this.time += dt;
    const manaTicks = Math.floor((this.time + 1e-9) / 5) - Math.floor((previousTime + 1e-9) / 5);
    if (manaTicks > 0) for (const s of this.sides) s.board.mana = clamp(s.board.mana + manaTicks, 0, MANA_MAX);
    for (const s of this.sides) this.expireAlternate(s);
    for (const s of this.sides) {
      s.board.update(dt);
      if (this.state !== 'play') return;
      for (let i = 0; i < s.pendingPowers.length;) {
        const incoming = s.pendingPowers[i];
        if (incoming.at > this.time) { i++; continue; }
        s.pendingPowers.splice(i, 1);
        this.applyFx(this.sides[incoming.from], incoming.fx, incoming.multiplier, incoming.power, s);
      }
      if (s.cfg.ai) this.aiTick(s, dt);
    }
    if (this.timeLeft() === 0) this.timeUp();
  }

  private timeUp(): void {
    const a = this.sides.reduce((sum, side) => sum + (side.id % 2 === 0 ? side.board.score : 0), 0);
    const b = this.sides.reduce((sum, side) => sum + (side.id % 2 === 1 ? side.board.score : 0), 0);
    this.finish(a > b ? 'win' : a < b ? 'lose' : 'draw');
  }

  finish(r: 'win' | 'lose' | 'draw'): void {
    if (this.state === 'over') return;
    this.state = 'over'; this.result = r; this.events.push({ t: 'end', result: r });
  }

  // ---------- IA ----------
  private aiTick(s: Side, dt: number): void {
    const raw = s.cfg.ai || 1; // 0.5 tutorial, 1 fácil, 2 normal, 3 difícil
    const diff = Math.max(1, Math.round(raw));
    s.aiTimer -= dt;
    if (s.aiTimer > 0) return;
    s.aiTimer = (raw < 1 ? 2.4 : [0, 1.25, 0.8, 0.45][diff]) * (0.8 + this.rng.next() * 0.4);
    const b = s.board;
    if (this.sides.length > 2) {
      const ally = this.sides[(s.id + 2) % this.sides.length].board;
      if (ally.topRow() >= 7 && b.topRow() < 6 && this.rng.chance(0.35)) this.helpAlly(s);
      if (this.rng.chance(0.08)) this.selectAlternate(s);
    }
    // poderes
    if (this.rng.chance([0, 0.35, 0.6, 0.85][diff])) {
      for (let a = 0; a < 2; a++) {
        const hi = (s.active + a) % 2;
        const st = s.staff[hi];
        if (!st.length) continue;
        if (hi !== s.active) { if (this.rng.chance(0.5)) s.active = hi as 0 | 1; else continue; }
        let best = -1;
        s.staff[s.active].forEach((tier, i) => { if (!this.canCast(s, i) && (best < 0 || tier > s.staff[s.active][best])) best = i; });
        if (best >= 0) { this.cast(s, best); return; }
      }
    }
    // mejor intercambio
    const danger = b.topRow() >= 7;
    let bestScore = 0; let choice: [number, number, number, number] | null = null;
    const cands: { sc: number; mv: [number, number, number, number] }[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const r = b.evalSwap(x, y, dx, dy);
        if (!r) continue;
        const sc = r.gems * 2 + r.blocks * 5 + (danger ? r.top : 0) + this.rng.next();
        cands.push({ sc, mv: [x, y, dx, dy] });
      }
    }
    cands.sort((p, q) => q.sc - p.sc);
    if (cands.length) {
      const pickIdx = diff === 3 ? 0 : Math.min(cands.length - 1, this.rng.chance(diff === 2 ? 0.25 : 0.55) ? 1 + this.rng.int(2) : 0);
      choice = cands[pickIdx].mv; bestScore = cands[pickIdx].sc;
    }
    if (choice && bestScore > 0) b.swap(...choice);
    else {
      // sin jugada: mueve algo al azar para reordenar
      const gs = b.gems();
      if (gs.length) { const g = this.rng.pick(gs); b.swap(g.x, g.y, this.rng.chance(0.5) ? 1 : -1, 0); }
    }
  }

  /** Datos para el panel "espía" del rival. */
  stackHeight(s: Side): number { return s.board.topRow(); }
  timeLeft(): number { return Math.max(0, (this.sides.length > 2 ? TEAM_BATTLE_TIME : BATTLE_TIME) - this.time); }
}

export function makeHeroState(id: string, lvl = 1, sk?: number[]): HeroState {
  const def = HERO_BY_ID[id];
  return { def, lvl, sk: sk ?? [0, 0, 0] };
}
export { RACES };
