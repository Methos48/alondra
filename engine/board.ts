// Tablero de un jugador. Sin DOM: se puede simular en Node.
// Reglas (docs "Alondra" + "Pantallas"): cuadrícula 7x12, fichas de 5 elementos, intercambio ortogonal,
// combos de 3+, bloques de ataque (barras de 1 a 6 casillas, niveles 1-2), nuevas filas que suben desde abajo.
import { Elem, ELEMS } from './data.js';
import { Rng, clamp } from './util.js';

export const W = 7;
export const H = 12;
export const DANGER_LIMIT = 8;

export interface Gem { kind: 'g'; e: Elem; frozen: number; pop: number; ay: number; ax: number; seed?: boolean; vineT?: number }
export interface Block {
  kind: 'b'; id: number; x: number; y: number; w: number; h?: number; lvl: number;
  cover?: Elem; element?: Elem; only?: Elem; immune?: Elem; breakBelow?: Elem; convertOnBreak?: Elem; burnDark?: boolean; protectT?: number; freezeAfter?: number; manaOwner?: number; manaTickIn?: number; manaDrainOwner?: number; multiplyOnLand?: true; multiplyAt?: number; multiplyUntil?: number; multiplyEvery?: 0.5; towerIn?: number; towerMembers?: number[]; buried?: 'forming' | 'falling' | 'fixed'; brush?: true; candyT?: number; ay: number; flash: number;
}
export type Cell = Gem | Block | null;
export interface BlockSpec { w: number; h?: number; lvl?: number; cover?: Elem; element?: Elem; only?: Elem; immune?: Elem; breakBelow?: Elem; convertOnBreak?: Elem; burnDark?: boolean; protectT?: number; freezeAfter?: number; manaOwner?: number; manaTickIn?: number; manaDrainOwner?: number; multiplyStart?: true | 'land'; multiplyOnLand?: true; multiplyAt?: number; multiplyUntil?: number; multiplyEvery?: 0.5; towerIn?: number; buried?: 'forming' | 'falling'; brush?: true; x?: number; fixedX?: boolean; row?: Cell[]; attackRow?: boolean; bottomRow?: boolean }
export interface PowerSource { heroId: string; idx: number }
export interface Pending { at: number; spec: BlockSpec; power?: PowerSource; beneficial?: boolean; common?: boolean }
interface IncomingGroup { specs: BlockSpec[]; recorded: boolean; common: boolean }

const STEP = 0.055;      // segundos por paso de gravedad
const POP_TIME = 0.24;   // duración de la animación de eliminación
const COMBO_QUIET = 0.6; // silencio necesario para cerrar un combo

let blockSeq = 1;

export class Board {
  grid: Cell[] = new Array(W * H).fill(null);
  nextRow: Gem[] = [];
  rise = 0;                 // progreso de la fila que sube (0-1)
  time = 0;
  pending: Pending[] = [];
  lastIn: BlockSpec[] = [];     // último ataque recibido (para devolverlo)
  lastCommonIn: BlockSpec[] = [];
  lastInAt = 0;
  // combos
  comboAcc = 0; chain = 0; quiet = 0; comboElems: Record<string, number> = {};
  score = 0; comboCount = 0; bestCombo = 0;
  mana = 0;
  // estados temporales (segundos restantes)
  frozenT = 0; blindT = 0; blindF = 1; shieldT = 0; reflectT = 0; noRiseT = 0; riseRushT = 0; clarityT = 0; manaDrainT = 0; manaTradeT = 0; tripleManaCostT = 0; manaSurgeT = 0; danoJumpsT = 0; silenceT = 0;
  echoT = 0; autoUnlT = 0; manaXT = 0; darkComboT = 0; comboLockT = 0; blockManaT = 0; comboManaT = 0; comboShieldT = 0; evasionT = 0; colLockT = 0; colLockFrom = 0; colLockTo = 2; dbl = false;
  waterCombo = false;
  dangerT = 0; lost = false;
  elapsed = 0;
  swapCount = 0;

  // callbacks (los fija Battle)
  onCombo: (size: number, chain: number, top: Elem, elements: Readonly<Partial<Record<Elem, number>>>) => void = () => {};
  onClear: (n: number, e: Elem) => void = () => {};
  onLose: () => void = () => {};
  onEvent: (type: string, data?: any) => void = () => {};
  onEchoCombo: () => void = () => {};
  canGrantBlockMana: (owner: number) => boolean = () => false;
  onBlockMana: (owner: number, ticks: number) => void = () => {};

  private fallAcc = 0;
  private fallingBlocks = new Set<Block>();
  private lastLandedBlock: Block | null = null;
  private incomingGroups = new WeakMap<Pending, IncomingGroup>();
  private lastIncomingGroup: IncomingGroup | null = null;
  private lastCommonGroup: IncomingGroup | null = null;
  private spawnPlaced = false;

  constructor(public rng: Rng) { this.fill(); }

  // ---------- helpers ----------
  idx(x: number, y: number): number { return y * W + x; }
  at(x: number, y: number): Cell { return x < 0 || x >= W || y < 0 || y >= H ? null : this.grid[y * W + x]; }
  randElem(): Elem { return ELEMS[this.rng.int(5)]; }
  newGem(e?: Elem): Gem { return { kind: 'g', e: e ?? this.randElem(), frozen: 0, pop: 0, ay: 0, ax: 0 }; }
  supported(x: number, y: number): boolean { return y === H - 1 || this.grid[(y + 1) * W + x] !== null; }

