// Combate 1 contra 1: dos tableros, héroes, maná, poderes almacenados (staf), IA.
import { Board, BlockSpec, Block, Cell, Gem, Pending, PowerSource, W, H } from './board.js';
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
const HOSTILE_EFFECTS = new Set(['frz', 'frzG', 'frzCols', 'blind', 'shuf', 'cvB', 'cvE', 'blockFullRow', 'blockVerticalPair', 'bottomRowSquares', 'diagonalBlocks', 'candies', 'riseRush', 'recolorSquares', 'comboLock', 'silence', 'drain', 'manaDrain', 'manaTrade', 'tripleManaCost', 'vine']);
const IMPAIRING_EFFECTS = new Set(['frz', 'frzG', 'frzCols', 'blind', 'vine', 'candies']);

export interface HeroState { def: HeroDef; lvl: number; sk: number[] }
export interface SideCfg { name: string; level: number; clan: string; photo?: string | null; heroes: [HeroState, HeroState]; ai?: number; medal?: string }
export interface LastPower { heroId: string; idx: number; at: number }
export interface LastComboAttack { heroId: string; at: number; combo: { w: number; lvl: number; element: Elem } }
export type LastAttack = LastPower | LastComboAttack;
export interface CellTarget { x: number; y: number }
export type BalanceElement = 'agua' | 'luz' | 'oscuridad';
export interface ElementTarget { element: BalanceElement }
export type PowerTarget = CellTarget | ElementTarget;
export type SkillTarget = 'rivalGem' | 'ownGem' | 'ownCell' | 'ownSquare' | 'ownVerticalBlock' | 'ownNonFireBlock' | 'element';
export function validPowerTarget(kind: Exclude<SkillTarget, 'element'>, cell: Cell): boolean {
  if (kind === 'ownCell') return true;
  if (kind === 'rivalGem' || kind === 'ownGem') return !!cell && cell.kind === 'g' && cell.pop <= 0;
  if (!cell || cell.kind !== 'b') return false;
  if ((cell.candyT ?? 0) > 0) return false;
  if (kind === 'ownSquare') return cell.w === 1 && (cell.h ?? 1) === 1;
  if (kind === 'ownVerticalBlock') return (cell.h ?? 1) > 1 && (cell.protectT ?? 0) <= 0;
  return cell.element !== 'fuego' && cell.cover !== 'fuego' && (cell.protectT ?? 0) <= 0;
}
export interface PowerWarning { at: number; power: PowerSource }
interface PendingPower extends PowerWarning { from: number; fx: Fx; multiplier: number; targetGem?: Gem }
interface PowerExecution { mirrorElement?: BalanceElement }

function isMirrorBlock(block: Block): boolean {
  return block.element === 'agua' || block.element === 'luz' || block.element === 'oscuridad' ||
    block.cover === 'agua' || block.cover === 'luz' || block.cover === 'oscuridad';
}

function firstVerticalPair(board: Board): CellTarget | null {
  for (let x = 0; x < W; x++) for (let y = 0; y < H - 1; y++) {
    const top = board.at(x, y), bottom = board.at(x, y + 1);
    if (top?.kind === 'g' && top.pop <= 0 && bottom?.kind === 'g' && bottom.pop <= 0) return { x, y };
  }
  return null;
}

function clawCells({ x, y }: CellTarget): CellTarget[] {
  return [{ x, y }, { x: x - 1, y: y + 1 }, { x: x + 1, y: y + 1 }];
}

export const skillBaseMultiplier = (level: number): number => 1 + 0.15 * level;
export const heroLevelMultiplier = (level: number): number => 1 + 0.05 * (level - 1);
export const heroBaseMultiplier = (heroLevel: number, skillLevel: number): number =>
  heroLevelMultiplier(heroLevel) * skillBaseMultiplier(skillLevel);

function blockSpec(b: Block): BlockSpec {
  return { w: b.w, ...(b.h !== undefined ? { h: b.h } : {}), lvl: b.lvl, cover: b.cover, element: b.element, only: b.only, immune: b.immune, x: b.x,
    ...(b.protectT !== undefined ? { protectT: b.protectT } : {}),
    ...(b.freezeAfter !== undefined ? { freezeAfter: b.freezeAfter } : {}),
    ...(b.manaOwner !== undefined ? { manaOwner: b.manaOwner, manaTickIn: b.manaTickIn } : {}),
    ...(b.manaDrainOwner !== undefined ? { manaDrainOwner: b.manaDrainOwner } : {}),
    ...(b.multiplyOnLand ? { multiplyOnLand: true } :
      b.multiplyAt !== undefined ? { multiplyAt: b.multiplyAt, multiplyUntil: b.multiplyUntil, multiplyEvery: b.multiplyEvery } : {}),
    ...(b.towerIn !== undefined ? { towerIn: b.towerIn } : {}),
    ...(b.buried !== undefined ? { buried: b.buried === 'forming' ? 'forming' : 'falling' } : {}),
    ...(b.brush ? { brush: true } : {}),
    ...(b.breakBelow !== undefined ? { breakBelow: b.breakBelow } : {}),
    ...(b.convertOnBreak !== undefined ? { convertOnBreak: b.convertOnBreak } : {}),
    ...(b.burnDark !== undefined ? { burnDark: b.burnDark } : {}) };
}

function separatedCells<T extends CellTarget>(cells: T[], count: number, rng: Rng): T[] {
  if (!count || !cells.length) return [];
  const available = Array<number>(H).fill(0);
  for (const cell of cells) available[cell.y] |= 1 << cell.x;
  let states = new Map<number, { size: number; rows: number[] }>([[0, { size: 0, rows: [] }]]);
  for (let y = 0; y < H; y++) {
    const masks: number[] = [];
    for (let mask = 0; mask < 1 << W; mask++) {
      if ((mask & ~available[y]) === 0 && (mask & (mask << 1)) === 0) masks.push(mask);
    }
    rng.shuffle(masks);
    const next = new Map<number, { size: number; rows: number[] }>();
    for (const mask of masks) for (const [previous, state] of states) {
      if (mask & (previous | previous << 1 | previous >> 1)) continue;
      const size = state.size + mask.toString(2).replace(/0/g, '').length;
      const best = next.get(mask);
      if (!best || size > best.size) next.set(mask, { size, rows: [...state.rows, mask] });
    }
    states = next;
  }
  const best = [...states.values()].reduce((a, b) => b.size > a.size ? b : a);
  const separated = rng.shuffle(cells.filter(cell => (best.rows[cell.y] & (1 << cell.x)) !== 0));
  const selected = separated.slice(0, count);
  if (selected.length < count) {
    const used = new Set(selected);
    selected.push(...rng.shuffle(cells.filter(cell => !used.has(cell))).slice(0, count - selected.length));
  }
  return selected;
}

