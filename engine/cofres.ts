import { HEROES, HERO_BY_ID } from './data.js';
import { piezas } from './catalogo-tienda.js';
import type { EstadoPrueba } from './compras-prueba.js';

export type TreasureTier = 0 | 1 | 2 | 3 | 4;
export type CofreCard = { type: 'hero' | 'decor'; id: string };
export interface CofreResult { type: 'chest'; tier: TreasureTier; cards: CofreCard[] }

export const COFRES = [
  { tier: 0, name: 'Corona del Alba', level: 'Legendario', gems: 10000, heroes: 13, Aros: 3, Paisajes: 2, Muebles: 1, Personajes: 1 },
  { tier: 1, name: 'Corazón Carmesí', level: 'Épico', gems: 8000, heroes: 10, Aros: 2, Paisajes: 2, Muebles: 1, Personajes: 1 },
  { tier: 2, name: 'Marea Celeste', level: 'Raro', gems: 6000, heroes: 8, Aros: 2, Paisajes: 1, Muebles: 1, Personajes: 0 },
  { tier: 3, name: 'Brújula de Bronce', level: 'Especial', gems: 4000, heroes: 6, Aros: 1, Paisajes: 1, Muebles: 0, Personajes: 0 },
  { tier: 4, name: 'Bitácora del Puerto', level: 'Básico', gems: 2000, heroes: 4, Aros: 1, Paisajes: 0, Muebles: 0, Personajes: 0 },
] as const;

const categories = ['Aros', 'Paisajes', 'Muebles', 'Personajes'] as const;
const catalog = () => piezas.filter(piece => piece.coleccion.startsWith('Colección '));
export const totalCartasCofre = (tier: TreasureTier): number =>
  COFRES[tier].heroes + categories.reduce((total, category) => total + COFRES[tier][category], 0);

export const CHEST_ERRORS = {
  'server.error.chest.invalid': 'Cofre inválido.',
  'server.error.chest.gemsInsufficient': 'Gemas insuficientes.',
  'server.error.chest.inventoryInvalid': 'Inventario de cartas inválido.',
  'server.error.chest.catalogInsufficient': 'No hay suficientes cartas en el catálogo del cofre.',
  'server.error.chest.selectionInvalid': 'Selección de carta inválida.',
  'server.error.chest.inventoryFull': 'El inventario de cartas alcanzó su límite.',
} as const;
export class CofreError extends Error {
  readonly status = 400;
  constructor(readonly errorCode: keyof typeof CHEST_ERRORS) {
    super(CHEST_ERRORS[errorCode]);
  }
}

export function cartasPersonajesValidas(value: unknown): value is Record<string, number> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.entries(value).every(([id, count]) => Object.prototype.hasOwnProperty.call(HERO_BY_ID, id) &&
      typeof count === 'number' && Number.isSafeInteger(count) && count > 0);
}

export function cofreResultValido(value: unknown, tier: TreasureTier): value is CofreResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if (result.type !== 'chest' || result.tier !== tier || !Array.isArray(result.cards) ||
      result.cards.length !== totalCartasCofre(tier)) return false;
  const counts: Record<string, number> = { hero: 0, Aros: 0, Paisajes: 0, Muebles: 0, Personajes: 0 };
  const seen = new Set<string>(), available = catalog();
  for (const value of result.cards) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const card = value as Record<string, unknown>;
    if (typeof card.id !== 'string' || (card.type !== 'hero' && card.type !== 'decor')) return false;
    const key = `${card.type}:${card.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (card.type === 'hero') {
      if (!Object.prototype.hasOwnProperty.call(HERO_BY_ID, card.id)) return false;
      counts.hero++;
    } else {
      const piece = available.find(piece => piece.imagen === card.id);
      if (!piece) return false;
      counts[piece.categoria]++;
    }
  }
  return counts.hero === COFRES[tier].heroes && categories.every(category => counts[category] === COFRES[tier][category]);
}

export function comprarCofre(profile: {
  gems: number; cartasPersonajes?: Record<string, number>; decoracionPrueba: EstadoPrueba;
  owned?: Record<string, { lvl: number; xp: number; sk: number[]; cardProgress?: number; skillCardProgress?: number[] }>;
},
  tier: number, random: (limit: number) => number = limit => Math.floor(Math.random() * limit)): CofreResult {
  if (!Number.isInteger(tier) || tier < 0 || tier >= COFRES.length) throw new CofreError('server.error.chest.invalid');
  const chest = COFRES[tier];
  if (!Number.isSafeInteger(profile.gems) || profile.gems < chest.gems) throw new CofreError('server.error.chest.gemsInsufficient');
  if (profile.cartasPersonajes !== undefined && !cartasPersonajesValidas(profile.cartasPersonajes)) {
    throw new CofreError('server.error.chest.inventoryInvalid');
  }
  const cards: CofreCard[] = [];
  const pick = (pool: string[], count: number, type: CofreCard['type']) => {
    if (pool.length < count) throw new CofreError('server.error.chest.catalogInsufficient');
    for (let i = 0; i < count; i++) {
      const index = random(pool.length);
      if (!Number.isInteger(index) || index < 0 || index >= pool.length) throw new CofreError('server.error.chest.selectionInvalid');
      cards.push({ type, id: pool.splice(index, 1)[0] });
    }
  };
  const available = catalog();
  pick(HEROES.map(hero => hero.id), chest.heroes, 'hero');
  for (const category of categories) pick(available.filter(piece => piece.categoria === category).map(piece => piece.imagen), chest[category], 'decor');
  const counts = { ...profile.cartasPersonajes };
  for (const card of cards) {
    if (card.type !== 'hero') continue;
    if (profile.owned && !profile.owned[card.id]) {
      profile.owned[card.id] = { lvl: 1, xp: 0, sk: [0, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] };
      continue;
    }
    const count = (counts[card.id] ?? 0) + 1;
    if (!Number.isSafeInteger(count)) throw new CofreError('server.error.chest.inventoryFull');
    counts[card.id] = count;
  }
  profile.gems -= chest.gems;
  profile.cartasPersonajes = counts;
  profile.decoracionPrueba.piezas.push(...cards.filter(card => card.type === 'decor').map(card => card.id));
  return { type: 'chest', tier: chest.tier, cards };
}