  /** Genera una fila sin combos regalados respecto a las dos filas que tendrá encima (a1 la más cercana). */
  private genRow(a1: Cell[] | null, a2: Cell[] | null): Gem[] {
    const row: Gem[] = [];
    for (let x = 0; x < W; x++) {
      let e: Elem; let guard = 0;
      do {
        e = this.randElem(); guard++;
        const l1 = row[x - 1], l2 = row[x - 2];
        if (l1 && l2 && l1.e === e && l2.e === e) continue;
        const u1 = a1 && a1[x], u2 = a2 && a2[x];
        if (u1 && u2 && u1.kind === 'g' && u2.kind === 'g' && u1.e === e && u2.e === e) continue;
        const ul = a1 && a1[x - 1];
        if (l1 && u1?.kind === 'g' && ul?.kind === 'g' && l1.e === e && u1.e === e && ul.e === e) continue;
        break;
      } while (guard < 14);
      row.push(this.newGem(e!));
    }
    return row;
  }

  fill(): void {
    this.grid.fill(null);
    for (let y = H - 4; y < H; y++) {
      const a1: Cell[] | null = y === H - 4 ? null : this.grid.slice((y - 1) * W, y * W);
      const a2: Cell[] | null = y >= H - 2 ? this.grid.slice((y - 2) * W, (y - 1) * W) : null;
      const row = this.genRow(a1, a2);
      for (let x = 0; x < W; x++) this.grid[this.idx(x, y)] = row[x];
    }
    // retira combos iniciales
    for (let k = 0; k < 8; k++) {
      const m = this.findMatches();
      if (m.size === 0) break;
      for (const i of m) (this.grid[i] as Gem).e = this.randElem();
    }
    this.nextRow = this.genRow(this.grid.slice((H - 1) * W, H * W), this.grid.slice((H - 2) * W, (H - 1) * W));
  }

  // ---------- entrada ----------
  canSwap(x: number, y: number, dx: number, dy: number): boolean {
    if (this.lost || this.frozenT > 0) return false;
    const x2 = x + dx, y2 = y + dy;
    if (x < 0 || x >= W || y < 0 || y >= H || x2 < 0 || x2 >= W || y2 < 0 || y2 >= H) return false;
    if (this.colLockT > 0 && ((x >= this.colLockFrom && x <= this.colLockTo) || (x2 >= this.colLockFrom && x2 <= this.colLockTo))) return false;
    const a = this.grid[this.idx(x, y)], b = this.grid[this.idx(x2, y2)];
    if (!a && !b) return false;
    if ((a && a.kind === 'b') || (b && b.kind === 'b')) return false;
    if ((a && this.nearCandy(x, y)) || (b && this.nearCandy(x2, y2))) return false;
    if ((a && (a.frozen > 0 || a.pop > 0 || (a.vineT ?? 0) > 0)) ||
        (b && (b.frozen > 0 || b.pop > 0 || (b.vineT ?? 0) > 0))) return false;
    if (dy !== 0 && (!a || !b)) return false; // verticalmente solo entre fichas
    return true;
  }