export class Side {
  board: Board;
  active = 0;
  staff: number[][] = [[1, 2, 3], [1, 2, 3]];
  cooldowns: number[][] = [[0, 0, 0], [0, 0, 0]]; // instante de disponibilidad por héroe y poder
  lastPowers: LastPower[] = [];
  lastAttacks: [LastAttack | null, LastAttack | null] = [null, null];
  pendingPowers: PendingPower[] = [];
  echoPower?: PowerSource;
  echoElement?: Elem;
  darkComboPower?: PowerSource;
  darkComboElement?: Elem;
  waterComboPower?: PowerSource;
  natureWards: { next: number; until: number; power: PowerSource }[] = [];
  manaDrains: { from: number; next: number; until: number }[] = [];
  manaTrade?: { recipient: number; until: number };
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
  | { t: 'cast'; side: number; hero: string; idx: number; name: string; silent?: boolean }
  | { t: 'attack'; side: number; n: number; silent?: boolean }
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
      s.board.onCombo = (size, chain, top, elements) => this.onCombo(s, o, size, chain, top, elements);
      s.board.onClear = (n, e) => this.gainMana(s, n * 0.24 * (1 + 0.15 * Math.max(0, s.board.chain - 1)), e);
      s.board.onLose = () => this.finish(sid % 2 === 0 ? 'lose' : 'win');
      s.board.onEchoCombo = () => this.send(s, [{ w: 1, element: s.echoElement }], ATTACK_DELAY, s.echoPower);
      s.board.canGrantBlockMana = owner => {
        if (!this.sides[owner]) throw new Error('Origen de maná del bloqueo inválido');
        return owner % 2 !== sid % 2;
      };
      s.board.onBlockMana = (owner, ticks) => this.gainMana(this.sides[owner], ticks);
      s.board.onEvent = (type, d) => {
        if (type === 'swap') this.events.push({ t: 'swap', side: sid });
        else if (type === 'blockIn') this.events.push({ t: 'blockIn', side: sid });
        else if (type === 'blockFree') {
          this.events.push({ t: 'blockFree', side: sid, block: d });
          if (d.manaDrainOwner !== undefined) {
            const recipient = this.sides[d.manaDrainOwner];
            if (!recipient) throw new Error('Origen de drenaje del bloqueo inválido');
            if (recipient.id % 2 !== sid % 2) {
              const amount = Math.min(MANA_MAX * 0.6, s.board.mana);
              s.board.mana -= amount;
              recipient.board.mana = Math.min(MANA_MAX, recipient.board.mana + amount);
            }
          }
          if (s.board.blockManaT > 0) this.gainMana(s, 1);
        }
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

  private recordAttack(s: Side, power?: PowerSource): void {
    if (s.alternate) s.alternateLastAttack = this.time;
    if (power) {
      const index = s.heroes.findIndex(hero => hero.def.id === power.heroId);
      if (index === 0 || index === 1) s.lastAttacks[index] = { ...power, at: this.time };
    }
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
    const vertical = [...new Set(ally.grid.slice(y * W, (y + 1) * W)
      .filter((cell): cell is Block => cell?.kind === 'b' && (cell.h ?? 1) > 1 && (cell.candyT ?? 0) <= 0))];
    const row = ally.grid.slice(y * W, (y + 1) * W).map(cell =>
      cell?.kind === 'g' ? { ...cell, pop: 0 } : cell?.kind === 'b' && (cell.h ?? 1) === 1 && (cell.candyT ?? 0) <= 0 ? { ...cell } : null);
    for (let x = 0; x < W; x++) if (row[x]) ally.grid[ally.idx(x, y)] = null;
    for (const block of vertical) ally.removeBlock(block);
    const specs: BlockSpec[] = [...(row.some(Boolean) ? [{ w: W, row }] : []), ...vertical.map(blockSpec)];
    if (specs.length) this.queue(s, specs, ATTACK_DELAY, undefined, true);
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
    if (s.board.manaSurgeT > 0) mul *= 2;
    if (e && heroElem(s.hero.def) === e) mul *= 1.1;
    this.creditMana(s, amount * mul, this.time);
  }

  private creditMana(s: Side, amount: number, at: number): void {
    const trade = s.manaTrade;
    if (trade && at + 1e-9 < trade.until) {
      const receiver = this.sides[trade.recipient].board;
      receiver.mana = clamp(receiver.mana + amount * 0.5, 0, MANA_MAX);
      amount *= 0.5;
    }
    s.board.mana = clamp(s.board.mana + amount, 0, MANA_MAX);
  }

  private onCombo(s: Side, o: Side, size: number, chain: number, _top: Elem, elements: Readonly<Partial<Record<Elem, number>>> = {}): void {
    const tier = size >= 10 ? 3 : size >= 6 ? 2 : size >= 4 ? 1 : 0;
    this.events.push({ t: 'combo', side: s.id, size, chain, tier });
    const waterCombo = s.board.waterCombo && (elements.agua ?? 0) >= 3;
    if (tier === 0 && !waterCombo) return;
    // bloque de ataque: combos 4-9 = barra de 3, 10+ = fila completa
    const attack: BlockSpec = { w: tier === 3 ? W : 3, lvl: 1 };
    const active = s.active;
    if (active === 0 || active === 1) {
      s.lastAttacks[active] = { heroId: s.hero.def.id, at: this.time,
        combo: { w: attack.w, lvl: 1, element: heroElem(s.hero.def) } };
    }
    this.send(s, [attack], ATTACK_DELAY, undefined, true);
    if (s.board.comboManaT > 0) this.gainMana(s, 1);
    if (s.board.darkComboT > 0 && (elements.oscuridad ?? 0) > 0) this.send(s, [{ ...attack, element: s.darkComboElement }], ATTACK_DELAY, s.darkComboPower);
    if (waterCombo) {
      s.board.waterCombo = false;
      this.send(s, [{ ...attack, lvl: 2, cover: 'agua', element: 'agua' }], ATTACK_DELAY, s.waterComboPower);
      s.waterComboPower = undefined;
    }
  }

  /** Envía bloques al rival (con aviso en la barra del presagio). */
  send(from: Side, specs: BlockSpec[], delay = ATTACK_DELAY, power?: PowerSource, common = false): void {
    const to = this.target(from);
    this.recordAttack(from, power);
    const source = power ? HERO_BY_ID[power.heroId] : from.hero.def;
    const colored = specs.map(spec => ({ ...spec, element: spec.element ?? spec.cover ?? heroElem(source) }));
    if (to.board.shieldT > 0) { this.events.push({ t: 'denied', side: to.id, why: 'shield' }); return; }
    if (to.board.reflectT > 0) { from.board.trackIncoming(this.queue(from, colored, delay, power, false, common)); this.events.push({ t: 'denied', side: to.id, why: 'reflect' }); return; }
    to.board.trackIncoming(this.queue(to, colored, delay, power, false, common));
    this.events.push({ t: 'attack', side: from.id, n: specs.length,
      ...(specs.every(spec => spec.bottomRow) ? { silent: true } : {}) });
  }
  private queue(to: Side, specs: BlockSpec[], delay: number, power?: PowerSource, beneficial = false, common = false): Pending[] {
    const items = specs.map((sp, k) => ({ at: to.board.time + delay + k * 0.14, spec: sp,
      ...(power ? { power } : {}), ...(beneficial ? { beneficial: true } : {}), ...(common ? { common: true } : {}) }));
    to.board.pending.push(...items);
    return items;
  }

  // ---------- control del jugador ----------
  setActive(s: Side, i: 0 | 1): void { s.active = i; }

  raiseRow(s: Side): boolean {
    return this.state === 'play' && !this.paused && s.board.raiseRow();
  }

  canCast(s: Side, slot: number): string | null {
    const tier = s.staff[s.active][slot];
    if (tier === undefined) return 'vacío';
    const skill = s.hero.def.skills[tier - 1];
    if (!skill.fx.length) return 'pendiente';
    const lacksSquares = (effects: Fx[]): boolean => effects.some(effect => effect.o === 'unlRandomSquares') &&
      !s.board.blocks().some(block => block.w === 1 && (block.h ?? 1) === 1 && (block.protectT ?? 0) <= 0);
    const lacksFeastTargets = (effects: Fx[]): boolean => effects.some(effect => effect.o === 'feast') &&
      !s.board.blocks().length && !s.board.gems().length;
    const lacksMirrorTargets = (effects: Fx[]): boolean => effects.some(effect => effect.o === 'mirrorElements') &&
      !this.target(s).board.blocks().some(isMirrorBlock);
    const lacksVerticalTargets = (effects: Fx[]): boolean => effects.some(effect => effect.o === 'unlockSelected' && effect.vertical) &&
      !s.board.blocks().some(block => validPowerTarget('ownVerticalBlock', block));
    const lacksVerticalPair = (effects: Fx[]): boolean => effects.some(effect => effect.o === 'blockVerticalPair') &&
      !firstVerticalPair(this.target(s).board);
    const lacksCentralGems = (effects: Fx[]): boolean => effects.some(effect => effect.o === 'cvB' && effect.centralColumns) &&
      !this.target(s).board.gems().some(({ x }) => Math.abs(x - Math.floor(W / 2)) <= 1);
    if (lacksSquares(skill.fx)) return 'sin cuadros';
    if (lacksFeastTargets(skill.fx)) return 'sin objetivos';
    if (lacksMirrorTargets(skill.fx)) return 'sin bloqueos rivales';
    if (lacksVerticalTargets(skill.fx)) return 'sin barras verticales';
    if (lacksVerticalPair(skill.fx)) return 'sin fichas verticales';
    if (lacksCentralGems(skill.fx)) return 'sin fichas centrales';
    for (const fx of skill.fx) {
      if (fx.o === 'cpy' && fx.commonOnly && !s.board.lastCommonIn.length) return 'sin ataque común';
      if (fx.o !== 'copyAlly') continue;
      const allyIndex = s.active === 0 ? 1 : 0;
      const last = s.lastAttacks[allyIndex];
      if (!fx.first && last && 'combo' in last) continue;
      const index = fx.first ? 0 : last && 'idx' in last ? last.idx : undefined;
      if (index === undefined) return 'sin ataque previo';
      if (!s.heroes[allyIndex].def.skills[index].fx.length) return 'pendiente';
      if (s.heroes[allyIndex].def.skills[index].fx.some(effect => effect.o === 'cpy' && effect.commonOnly) && !s.board.lastCommonIn.length) return 'sin ataque común';
      if (lacksSquares(s.heroes[allyIndex].def.skills[index].fx)) return 'sin cuadros';
      if (lacksFeastTargets(s.heroes[allyIndex].def.skills[index].fx)) return 'sin objetivos';
      if (lacksMirrorTargets(s.heroes[allyIndex].def.skills[index].fx)) return 'sin bloqueos rivales';
      if (lacksVerticalTargets(s.heroes[allyIndex].def.skills[index].fx)) return 'sin barras verticales';
      if (lacksVerticalPair(s.heroes[allyIndex].def.skills[index].fx)) return 'sin fichas verticales';
      if (lacksCentralGems(s.heroes[allyIndex].def.skills[index].fx)) return 'sin fichas centrales';
    }
    if (s.cooldowns[s.active][tier - 1] > this.time + 1e-6) return 'recarga';
    if (s.board.silenceT > 0) return 'silencio';
    if (s.board.mana < this.powerManaCost(s, tier) - 1e-6) return 'maná';
    return null;
  }

  powerManaCost(s: Side, tier: number): number {
    return MANA_COST[tier] * (s.board.tripleManaCostT > 0 ? 3 : 1) * (s.board.manaSurgeT > 0 ? 0.5 : 1);
  }

  targetKind(s: Side, slot: number): SkillTarget | null {
    const tier = s.staff[s.active][slot];
    if (tier === undefined) return null;
    const findTarget = (effects: Fx[]): SkillTarget | null => {
      for (const fx of effects) {
        if (fx.o === 'balanceElement') return 'element';
        if (fx.o === 'vine') return 'rivalGem';
        if (fx.o === 'waterNeighbors' || fx.o === 'clearCross' || fx.o === 'clearRow') return 'ownGem';
        if (fx.o === 'clawTriangle') return 'ownCell';
        if (fx.o === 'returnSelected' || fx.o === 'unlockAroundSquare') return 'ownSquare';
        if (fx.o === 'unlockSelected') return fx.vertical ? 'ownVerticalBlock' : 'ownNonFireBlock';
      }
      return null;
    };
    for (const fx of s.hero.def.skills[tier - 1].fx) {
      const direct = findTarget([fx]);
      if (direct) return direct;
      if (fx.o !== 'copyAlly') continue;
      const allyIndex = s.active === 0 ? 1 : 0, last = s.lastAttacks[allyIndex];
      const index = fx.first ? 0 : last && 'idx' in last ? last.idx : undefined;
      if (index !== undefined) return findTarget(s.heroes[allyIndex].def.skills[index].fx);
    }
    return null;
  }

  requiresTarget(s: Side, slot: number): boolean {
    return this.targetKind(s, slot) !== null;
  }

  cast(s: Side, slot: number, choice?: PowerTarget): boolean {
    const why = this.canCast(s, slot);
    if (why) { this.events.push({ t: 'denied', side: s.id, why }); return false; }
    const kind = this.targetKind(s, slot);
    let target: CellTarget | undefined;
    let selectedElement: BalanceElement | undefined;
    let targetBlock: Block | undefined;
    if (kind === 'element') {
      if (!choice && s.cfg.ai) choice = { element: this.rng.pick<BalanceElement>(['agua', 'luz', 'oscuridad']) };
      if (!choice || !('element' in choice) || !['agua', 'luz', 'oscuridad'].includes(choice.element)) {
        this.events.push({ t: 'denied', side: s.id, why: 'objetivo' });
        return false;
      }
      selectedElement = choice.element;
    } else if (kind) {
      target = choice && 'x' in choice ? choice : undefined;
      const board = kind === 'rivalGem' ? this.target(s).board : s.board;
      if (!target && s.cfg.ai) {
        const choices: CellTarget[] = kind === 'ownCell'
          ? Array.from({ length: W * H }, (_, i) => ({ x: i % W, y: Math.floor(i / W) })).filter(position =>
            clawCells(position).some(({ x, y }) => {
              const cell = board.at(x, y);
              return cell?.kind === 'g' && cell.pop <= 0 ||
                cell?.kind === 'b' && cell.element !== 'luz' && cell.cover !== 'luz' &&
                (cell.protectT ?? 0) <= 0 && (cell.candyT ?? 0) <= 0;
            }))
          : kind === 'rivalGem' || kind === 'ownGem' ? board.gems().filter(({ g }) => validPowerTarget(kind, g))
            : board.blocks().filter(block => validPowerTarget(kind, block));
        if (choices.length) { const choice = this.rng.pick(choices); target = { x: choice.x, y: choice.y }; }
      }
      if (!target || !Number.isInteger(target.x) || !Number.isInteger(target.y) ||
          target.x < 0 || target.x >= W || target.y < 0 || target.y >= H ||
          !validPowerTarget(kind, board.at(target.x, target.y))) {
        this.events.push({ t: 'denied', side: s.id, why: 'objetivo' });
        return false;
      }
      const cell = board.at(target.x, target.y);
      if (cell?.kind === 'b') targetBlock = cell;
    }
    const tier = s.staff[s.active][slot];
    s.cooldowns[s.active][tier - 1] = this.time + POWER_COOLDOWN[tier];
    s.board.mana -= this.powerManaCost(s, tier);
    const h = s.hero, sk = h.def.skills[tier - 1];
    const power = { heroId: h.def.id, idx: tier - 1 };
    const silent = sk.fx.some(fx => {
      if (fx.o === 'blockBottomRow') return true;
      if (fx.o !== 'copyAlly') return false;
      const allyIndex = s.active === 0 ? 1 : 0, last = s.lastAttacks[allyIndex];
      const index = fx.first ? 0 : last && 'idx' in last ? last.idx : undefined;
      return index !== undefined && s.heroes[allyIndex].def.skills[index].fx.some(effect => effect.o === 'blockBottomRow');
    });
    const multiplier = this.powerMul(s, h, tier - 1);
    const times = s.board.dbl ? 2 : 1; s.board.dbl = false;
    const execution: PowerExecution = {};
    for (let k = 0; k < times; k++) this.executeSkill(s, sk.fx, multiplier, power, target, h.sk[tier - 1] ?? 0, targetBlock, selectedElement, execution);
    s.lastPowers.unshift({ heroId: h.def.id, idx: tier - 1, at: this.time });
    s.lastPowers.length = Math.min(s.lastPowers.length, 2);
    this.events.push({ t: 'cast', side: s.id, hero: h.def.id, idx: tier - 1, name: sk.name, ...(silent ? { silent: true } : {}) });
    return true;
  }

  private executeSkill(s: Side, effects: Fx[], multiplier: number, power: PowerSource, target?: CellTarget, skillLevel = 0, targetBlock?: Block, selectedElement?: BalanceElement, execution: PowerExecution = {}): void {
    for (const fx of effects) {
      const effect = fx.o === 'vine' ? { ...fx, target, skillLevel } : fx.o === 'clawSweep' ? { ...fx, skillLevel } : fx;
      if (HOSTILE_EFFECTS.has(fx.o)) {
        const destination = this.target(s);
        const selected = fx.o === 'vine' && target ? destination.board.at(target.x, target.y) : null;
        if (fx.o === 'vine' && (!selected || selected.kind !== 'g')) throw new Error('Falta la ficha objetivo de la enredadera');
        destination.pendingPowers.push({ at: this.time + ATTACK_DELAY, from: s.id, fx: effect, multiplier, power,
          ...(selected?.kind === 'g' ? { targetGem: selected } : {}) });
        this.recordAttack(s, power);
      } else this.applyFx(s, effect, multiplier, power, undefined, target, targetBlock, selectedElement, execution);
    }
  }

  private applyFx(s: Side, fx: Fx, m: number, power: PowerSource, target?: Side, cellTarget?: CellTarget, targetBlock?: Block, selectedElement?: BalanceElement, execution: PowerExecution = {}): void {
    const me = s.board, o = target ?? this.target(s), ob = o.board, rng = this.rng;
    const n = fx.all ? Infinity : fx.fixedCount ? fx.n : Math.max(1, Math.round((fx.n ?? 1) * m));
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
          for (let k = 0; k < h; k++) specs.push({ w, lvl: fx.lvl ?? 1, cover: fx.cover, element: fx.cover ?? fx.sourceElement, only: fx.only, immune: fx.immune, x: x0,
            ...(fx.verticalH !== undefined ? { h: fx.verticalH } : {}),
            ...(fx.fixedX ? { fixedX: true } : {}),
            ...(fx.protectT !== undefined ? { protectT: fx.protectT } : {}),
            ...(fx.freezeAfter !== undefined ? { freezeAfter: fx.freezeAfter } : {}),
            ...(fx.manaOnBoard ? { manaOwner: s.id, manaTickIn: 5 } : {}),
            ...(fx.manaDrainOnBreak ? { manaDrainOwner: s.id } : {}),
            ...(fx.multiply ? { multiplyStart: fx.multiply === 'land' ? 'land' : true } : {}),
            ...(fx.tower ? { towerIn: 1 } : {}),
            ...(fx.buried ? { buried: 'forming' } : {}),
            ...(fx.breakBelow !== undefined ? { breakBelow: fx.breakBelow } : {}),
            ...(fx.burnDark ? { burnDark: true } : {}) });
        }
        this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'blockColumn': {
        const x = rng.int(W);
        const specs: BlockSpec[] = Array.from({ length: fx.n }, () => ({
          w: 1, lvl: 1, x, fixedX: true, element: fx.sourceElement,
        }));
        this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'blockRow': {
        const element = fx.cover ?? fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]);
        const row: Block[] = Array.from({ length: W }, (_, x) => ({
          kind: 'b', id: x + 1, x, y: 0, w: 1, lvl: 1,
          cover: fx.cover, element, ay: 0, flash: 0,
        }));
        this.send(s, [{ w: W, row, attackRow: true }], ATTACK_DELAY, power);
        break;
      }
      case 'blockBottomRow':
        this.send(s, [{ w: W, bottomRow: true, element: fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]) }], ATTACK_DELAY, power);
        break;
      case 'copyAlly': {
        const allyIndex = s.active === 0 ? 1 : 0, ally = s.heroes[allyIndex];
        const last = s.lastAttacks[allyIndex];
        if (!fx.first && last && 'combo' in last) {
          for (let i = 0; i < fx.times; i++) this.send(s, [{ ...last.combo }], ATTACK_DELAY, power);
          break;
        }
        const index = fx.first ? 0 : last && 'idx' in last ? last.idx : undefined;
        if (index === undefined) throw new Error('No existe un ataque del acompañante para copiar');
        const levels = ally.sk.slice();
        levels[index] = Math.min(s.hero.sk[power.idx] ?? 0, ally.sk[index] ?? 0);
        const multiplier = this.powerMul(s, { def: ally.def, lvl: s.hero.lvl, sk: levels }, index);
        const effects = ally.def.skills[index].fx.map(effect => ({ ...effect, sourceElement: heroElem(ally.def) }));
        for (let i = 0; i < fx.times; i++) this.executeSkill(s, effects, multiplier, power, cellTarget, levels[index], targetBlock, selectedElement, execution);
        break;
      }
      case 'vine': {
        const origin: CellTarget = fx.target;
        let { x, y } = origin, phase = 'right', up = 0;
        const shape = Math.min(3, fx.skillLevel + 1), visited = new Set<number>();
        for (let i = 0; i < 7; i++) {
          if (x < 0 || x >= W || y < 0 || y >= H || visited.has(ob.idx(x, y))) break;
          visited.add(ob.idx(x, y));
          const cell = ob.at(x, y);
          if (cell?.kind === 'g' && cell.pop <= 0) cell.vineT = Math.max(cell.vineT ?? 0, 5);
          if (phase === 'right' && x === W - 1) phase = 'up';
          if (phase === 'up' && (y === 0 || (shape >= 2 && up >= 1))) phase = 'left';
          if (phase === 'left' && x === 0) {
            if (shape < 3) break;
            phase = 'down';
          }
          if (phase === 'right' || phase === 'return') x++;
          else if (phase === 'up') { y--; up++; }
          else if (phase === 'left') x--;
          else { y++; phase = 'return'; }
        }
        break;
      }
      case 'unl': {
        const bs = me.blocks().filter(b => Math.max(b.w, b.h ?? 1) >= (fx.minWidth ?? 1) &&
          Math.max(b.w, b.h ?? 1) <= (fx.maxWidth ?? Math.max(W, H))).sort((a, b) => a.y - b.y); // los más cercanos al tope primero
        let c = 0;
        for (const b of bs) {
          if (c >= n) break;
          if (me.unlock(b, 1, undefined, !!fx.full, fx.to)) { c++; if (fx.mana) this.gainMana(s, fx.mana * 3); }
        }
        break;
      }
      case 'unlRandomSquares': {
        const candidates = rng.shuffle(me.blocks().filter(block => block.w === 1 && (block.h ?? 1) === 1 && (block.protectT ?? 0) <= 0));
        const count = Math.min(fx.n, candidates.length);
        const separated = (start: number, picked: Block[], size: number): Block[] | null => {
          if (picked.length === size) return picked;
          for (let i = start; i <= candidates.length - (size - picked.length); i++) {
            const block = candidates[i];
            if (picked.some(other => Math.abs(block.x - other.x) <= 1 && Math.abs(block.y - other.y) <= 1)) continue;
            const result = separated(i + 1, [...picked, block], size);
            if (result) return result;
          }
          return null;
        };
        let selected: Block[] = [];
        for (let size = count; size > 0; size--) {
          const result = separated(0, [], size);
          if (result) { selected = result; break; }
        }
        for (const block of candidates) {
          if (selected.length >= count) break;
          if (!selected.includes(block)) selected.push(block);
        }
        for (const block of selected) me.unlock(block);
        break;
      }
      case 'unlAll':
        for (const b of me.blocks()) {
          if (b.w < (fx.minWidth ?? 1) || b.w > (fx.maxWidth ?? W) ||
              (fx.maxWidth === 1 && (b.h ?? 1) > 1)) continue;
          if (fx.ordinaryOnly && (b.cover !== undefined || b.only !== undefined || b.immune !== undefined ||
              b.breakBelow !== undefined || b.convertOnBreak !== undefined || b.burnDark || b.manaOwner !== undefined || b.manaDrainOwner !== undefined || b.multiplyOnLand || b.multiplyAt !== undefined || b.towerIn !== undefined || b.buried !== undefined || b.brush ||
              (b.protectT ?? 0) > 0 || (b.freezeAfter ?? 0) > 0)) continue;
          me.unlock(b, 1, undefined, fx.full ?? true);
        }
        break;
      case 'unlElement':
        for (const b of me.blocks()) {
          if ((b.element === fx.e || b.cover === fx.e) && b.lvl >= (fx.minLevel ?? 1)) me.unlock(b, 1, undefined, !!fx.full);
        }
        break;
      case 'unlRow': {
        const blocks = me.blocks();
        const rows = new Map<number, number>();
        for (const b of blocks) for (let y = b.y; y < b.y + (b.h ?? 1); y++) rows.set(y, (rows.get(y) ?? 0) + b.w);
        const best = [...rows].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
        if (best) for (const b of blocks) if (b.y <= best[0] && b.y + (b.h ?? 1) > best[0]) me.unlock(b, 1, undefined, true);
        break;
      }
      case 'clearGems':
        for (let i = 0; i < me.grid.length; i++) {
          const cell = me.grid[i];
          if (cell?.kind === 'g' && cell.e === fx.e) me.grid[i] = null;
        }
        break;
      case 'clearGemRows': {
        const rows = Array.from({ length: H }, (_, y) => ({
          y, count: me.grid.slice(y * W, (y + 1) * W).filter(cell => cell?.kind === 'g').length,
        })).filter(row => row.count > 0).sort((a, b) => b.count - a.count || a.y - b.y);
        for (const { y } of rows.slice(0, fx.n)) {
          for (let x = 0; x < W; x++) {
            const i = me.idx(x, y);
            if (me.grid[i]?.kind === 'g') me.grid[i] = null;
          }
        }
        break;
      }
      case 'clearRow': case 'clearCross': {
        if (!cellTarget) throw new Error('Falta la ficha seleccionada');
        const blocks = new Set<Block>();
        const clear = (x: number, y: number) => {
          const cell = me.at(x, y);
          if (cell?.kind === 'b') blocks.add(cell);
          else if (cell?.kind === 'g') me.grid[me.idx(x, y)] = null;
        };
        for (let x = 0; x < W; x++) clear(x, cellTarget.y);
        if (fx.o === 'clearCross') for (let y = 0; y < H; y++) if (y !== cellTarget.y) clear(cellTarget.x, y);
        for (const block of blocks) me.unlock(block);
        break;
      }
      case 'clawTriangle': {
        if (!cellTarget) throw new Error('Falta la posición de las garras');
        const blocks = new Set<Block>();
        for (const { x, y } of clawCells(cellTarget)) {
          const cell = me.at(x, y);
          if (cell?.kind === 'g' && cell.pop <= 0) me.grid[me.idx(x, y)] = null;
          else if (cell?.kind === 'b' && cell.element !== 'luz' && cell.cover !== 'luz') blocks.add(cell);
        }
        for (const block of blocks) me.unlock(block);
        break;
      }
      case 'clawSweep': {
        const blocks = new Set<Block>();
        const start = Math.max(0, Math.floor(H / 2) - fx.skillLevel);
        for (let y = start; y < H; y++) for (let x = Math.floor(W / 2) - 1; x <= Math.floor(W / 2) + 1; x++) {
          const cell = me.at(x, y);
          if (cell?.kind === 'g' && cell.pop <= 0) me.grid[me.idx(x, y)] = null;
          else if (cell?.kind === 'b' && cell.element !== 'luz' && cell.cover !== 'luz') blocks.add(cell);
        }
        for (const block of blocks) me.unlock(block);
        break;
      }
      case 'attackPerSquare': {
        const squares = ob.blocks().filter(b => b.w === 1 && (b.h ?? 1) === 1 && (b.element === fx.e || b.cover === fx.e)).length;
        if (squares) this.applyFx(s, { o: 'blk', n: squares * fx.per, spread: true, sourceElement: fx.sourceElement }, m, power, o);
        break;
      }
      case 'copyElementSquares': {
        const specs = ob.blocks().filter(b => b.w === 1 && (b.h ?? 1) === 1 && (b.element === fx.e || b.cover === fx.e)).map(blockSpec);
        if (specs.length) this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'mirrorElements': {
        const blocks = ob.blocks().filter(isMirrorBlock);
        if (blocks.length) {
          if (!execution.mirrorElement) execution.mirrorElement = rng.pick<BalanceElement>(['agua', 'luz', 'oscuridad']);
          const element = execution.mirrorElement;
          this.send(s, blocks.map(block => ({ ...blockSpec(block), lvl: 2, cover: element, element })), ATTACK_DELAY, power);
        }
        break;
      }
      case 'attackMissingElement': {
        const counts = me.elemCounts();
        const element: Elem = fx.e;
        const total = ELEMS.reduce((sum, e) => sum + counts[e], 0);
        const average = total / ELEMS.length;
        const missing = average > 0 ? Math.max(0, Math.floor(10 * (average - counts[element]) / average + 1e-9)) : 0;
        if (missing) this.applyFx(s, { o: 'blk', n: missing, spread: true, sourceElement: fx.sourceElement }, m, power, o);
        break;
      }
      case 'recolorSquares':
        for (const b of ob.blocks()) {
          if (b.w === 1 && (b.h ?? 1) === 1) { b.cover = fx.e; b.element = fx.e; b.flash = 0.4; }
        }
        break;
      case 'returnBlocks': {
        const blocks = me.blocks().sort((a, b) => a.y - b.y).slice(0, fx.n);
        const specs = blocks.map(blockSpec);
        for (const b of blocks) me.removeBlock(b);
        if (specs.length) this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'feast': {
        const blocks = me.blocks().sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 3);
        const specs = blocks.map(blockSpec);
        for (const b of blocks) me.removeBlock(b);
        for (const { x, y } of me.gems().slice(0, 3 - blocks.length)) {
          me.grid[me.idx(x, y)] = null;
          specs.push({ w: 1, lvl: 1, element: fx.sourceElement });
        }
        if (specs.length) this.send(s, specs, ATTACK_DELAY, power);
        break;
      }
      case 'returnSelected': {
        if (!targetBlock) throw new Error('Falta el cuadro seleccionado');
        const spec = blockSpec(targetBlock);
        if (me.at(targetBlock.x, targetBlock.y) === targetBlock) me.removeBlock(targetBlock);
        this.send(s, [spec], ATTACK_DELAY, power);
        break;
      }
      case 'unlockSelected':
        if (!targetBlock) throw new Error('Falta el bloqueo seleccionado');
        if (me.at(targetBlock.x, targetBlock.y) === targetBlock) me.unlock(targetBlock, 1, undefined, !!fx.full);
        break;
      case 'unlockAroundSquare': {
        if (!cellTarget) throw new Error('Falta el cuadro seleccionado');
        const blocks = new Set<Block>();
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const cell = me.at(cellTarget.x + dx, cellTarget.y + dy);
          if (cell?.kind === 'b' && cell.element !== 'fuego' && cell.cover !== 'fuego') blocks.add(cell);
        }
        for (const block of blocks) me.unlock(block);
        break;
      }
      case 'returnLastLanded': {
        const b = me.lastLanded();
        if (b) {
          const spec = blockSpec(b);
          me.removeBlock(b);
          this.send(s, [spec], ATTACK_DELAY, power);
        }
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
        for (const b of me.blocks()) for (let y = b.y; y < b.y + (b.h ?? 1); y++) rows.set(y, (rows.get(y) || 0) + 1);
        let by = -1, bs = -1;
        for (let y = 0; y < H - 1; y++) { const sc = (rows.get(y) || 0) + (rows.get(y + 1) || 0); if (sc > bs) { bs = sc; by = y; } }
        if (by >= 0) for (const b of me.blocks()) if (b.y <= by + 1 && b.y + (b.h ?? 1) > by) me.unlock(b, 1, undefined, false);
        break;
      }
      case 'balanceElement': {
        if (!selectedElement) throw new Error('Falta el elemento seleccionado');
        const total = this.sides.reduce((sum, side) => sum + side.board.gems().length, 0);
        const candidates = me.gems().filter(({ g }) => g.e !== selectedElement);
        for (const { g } of rng.shuffle(candidates).slice(0, Math.ceil(total * 2 / 5))) {
          g.e = selectedElement; g.ay = -0.3;
        }
        break;
      }
      case 'conv': {
        const cnt = me.elemCounts();
        const from: Elem | null = fx.from === 'min' ? ELEMS.filter(e => cnt[e] > 0).sort((a, b) => cnt[a] - cnt[b])[0] ?? null : fx.from === 'max' ? ELEMS.slice().sort((a, b) => cnt[b] - cnt[a])[0] : fx.from;
        const to: Elem = fx.to === 'max' ? ELEMS.slice().sort((a, b) => cnt[b] - cnt[a])[0] : fx.to;
        let c = 0;
        for (const { g } of rng.shuffle(me.gems())) { if (c >= n) break; if (g.e === from && from !== to) { g.e = to; g.ay = -0.3; c++; } }
        break;
      }
      case 'waterNeighbors':
        if (!cellTarget) throw new Error('Falta la ficha seleccionada');
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const cell = me.at(cellTarget.x + dx, cellTarget.y + dy);
          if (cell?.kind === 'g' && cell.pop <= 0) { cell.e = 'agua'; cell.ay = -0.3; }
        }
        break;
      case 'mana': this.gainMana(s, fx.n * (0.9 + 0.1 * m)); break;
      case 'shield': me.shieldT = t; break;
      case 'reflect': me.reflectT = t; break;
      case 'cpy': {
        const incoming = fx.commonOnly ? me.lastCommonIn : me.lastIn;
        if (incoming.length) {
          const copy = incoming.map(sp => ({
            ...sp,
            ...(fx.convertOnBreak !== undefined ? { convertOnBreak: fx.convertOnBreak } : {}),
            ...(fx.lvl !== undefined ? { lvl: fx.lvl } : {}),
            ...(fx.cover !== undefined ? { cover: fx.cover } : {}),
            ...(sp.row && (fx.lvl !== undefined || fx.cover !== undefined) ? { row: sp.row.map(cell =>
              cell?.kind === 'b' ? { ...cell,
                ...(fx.lvl !== undefined ? { lvl: fx.lvl } : {}),
                ...(fx.cover !== undefined ? { cover: fx.cover } : {}) } : cell) } : {}),
          }));
          const rep = fx.mul ?? 1;
          const specs: BlockSpec[] = []; for (let i = 0; i < rep; i++) specs.push(...copy.map(c => ({ ...c })));
          this.send(s, specs, ATTACK_DELAY, power);
        }
        break;
      }
      case 'norise': me.noRiseT = t; break;
      case 'clarity':
        me.clarityT = 5; me.frozenT = 0; me.blindT = 0; me.colLockT = 0;
        for (let i = 0; i < me.grid.length; i++) {
          const cell = me.grid[i];
          if (cell?.kind === 'g') { cell.frozen = 0; delete cell.vineT; }
          else if (cell?.kind === 'b' && (cell.candyT ?? 0) > 0) me.grid[i] = null;
        }
        break;
      case 'riseRush': ob.riseRushT = 3; break;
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
      case 'blockFullRow': {
        for (let y = 0; y < H; y++) {
          const row = ob.grid.slice(y * W, (y + 1) * W);
          if (!row.every(cell => cell?.kind === 'g' && cell.pop <= 0)) continue;
          const ids = new Set(ob.blocks(true).map(block => block.id));
          let id = 100000 + rng.int(1e6);
          while (ids.has(id)) id++;
          const block: Block = { kind: 'b', id, x: 0, y, w: W, lvl: 1,
            element: fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]), ay: 0, flash: 0.4 };
          for (let x = 0; x < W; x++) ob.grid[ob.idx(x, y)] = block;
          break;
        }
        break;
      }
      case 'blockVerticalPair': {
        const position = firstVerticalPair(ob);
        if (!position) break;
        const ids = new Set(ob.blocks(true).map(block => block.id));
        let id = 100000 + rng.int(1e6);
        while (ids.has(id)) id++;
        const block: Block = { kind: 'b', id, x: position.x, y: position.y, w: 1, h: 2, lvl: 2,
          cover: fx.cover, element: fx.cover ?? fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]),
          only: fx.only, ay: 0, flash: 0.4 };
        ob.grid[ob.idx(position.x, position.y)] = block;
        ob.grid[ob.idx(position.x, position.y + 1)] = block;
        break;
      }
      case 'bottomRowSquares': {
        const ids = new Set(ob.blocks(true).map(block => block.id));
        for (let y = H - 1; y >= H - 3; y--) {
          const positions = Array.from({ length: W }, (_, x) => x).filter(x => {
            const cell = ob.at(x, y);
            return cell === null || (cell.kind === 'g' && cell.pop <= 0);
          });
          if (!positions.length) continue;
          const x = rng.pick(positions);
          let id = 100000 + rng.int(1e6);
          while (ids.has(id)) id++;
          ids.add(id);
          ob.grid[ob.idx(x, y)] = { kind: 'b', id, x, y, w: 1, lvl: 1, immune: fx.immune,
            element: fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]), ay: 0, flash: 0.4 };
        }
        break;
      }
      case 'diagonalBlocks': {
        let best: CellTarget[] = [], bestCount = -1;
        for (let top = 0; top <= H - W; top++) for (const direction of [1, -1]) {
          const diagonal = Array.from({ length: W }, (_, x) => ({ x, y: top + (direction === 1 ? x : W - 1 - x) }));
          const count = diagonal.filter(({ x, y }) => {
            const cell = ob.at(x, y);
            return cell?.kind === 'g' && cell.pop <= 0;
          }).length;
          if (count > bestCount) { best = diagonal; bestCount = count; }
        }
        const ids = new Set(ob.blocks(true).map(block => block.id)), strengthened = new Set<Block>();
        for (const { x, y } of best) {
          const cell = ob.at(x, y);
          if (cell?.kind === 'b') {
            if ((cell.candyT ?? 0) > 0) continue;
            if (!strengthened.has(cell)) { cell.lvl++; cell.flash = 0.4; strengthened.add(cell); }
          } else {
            let id = 100000 + rng.int(1e6);
            while (ids.has(id)) id++;
            ids.add(id);
            ob.grid[ob.idx(x, y)] = { kind: 'b', id, x, y, w: 1, lvl: 1,
              element: fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]), ay: 0, flash: 0.4 };
          }
        }
        break;
      }
      case 'candies': {
        const empty: CellTarget[] = [], gems: CellTarget[] = [];
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const cell = ob.at(x, y);
          if (!cell) empty.push({ x, y });
          else if (cell.kind === 'g' && cell.pop <= 0) gems.push({ x, y });
        }
        const selected = [...rng.shuffle(empty), ...rng.shuffle(gems)].slice(0, 2);
        const ids = new Set(ob.blocks(true).map(block => block.id));
        for (const { x, y } of selected) {
          let id = 100000 + rng.int(1e6);
          while (ids.has(id)) id++;
          ids.add(id);
          ob.grid[ob.idx(x, y)] = { kind: 'b', id, x, y, w: 1, lvl: 1, candyT: 5,
            element: fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]), ay: 0, flash: 0.4 };
        }
        break;
      }
      case 'cvB': {
        let c = 0;
        const ids = new Set(ob.blocks(true).map(b => b.id));
        const gems = ob.gems();
        let candidates = gems;
        let limit = n;
        let center: CellTarget | undefined;
        if (fx.centralColumns) {
          candidates = gems.filter(({ x }) => Math.abs(x - Math.floor(W / 2)) <= 1);
        } else if (fx.forgeFire) {
          const fireCount = this.sides.reduce((total, side) => total + side.board.gems().filter(({ g }) => g.e === 'fuego').length, 0);
          limit = Math.ceil(fireCount / 10);
          candidates = separatedCells(gems.filter(({ g }) => g.e === 'fuego'), limit, rng);
        } else if (fx.explosion) {
          if (!gems.length) break;
          center = rng.pick(gems);
          const origin = center;
          candidates = gems.filter(({ x, y }) => Math.abs(x - origin.x) <= 1 && Math.abs(y - origin.y) <= 1);
        } else if (fx.mostPopulatedRow) {
          const counts = Array<number>(H).fill(0);
          for (const { g, y } of gems) if (g.pop <= 0) counts[y]++;
          const most = Math.max(...counts);
          const row = counts.indexOf(most);
          candidates = most ? gems.filter(({ g, y }) => y === row && g.pop <= 0) : [];
        } else candidates = rng.shuffle(gems);
        for (const { g, x, y } of candidates) {
          if (c >= limit) break;
          if (fx.from && g.e !== fx.from) continue;
          if (!fx.includeFalling && !ob.supported(x, y) && y < H - 1) continue;
          let id = 100000 + rng.int(1e6);
          while (ids.has(id)) id++;
          ids.add(id);
          const b: Block = { kind: 'b', id, x, y, w: 1, lvl: center && x === center.x && y === center.y ? 2 : fx.lvl ?? 1,
            cover: fx.cover, element: fx.cover ?? fx.sourceElement ?? heroElem(HERO_BY_ID[power.heroId]),
            immune: fx.immune, ay: 0, flash: 0.4 };
          ob.grid[ob.idx(x, y)] = b; c++;
        }
        break;
      }
      case 'cvE': {
        let c = 0;
        for (const { g } of rng.shuffle(ob.gems())) {
          if (c >= n) break;
          if (g.e === fx.from) {
            g.e = fx.to === 'randomOther' ? rng.pick(ELEMS.filter(e => e !== fx.from)) : fx.to;
            g.ay = -0.3; c++;
          }
        }
        break;
      }
      case 'silence': ob.silenceT = t; break;
      case 'drain': { const d = ob.mana * fx.pct; ob.mana -= d; this.gainMana(s, d); break; }
      case 'manaDrain':
        ob.manaDrainT = 5;
        o.manaDrains.push({ from: s.id, next: this.time + 1, until: this.time + 5 });
        break;
      case 'manaTrade':
        ob.manaTradeT = 2;
        o.manaTrade = { recipient: s.id, until: this.time + 2 };
        break;
      case 'tripleManaCost': ob.tripleManaCostT = 5; break;
      case 'manaSurge': me.manaSurgeT = 5; break;
      case 'danoJumps': me.danoJumpsT = 3; break;
      case 'echo': me.echoT = t; s.echoPower = power; s.echoElement = fx.sourceElement; break;
      case 'darkCombo': me.darkComboT = t; s.darkComboPower = power; s.darkComboElement = fx.sourceElement; break;
      case 'waterCombo': me.waterCombo = true; s.waterComboPower = power; break;
      case 'comboLock': ob.comboLockT = t; break;
      case 'blockMana': me.blockManaT = t; break;
      case 'comboMana': me.comboManaT = 5; break;
      case 'comboShield': me.comboShieldT = 5; break;
      case 'natureWard':
        me.comboShieldT = 5;
        s.natureWards.push({ next: this.time + 1, until: this.time + 5, power });
        break;
      case 'evade': me.evasionT = 5; break;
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
    if (manaTicks > 0) for (const s of this.sides) {
      const tickTime = Math.floor((this.time + 1e-9) / 5) * 5;
      const boosted = tickTime + 1e-9 < previousTime + s.board.manaSurgeT;
      this.creditMana(s, manaTicks * (boosted ? 2 : 1), tickTime);
    }
    for (const s of this.sides) this.expireAlternate(s);
    for (const s of this.sides) {
      const evasionUntil = previousTime + s.board.evasionT, clarityUntil = previousTime + s.board.clarityT;
      s.board.update(dt);
      if (s.manaTrade && this.time + 1e-9 >= s.manaTrade.until) s.manaTrade = undefined;
      if (this.state !== 'play') return;
      for (let i = 0; i < s.natureWards.length;) {
        const ward = s.natureWards[i];
        while (ward.next <= this.time + 1e-9 && ward.next <= ward.until + 1e-9) {
          this.send(s, [{ w: 1, lvl: 1, cover: 'naturaleza' }], ATTACK_DELAY, ward.power);
          ward.next++;
        }
        if (ward.next > ward.until + 1e-9) s.natureWards.splice(i, 1);
        else i++;
      }
      for (let i = 0; i < s.manaDrains.length;) {
        const drain = s.manaDrains[i], receiver = this.sides[drain.from].board;
        while (drain.next <= this.time + 1e-9 && drain.next <= drain.until + 1e-9) {
          const amount = Math.max(0, Math.min(0.5, s.board.mana, MANA_MAX - receiver.mana));
          s.board.mana -= amount;
          receiver.mana += amount;
          drain.next++;
        }
        if (drain.next > drain.until + 1e-9) s.manaDrains.splice(i, 1);
        else i++;
      }
      for (let i = 0; i < s.pendingPowers.length;) {
        const incoming = s.pendingPowers[i];
        if (incoming.at > this.time) { i++; continue; }
        s.pendingPowers.splice(i, 1);
        if (Math.max(previousTime, incoming.at) < evasionUntil) {
          this.events.push({ t: 'denied', side: s.id, why: 'invisibilidad' });
          continue;
        }
        if (IMPAIRING_EFFECTS.has(incoming.fx.o) && Math.max(previousTime, incoming.at) + 1e-9 < clarityUntil) {
          this.events.push({ t: 'denied', side: s.id, why: 'protección' });
          continue;
        }
        if (incoming.targetGem) {
          const index = s.board.grid.indexOf(incoming.targetGem);
          if (index < 0 || incoming.targetGem.pop > 0) continue;
          incoming.fx = { ...incoming.fx, target: { x: index % W, y: Math.floor(index / W) } };
        }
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