  private nearCandy(x: number, y: number): boolean {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const cell = this.at(x + dx, y + dy);
      if (cell?.kind === 'b' && (cell.candyT ?? 0) > 0) return true;
    }
    return false;
  }

  swap(x: number, y: number, dx: number, dy: number): boolean {
    if (!this.canSwap(x, y, dx, dy)) return false;
    const i = this.idx(x, y), j = this.idx(x + dx, y + dy);
    const a = this.grid[i] as Gem | null, b = this.grid[j] as Gem | null;
    this.grid[i] = b; this.grid[j] = a;
    if (a) a.ax += -dx; if (a) a.ay += -dy;
    if (b) b.ax += dx; if (b) b.ay += dy;
    this.swapCount++;
    this.growBrushes();
    this.onEvent('swap');
    return true;
  }

  slide(x: number, y: number, targetX: number): number {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(targetX) ||
        x < 0 || x >= W || y < 0 || y >= H || targetX < 0 || targetX >= W) return x;
    const gem = this.at(x, y);
    if (!gem || gem.kind !== 'g' || !this.supported(x, y)) return x;
    const start = x, dir = Math.sign(targetX - x);
    while (x !== targetX) {
      const next = x + dir;
      if (this.at(next, y) || !this.canSwap(x, y, dir, 0)) break;
      this.grid[this.idx(x, y)] = null;
      this.grid[this.idx(next, y)] = gem;
      gem.ax = 0;
      x = next;
      if (!this.supported(x, y)) break;
    }
    if (x !== start) {
      this.swapCount++;
      this.growBrushes();
      this.onEvent('swap');
    }
    return x;
  }

  // ---------- coincidencias ----------
  findMatches(): Set<number> {
    const out = new Set<number>();
    const ok = (x: number, y: number): Gem | null => {
      const c = this.grid[y * W + x];
      return c && c.kind === 'g' && c.pop <= 0 && (c.vineT ?? 0) <= 0 && this.supported(x, y) ? c : null;
    };
    for (let y = 0; y < H; y++) {
      let run: number[] = []; let e: Elem | null = null;
      for (let x = 0; x <= W; x++) {
        const g = x < W ? ok(x, y) : null;
        if (g && g.e === e) run.push(x);
        else {
          if (run.length >= 3) for (const rx of run) out.add(y * W + rx);
          run = g ? [x] : []; e = g ? g.e : null;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      let run: number[] = []; let e: Elem | null = null;
      for (let y = 0; y <= H; y++) {
        const g = y < H ? ok(x, y) : null;
        if (g && g.e === e) run.push(y);
        else {
          if (run.length >= 3) for (const ry of run) out.add(ry * W + x);
          run = g ? [y] : []; e = g ? g.e : null;
        }
      }
    }
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
      const a = ok(x, y), b = ok(x + 1, y), c = ok(x, y + 1), d = ok(x + 1, y + 1);
      if (a && b && c && d && a.e === b.e && a.e === c.e && a.e === d.e) {
        out.add(this.idx(x, y)); out.add(this.idx(x + 1, y));
        out.add(this.idx(x, y + 1)); out.add(this.idx(x + 1, y + 1));
      }
    }
    return out;
  }

  // ---------- bloques ----------
  blocks(includeCandy = false): Block[] {
    const seen = new Set<Block>();
    for (const c of this.grid) if (c && c.kind === 'b' && (includeCandy || (c.candyT ?? 0) <= 0)) seen.add(c);
    return [...seen];
  }

  /** Coloca un bloque de ataque en la fila superior si hay sitio. */
  spawn(spec: BlockSpec): boolean {
    if ((spec.manaOwner === undefined) !== (spec.manaTickIn === undefined)) throw new Error('Bloque de maná incompleto');
    if (spec.h !== undefined && (!Number.isInteger(spec.h) || spec.h < 1 || spec.h > H || (spec.h > 1 && spec.w !== 1))) {
      throw new Error('Altura de bloqueo inválida');
    }
    if ((spec.buried !== undefined && spec.buried !== 'forming' && spec.buried !== 'falling') ||
        (spec.brush !== undefined && spec.brush !== true) ||
        ((spec.buried !== undefined || spec.brush) && spec.w !== 1) ||
        (spec.buried !== undefined && spec.brush)) throw new Error('Bloque enterrado o mata inválida');
    if ((spec.multiplyAt === undefined) !== (spec.multiplyUntil === undefined) ||
        (spec.multiplyStart !== undefined && spec.multiplyStart !== true && spec.multiplyStart !== 'land') ||
        (spec.multiplyOnLand !== undefined && spec.multiplyOnLand !== true) ||
        (spec.multiplyStart !== undefined && (spec.multiplyOnLand !== undefined || spec.multiplyAt !== undefined)) ||
        (spec.multiplyOnLand !== undefined && spec.multiplyAt !== undefined) ||
        (spec.multiplyEvery !== undefined && (spec.multiplyEvery !== 0.5 || spec.multiplyAt === undefined)) ||
        ((spec.multiplyStart || spec.multiplyOnLand || spec.multiplyAt !== undefined) && spec.w !== 1) ||
        (spec.multiplyAt !== undefined && spec.multiplyUntil !== undefined &&
          (!Number.isFinite(spec.multiplyAt) || !Number.isFinite(spec.multiplyUntil) ||
           spec.multiplyAt < 0 || spec.multiplyAt > spec.multiplyUntil || spec.multiplyUntil - spec.multiplyAt > 2 + 1e-9))) {
      throw new Error('Bloque multiplicador inválido');
    }
    if (spec.towerIn !== undefined && (spec.w !== 1 || !Number.isFinite(spec.towerIn) ||
        spec.towerIn <= 0 || spec.towerIn > 1)) throw new Error('Bloque ascendente inválido');
    this.spawnPlaced = false;
    if (spec.bottomRow) {
      if (this.autoUnlT > 0) { this.onEvent('neutralized'); return true; }
      if (this.grid.slice(0, W).some(cell => cell !== null)) return false;
      for (const b of this.blocks()) if (b.y === H - 1) this.removeBlock(b);
      this.shiftUp();
      for (let x = 0; x < W; x++) {
        this.grid[this.idx(x, H - 1)] = { kind: 'b', id: blockSeq++, x, y: H - 1, w: 1, lvl: spec.lvl ?? 1,
          cover: spec.cover, element: spec.element, only: spec.only, immune: spec.immune, ay: 0, flash: 0.3 };
      }
      this.onEvent('blockIn');
      this.spawnPlaced = true;
      return true;
    }
    if (spec.row) {
      const row = spec.attackRow && this.autoUnlT > 0
        ? spec.row.map(cell => cell?.kind === 'b' ? (cell.lvl <= 1 ? null : { ...cell, lvl: cell.lvl - 1 }) : cell)
        : spec.row;
      if (!row.some(Boolean)) { this.onEvent('neutralized'); return true; }
      if (row.some((cell, x) => cell && this.grid[this.idx(x, 0)])) return false;
      const blocks = new Map<number, Block>();
      row.forEach((cell, x) => {
        if (!cell) return;
        if (cell.kind === 'g') this.grid[this.idx(x, 0)] = { ...cell, ay: -1, ax: 0 };
        else {
          let block = blocks.get(cell.id);
          if (!block) {
            block = { ...cell, id: blockSeq++, y: 0, ay: -1 };
            this.syncMultiplication(block);
            if (block.towerIn !== undefined) block.towerMembers = [];
            if (block.buried === 'fixed') block.buried = 'falling';
            blocks.set(cell.id, block);
            this.fallingBlocks.add(block);
          }
          this.grid[this.idx(x, 0)] = block;
        }
      });
      this.onEvent('blockIn');
      this.spawnPlaced = true;
      return true;
    }
    const w = clamp(spec.w, 1, W), h = spec.h ?? 1;
    let lvl = spec.lvl ?? 1;
    if (this.autoUnlT > 0 && !(spec.protectT && spec.protectT > 0)) { lvl -= 1; if (lvl <= 0) { this.onEvent('neutralized'); return true; } }
    const free = (x: number) => x >= 0 && x + w <= W &&
      Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, k) => this.grid[this.idx(x + k, y)] === null).every(Boolean)).every(Boolean);
    let x = spec.x !== undefined ? clamp(spec.x, 0, W - w) : -1;
    if (spec.fixedX && (x < 0 || !free(x))) return false;
    if (x < 0 || !free(x)) {
      const options: number[] = [];
      for (let k = 0; k + w <= W; k++) if (free(k)) options.push(k);
      if (!options.length) return false;
      x = this.rng.pick(options);
    }
    const b: Block = { kind: 'b', id: blockSeq++, x, y: 0, w, ...(h > 1 ? { h } : {}), lvl, cover: spec.cover, element: spec.element, only: spec.only, immune: spec.immune, ay: -1, flash: 0.3,
      ...(spec.protectT !== undefined ? { protectT: spec.protectT } : {}),
      ...(spec.freezeAfter !== undefined ? { freezeAfter: spec.freezeAfter } : {}),
      ...(spec.manaOwner !== undefined ? { manaOwner: spec.manaOwner, manaTickIn: spec.manaTickIn } : {}),
      ...(spec.manaDrainOwner !== undefined ? { manaDrainOwner: spec.manaDrainOwner } : {}),
      ...(spec.multiplyStart === 'land' || spec.multiplyOnLand ? { multiplyOnLand: true as const } :
        spec.multiplyStart === true ? { multiplyAt: this.time + 1, multiplyUntil: this.time + 3 } :
        spec.multiplyAt !== undefined ? { multiplyAt: spec.multiplyAt, multiplyUntil: spec.multiplyUntil, multiplyEvery: spec.multiplyEvery } : {}),
      ...(spec.towerIn !== undefined ? { towerIn: spec.towerIn, towerMembers: [] } : {}),
      ...(spec.buried !== undefined ? { buried: spec.buried } : {}),
      ...(spec.brush ? { brush: true as const } : {}),
      ...(spec.breakBelow !== undefined ? { breakBelow: spec.breakBelow } : {}),
      ...(spec.convertOnBreak !== undefined ? { convertOnBreak: spec.convertOnBreak } : {}),
      ...(spec.burnDark !== undefined ? { burnDark: spec.burnDark } : {}) };
    this.syncMultiplication(b);
    for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) this.grid[this.idx(x + k, y)] = b;
    this.fallingBlocks.add(b);
    this.onEvent('blockIn', b);
    this.spawnPlaced = true;
    return true;
  }

  trackIncoming(pending: Pending[]): void {
    const group: IncomingGroup = { specs: [], recorded: false, common: pending.length > 0 && pending.every(item => item.common === true) };
    for (const item of pending) this.incomingGroups.set(item, group);
  }

  private gemToBlock(x: number, y: number, element: Elem): void {
    const cell = this.at(x, y);
    if (!cell || cell.kind !== 'g' || cell.pop > 0) return;
    const ids = new Set(this.blocks(true).map(block => block.id));
    while (ids.has(blockSeq)) blockSeq++;
    this.grid[this.idx(x, y)] = { kind: 'b', id: blockSeq++, x, y, w: 1, lvl: 1, element, ay: 0, flash: 0.4 };
  }

  private growBrushes(): void {
    const buried = this.blocks().filter(block => block.buried === 'fixed');
    const ids = new Set(this.blocks(true).map(block => block.id));
    for (const block of buried) {
      const empty: { x: number; y: number }[] = [];
      for (let y = block.y + 1; y < H; y++) for (let x = 0; x < W; x++) {
        if (this.at(x, y) === null) empty.push({ x, y });
      }
      if (!empty.length) continue;
      const { x, y } = this.rng.pick(empty);
      while (ids.has(blockSeq)) blockSeq++;
      const brush: Block = { kind: 'b', id: blockSeq++, x, y, w: 1, lvl: 3, element: 'naturaleza', brush: true, ay: 0, flash: 0.4 };
      ids.add(brush.id);
      this.grid[this.idx(x, y)] = brush;
      this.fallingBlocks.add(brush);
    }
  }

  private syncMultiplication(block: Block): void {
    if (block.multiplyAt === undefined || block.multiplyUntil === undefined) return;
    while (block.multiplyAt <= this.time + 1e-9) block.multiplyAt += block.multiplyEvery ?? 1;
    if (block.multiplyAt > block.multiplyUntil + 1e-9) {
      delete block.multiplyAt; delete block.multiplyUntil; delete block.multiplyEvery;
    }
  }

  private multiplyBlocks(): void {
    while (true) {
      const active = this.blocks().filter(block => block.multiplyAt !== undefined && block.multiplyUntil !== undefined &&
        block.multiplyAt <= this.time + 1e-9);
      if (!active.length) return;
      const at = Math.min(...active.map(block => block.multiplyAt!));
      const ready = active.filter(block => block.multiplyAt! <= at + 1e-9);
      const ids = new Set(this.blocks(true).map(block => block.id));
      for (const block of ready) {
        const next = block.multiplyAt! + (block.multiplyEvery ?? 1);
        if (next > block.multiplyUntil! + 1e-9) { delete block.multiplyAt; delete block.multiplyUntil; delete block.multiplyEvery; }
        else block.multiplyAt = next;
        const options: { x: number; y: number }[] = [];
        for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
          const x = block.x + dx, y = block.y + dy;
          if (x < 0 || x >= W || y < 0 || y >= H) continue;
          const cell = this.at(x, y);
          if (cell === null || (cell.kind === 'g' && cell.pop <= 0)) options.push({ x, y });
        }

        if (!options.length) continue;
        const { x, y } = this.rng.pick(options);
        while (ids.has(blockSeq)) blockSeq++;
        const copy: Block = { ...block, id: blockSeq++, x, y, ay: 0, flash: 0.4 };
        if (copy.towerIn !== undefined) copy.towerMembers = [];
        ids.add(copy.id);
        this.grid[this.idx(x, y)] = copy;
        this.fallingBlocks.add(copy);
      }
    }
  }

  private growTowers(dt: number): void {
    let remaining = dt;
    while (remaining > 1e-9) {
      const active = this.blocks().filter(block => block.towerIn !== undefined);
      if (!active.length) return;
      const step = Math.min(remaining, ...active.map(block => block.towerIn!));
      for (const block of active) block.towerIn! -= step;
      remaining -= step;
      const ready = active.filter(block => block.towerIn! <= 1e-9);
      if (!ready.length) return;
      const ids = new Set(this.blocks(true).map(block => block.id));
      for (const block of ready) {
        block.towerIn = 1;
        const members = (block.towerMembers ?? []).filter(id => ids.has(id));
        block.towerMembers = members;
        for (let y = block.y - 1; y >= 0; y--) {
          const cell = this.at(block.x, y);
          if (cell?.kind === 'b') {
            if (members.includes(cell.id)) continue;
            if ((cell.candyT ?? 0) > 0) break;
            cell.lvl++; cell.flash = 0.4;
            members.push(cell.id);
          } else if (cell === null || cell.pop <= 0) {
            while (ids.has(blockSeq)) blockSeq++;
            const copy: Block = { kind: 'b', id: blockSeq++, x: block.x, y, w: 1, lvl: 1, element: block.element, ay: 0, flash: 0.4 };
            ids.add(copy.id);
            members.push(copy.id);
            this.grid[this.idx(copy.x, y)] = copy;
            this.fallingBlocks.add(copy);
          }
          break;
        }
      }
    }
  }

  private burnDarkNeighbors(): void {
    for (const block of this.blocks()) {
      if (!block.burnDark) continue;
      const positions: number[][] = [];
      for (let y = block.y; y < block.y + (block.h ?? 1); y++) positions.push([block.x - 1, y], [block.x + block.w, y]);
      for (let x = block.x; x < block.x + block.w; x++) positions.push([x, block.y - 1], [x, block.y + (block.h ?? 1)]);
      for (const [x, y] of positions) {
        const cell = this.at(x, y);
        if (cell?.kind === 'g' && cell.e === 'oscuridad' && cell.pop <= 0) this.gemToBlock(x, y, 'fuego');
      }
    }
  }

  private blockToGems(b: Block, previous: Block, to?: Elem): void {
    for (let dy = 0; dy < (b.h ?? 1); dy++) for (let k = 0; k < b.w; k++) {
      if (b.brush) this.grid[this.idx(b.x + k, b.y + dy)] = null;
      else {
        const g = this.newGem(to); g.ay = 0; g.pop = 0;
        this.grid[this.idx(b.x + k, b.y + dy)] = g;
      }
    }
    if (b.breakBelow && b.y + (b.h ?? 1) < H) for (let k = 0; k < b.w; k++) {
      this.gemToBlock(b.x + k, b.y + (b.h ?? 1), b.breakBelow);
    }
    if (b.convertOnBreak) {
      const count = 1 + this.rng.int(2);
      const gems = this.rng.shuffle(this.gems().filter(({ g }) => g.pop <= 0));
      for (const { x, y } of gems.slice(0, count)) this.gemToBlock(x, y, b.convertOnBreak);
    }
    this.onEvent('blockFree', previous);
  }

  /** Quita niveles a un bloque. byElem: elemento de la combinación (respeta only/immune). */
  unlock(b: Block, levels = 1, byElem?: Elem, full = false, to?: Elem): boolean {
    if ((b.candyT ?? 0) > 0) return false;
    if ((b.protectT ?? 0) > 0) return false;
    if (byElem) {
      if (this.comboLockT > 0 && b.lvl <= 1) return false;
      if (b.immune === byElem) return false;
      if (b.only && b.only !== byElem) return false;
    }
    const previous = { ...b };
    b.lvl -= full ? b.lvl : levels; b.flash = 0.25;
    if (b.lvl <= 0) { this.blockToGems(b, previous, to); return true; }
    if (b.lvl === 1) b.cover = b.only ? b.cover : undefined;
    return true;
  }

  removeBlock(b: Block): void {
    if ((b.candyT ?? 0) > 0) return;
    for (let dy = 0; dy < (b.h ?? 1); dy++) for (let k = 0; k < b.w; k++) this.grid[this.idx(b.x + k, b.y + dy)] = null;
  }

  lastLanded(): Block | null {
    const b = this.lastLandedBlock;
    return b && (b.candyT ?? 0) <= 0 && this.at(b.x, b.y) === b && !this.fallingBlocks.has(b) ? b : null;
  }

  // ---------- utilidades para poderes ----------
  gems(): { g: Gem; x: number; y: number }[] {
    const r: { g: Gem; x: number; y: number }[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = this.grid[y * W + x]; if (c && c.kind === 'g' && c.pop <= 0) r.push({ g: c, x, y }); }
    return r;
  }
  elemCounts(): Record<Elem, number> {
    const c: Record<Elem, number> = { luz: 0, fuego: 0, agua: 0, naturaleza: 0, oscuridad: 0 };
    for (const { g } of this.gems()) c[g.e]++;
    return c;
  }
  topRow(): number { // fila más alta ocupada (0 = tope). Devuelve altura de la pila (0-H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.grid[y * W + x]) return H - y;
    return 0;
  }
  isInDanger(): boolean { return this.noRiseT <= 0 && this.rowOccupied(0, true); }
  shuffleGems(): void {
    const gs = this.gems().filter(o => o.g.frozen <= 0);
    const els = this.rng.shuffle(gs.map(o => o.g.e));
    gs.forEach((o, i) => { o.g.e = els[i]; o.g.ay = -0.4; });
  }

  // ---------- bucle ----------
  private popping(): boolean { return this.grid.some(c => c && c.kind === 'g' && c.pop > 0); }

  riseSpeed(): number { // filas por segundo; sube con el tiempo (más tensión al final)
    const t = clamp(this.elapsed / 300, 0, 1);
    const interval = 8.5 - 4.5 * t;
    return 1 / interval;
  }

  update(dt: number): void {
    if (this.lost) return;
    const previousTime = this.time, evasionUntil = previousTime + this.evasionT, comboShieldUntil = previousTime + this.comboShieldT;
    const clarityUntil = previousTime + this.clarityT;
    const stoppedTime = Math.min(dt, this.noRiseT);
    const rushedTime = Math.max(0, Math.min(dt, this.riseRushT) - stoppedTime);
    this.time += dt; this.elapsed += dt;
    for (const k of ['frozenT', 'blindT', 'shieldT', 'reflectT', 'noRiseT', 'riseRushT', 'clarityT', 'manaDrainT', 'manaTradeT', 'tripleManaCostT', 'manaSurgeT', 'danoJumpsT', 'silenceT', 'echoT', 'autoUnlT', 'manaXT', 'darkComboT', 'comboLockT', 'blockManaT', 'comboManaT', 'comboShieldT', 'evasionT', 'colLockT'] as const) {
      if (this[k] > 0) {
        const remaining = this[k] - dt;
        this[k] = remaining > 1e-9 ? remaining : 0;
      }
    }
    // animaciones y temporizadores de celdas
    const seen = new Set<Block>(), freezeReady: Block[] = [];
    for (let i = 0; i < this.grid.length; i++) {
      const c = this.grid[i]; if (!c) continue;
      if (c.kind === 'g') {
        if (c.frozen > 0) c.frozen = Math.max(0, c.frozen - dt);
        if (c.vineT !== undefined && c.vineT > 0) c.vineT = Math.max(0, c.vineT - dt);
        if (c.pop > 0) { c.pop -= dt; if (c.pop <= 0) { this.grid[i] = null; } }
        c.ay = this.decay(c.ay, dt * 18); c.ax = this.decay(c.ax, dt * 14);
      } else if (!seen.has(c)) {
        seen.add(c); c.ay = this.decay(c.ay, dt * 18); if (c.flash > 0) c.flash -= dt;
        if (c.candyT !== undefined) {
          const remaining = c.candyT - dt;
          if (remaining > 1e-9) c.candyT = remaining;
          else delete c.candyT;
        }
        if (c.protectT !== undefined && c.protectT > 0) c.protectT = Math.max(0, c.protectT - dt);
        if (c.freezeAfter !== undefined && c.freezeAfter > 0) {
          const freezeAt = previousTime + c.freezeAfter;
          const remaining = c.freezeAfter - dt;
          c.freezeAfter = remaining > 1e-9 ? remaining : 0;
          if (c.freezeAfter === 0 && freezeAt + 1e-9 >= clarityUntil) freezeReady.push(c);
        }
        if ((c.manaOwner === undefined) !== (c.manaTickIn === undefined)) throw new Error('Bloque de maná incompleto');
        if (c.manaOwner !== undefined && c.manaTickIn !== undefined && this.canGrantBlockMana(c.manaOwner)) {
          const remaining = c.manaTickIn - dt;
          if (remaining > 1e-9) c.manaTickIn = remaining;
          else {
            const ticks = 1 + Math.floor(Math.max(0, -remaining + 1e-9) / 5);
            c.manaTickIn = clamp(remaining + 5 * ticks, 0, 5);
            this.onBlockMana(c.manaOwner, ticks);
          }
        }
      }
    }
    for (const block of freezeReady) {
      const candidates: Gem[] = [];
      for (let dy = -1; dy <= (block.h ?? 1); dy++) for (let dx = -1; dx <= block.w; dx++) {
        if (dy >= 0 && dy < (block.h ?? 1) && dx >= 0 && dx < block.w) continue;
        const cell = this.at(block.x + dx, block.y + dy);
        if (cell?.kind === 'g' && cell.pop <= 0) candidates.push(cell);
      }
      if (candidates.length) {
        const gem = this.rng.pick(candidates);
        gem.frozen = Math.max(gem.frozen, 3);
      }
    }
    this.multiplyBlocks();
    this.growTowers(dt);
    // gravedad por pasos
    this.burnDarkNeighbors();
    this.fallAcc += dt;
    let moved = false;
    while (this.fallAcc >= STEP) {
      this.fallAcc -= STEP; moved = this.gravity(this.time - this.fallAcc) || moved;
      this.burnDarkNeighbors();
    }
    this.multiplyBlocks();
    // coincidencias
    const m = this.findMatches();
    if (m.size > 0) this.resolveMatches(m);
    else if (this.comboAcc > 0 && !this.popping() && !moved) {
      this.quiet += dt;
      if (this.quiet >= COMBO_QUIET) this.closeCombo();
    }
    // ataques pendientes
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (this.time < p.at) continue;
      if (!p.beneficial && (Math.max(previousTime, p.at) < evasionUntil ||
          (p.common && Math.max(previousTime, p.at) + 1e-9 < comboShieldUntil))) {
        this.pending.splice(i, 1);
        this.onEvent('neutralized');
      } else if (this.spawn(p.spec)) {
        this.pending.splice(i, 1);
        const group = this.spawnPlaced ? this.incomingGroups.get(p) : undefined;
        if (group) {
          group.specs.push({ ...p.spec });
          if (!group.recorded) {
            group.recorded = true; this.lastIncomingGroup = group;
            if (group.common) this.lastCommonGroup = group;
          }
          if (this.lastIncomingGroup === group) { this.lastIn = group.specs.slice(); this.lastInAt = this.time; }
          if (this.lastCommonGroup === group) this.lastCommonIn = group.specs.slice();
        }
      }
    }
    // ascenso de la fila nueva
    const blocked = this.noRiseT > 0 || this.popping() || this.comboAcc > 0;
    if (!blocked) this.rise += (dt - stoppedTime + rushedTime) * this.riseSpeed();
    if (this.rise >= 1) {
      if (this.rowOccupied(0)) this.rise = 0.999; else this.pushRow();
    }
    this.burnDarkNeighbors();
    // peligro / derrota
    const danger = this.isInDanger();
    this.dangerT = danger ? this.dangerT + dt : Math.max(0, this.dangerT - dt * 2);
    if (this.dangerT + 1e-9 >= DANGER_LIMIT) { this.lost = true; this.onLose(); }
  }

  private decay(v: number, d: number): number { return v > 0 ? Math.max(0, v - d) : Math.min(0, v + d); }

  private rowOccupied(y: number, settledOnly = false): boolean {
    for (let x = 0; x < W; x++) {
      const c = this.grid[this.idx(x, y)];
      if (c && !(c.kind === 'g' && c.pop > 0)) {
        const supported = c.kind === 'b'
          ? c.buried === 'fixed' || c.y + (c.h ?? 1) >= H ||
            Array.from({ length: c.w }, (_, k) => this.at(c.x + k, c.y + (c.h ?? 1))).some(Boolean)
          : this.supported(x, y);
        if (!settledOnly || supported) return true;
      }
    }
    return false;
  }

  private gravity(stepTime: number): boolean {
    let moved = false;
    const doneBlocks = new Set<Block>();
    for (let y = H - 2; y >= 0; y--) {
      for (let x = 0; x < W; x++) {
        const c = this.grid[this.idx(x, y)];
        if (!c) continue;
        if (c.kind === 'g') {
          if ((c.vineT ?? 0) <= 0 && !this.nearCandy(x, y) && this.grid[this.idx(x, y + 1)] === null) {
            this.grid[this.idx(x, y + 1)] = c; this.grid[this.idx(x, y)] = null; c.ay -= 1; moved = true;
          }
        } else if (!doneBlocks.has(c)) {
          doneBlocks.add(c);
          if (c.buried === 'fixed') continue;
          const h = c.h ?? 1, bottom = c.y + h - 1;
          let free = bottom < H - 1;
          for (let k = 0; free && k < c.w; k++) if (this.grid[this.idx(c.x + k, bottom + 1)] !== null) free = false;
          if (free) {
            for (let dy = h - 1; dy >= 0; dy--) for (let k = 0; k < c.w; k++) {
              this.grid[this.idx(c.x + k, c.y + dy + 1)] = c; this.grid[this.idx(c.x + k, c.y + dy)] = null;
            }
            c.y++; c.ay -= 1; moved = true; this.fallingBlocks.add(c);
          }
        }
      }
    }
    for (const b of this.fallingBlocks) {
      if (this.at(b.x, b.y) !== b) { this.fallingBlocks.delete(b); continue; }
      if (b.y + (b.h ?? 1) >= H || Array.from({ length: b.w }, (_, k) => this.at(b.x + k, b.y + (b.h ?? 1))).some(Boolean)) {
        this.fallingBlocks.delete(b);
        this.lastLandedBlock = b;
        if (b.buried === 'forming' || b.buried === 'falling') {
          if (b.buried === 'forming') b.lvl++;
          b.buried = 'fixed';
        }
        if (b.multiplyOnLand) {
          delete b.multiplyOnLand;
          b.multiplyAt = stepTime + 1;
          b.multiplyUntil = stepTime + 3;
          b.multiplyEvery = 0.5;
        }
      }
    }
    return moved;
  }

  private resolveMatches(m: Set<number>): void {
    const touched = new Map<Block, Set<Elem>>();
    const elemCount: Record<string, number> = {};
    for (const i of m) {
      const g = this.grid[i] as Gem; g.pop = POP_TIME;
      elemCount[g.e] = (elemCount[g.e] || 0) + 1;
      const x = i % W, y = Math.floor(i / W);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let distance = 1; distance <= (this.danoJumpsT > 0 ? 2 : 1); distance++) {
          const n = this.at(x + dx * distance, y + dy * distance);
          if (n && n.kind === 'b') { if (!touched.has(n)) touched.set(n, new Set()); touched.get(n)!.add(g.e); }
        }
      }
    }
    if (touched.size) {
      const neighbors = new Map<Block, Set<Block>>();
      for (const b of this.blocks()) {
        const adjacent = new Set<Block>();
        const add = (x: number, y: number) => {
          const cell = this.at(x, y);
          if (cell && cell.kind === 'b' && cell !== b) adjacent.add(cell);
        };
        for (let y = b.y; y < b.y + (b.h ?? 1); y++) { add(b.x - 1, y); add(b.x + b.w, y); }
        for (let x = b.x; x < b.x + b.w; x++) { add(x, b.y - 1); add(x, b.y + (b.h ?? 1)); }
        neighbors.set(b, adjacent);
      }
      const queue: [Block, Elem][] = [];
      for (const [b, elements] of touched) for (const element of elements) queue.push([b, element]);
      const seen = new Map<Block, Set<Elem>>();
      const broken = new Set<Block>(), stopped = new Set<Block>();
      for (let i = 0; i < queue.length; i++) {
        const [b, element] = queue[i];
        if (!seen.has(b)) seen.set(b, new Set());
        const elements = seen.get(b)!;
        if (elements.has(element)) continue;
        elements.add(element);
        if (stopped.has(b) || b.immune === element || (b.only && b.only !== element)) continue;
        if (!broken.has(b)) {
          this.unlock(b, 1, element);
          if (b.lvl > 0) { stopped.add(b); continue; }
          broken.add(b);
        }
        for (const neighbor of neighbors.get(b)!) queue.push([neighbor, element]);
      }
    }
    this.comboAcc += m.size; this.chain++; this.quiet = 0;
    for (const k in elemCount) this.comboElems[k] = (this.comboElems[k] || 0) + elemCount[k];
    this.onEvent('match', { n: m.size, chain: this.chain });
    for (const k in elemCount) this.onClear(elemCount[k], k as Elem);
  }

  private closeCombo(): void {
    const size = this.comboAcc, chain = this.chain, elements = this.comboElems;
    let top: Elem = 'agua', best = -1;
    for (const k in this.comboElems) if (this.comboElems[k] > best) { best = this.comboElems[k]; top = k as Elem; }
    this.score += Math.round(size * 10 * (1 + 0.25 * (chain - 1)));
    this.comboCount++; this.bestCombo = Math.max(this.bestCombo, size);
    this.comboAcc = 0; this.chain = 0; this.quiet = 0; this.comboElems = {};
    this.onCombo(size, chain, top, elements);
    if (this.echoT > 0) this.onEchoCombo();
  }

  raiseRow(): boolean {
    if (this.lost || this.noRiseT > 0 || this.grid.slice(0, W).some(cell => cell !== null)) return false;
    this.rise = 1;
    this.pushRow();
    return true;
  }

  private shiftUp(): void {
    for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
      const c = this.grid[this.idx(x, y)];
      if (!c) continue;
      if (c.kind === 'g') { this.grid[this.idx(x, y - 1)] = c; this.grid[this.idx(x, y)] = null; }
      else if (c.x === x && c.y === y) { // mueve el bloque completo una vez
        for (let dy = 0; dy < (c.h ?? 1); dy++) for (let k = 0; k < c.w; k++) {
          this.grid[this.idx(c.x + k, y + dy - 1)] = c; this.grid[this.idx(c.x + k, y + dy)] = null;
        }
        c.y = y - 1;
      }
    }
  }

  private pushRow(): void {
    this.shiftUp();
    for (let x = 0; x < W; x++) this.grid[this.idx(x, H - 1)] = this.nextRow[x];
    this.nextRow = this.genRow(this.grid.slice((H - 1) * W, H * W), this.grid.slice((H - 2) * W, (H - 1) * W));
    this.rise = Math.max(0, this.rise - 1);
    this.onEvent('row');
  }

  /** Para la IA: puntúa un intercambio sin modificar el estado. */
  evalSwap(x: number, y: number, dx: number, dy: number): { gems: number; blocks: number; top: number } | null {
    if (!this.canSwap(x, y, dx, dy)) return null;
    const i = this.idx(x, y), j = this.idx(x + dx, y + dy);
    const a = this.grid[i], b = this.grid[j];
    this.grid[i] = b; this.grid[j] = a;
    const m = this.findMatches();
    let blocks = 0, top = 0;
    const bs = new Set<Block>();
    for (const k of m) {
      const kx = k % W, ky = Math.floor(k / W);
      top = Math.max(top, H - ky);
      for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = this.at(kx + ex, ky + ey); if (n && n.kind === 'b') bs.add(n); }
    }
    blocks = bs.size;
    this.grid[i] = a; this.grid[j] = b;
    return m.size ? { gems: m.size, blocks, top } : null;
  }
}
