import { randomInt } from 'node:crypto';
import { comprarCofre } from '../build/cofres.js';
import { FIELDS, HEROES, HERO_BY_ID } from '../build/data.js';
import { actualizarObjetoPrueba, comprarPiezaPrueba, crearEstadoComprasPrueba, DecoracionError,
  quitarObjetoPrueba, usarPiezaPrueba } from '../build/compras-prueba.js';

const DAY = 86400000;
const MAX_HERO_LEVEL = 5;
const MAX_SKILL_LEVEL = 5;
const HERO_LEVEL_CARD_COSTS = [0, 5, 8, 15, 25];
const SKILL_CARD_COSTS = [2, 5, 10, 12, 15];
const TASK_GOALS = [1, 3, 5];
const TASK_REWARDS = [{ gold: 120, gems: 0 }, { gold: 150, gems: 1 }, { gold: 200, gems: 2 }];
const DEVELOPMENT_UNLOCK_ALL_HEROES = true;

function initialHero() {
  return { lvl: 1, xp: 0, sk: [0, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] };
}

export function unlockDevelopmentHeroes(profile) {
  if (!DEVELOPMENT_UNLOCK_ALL_HEROES) return false;
  let changed = false;
  for (const hero of HEROES) {
    if (!Object.hasOwn(profile.owned, hero.id)) {
      profile.owned[hero.id] = initialHero();
      changed = true;
    }
  }
  return changed;
}

export function rollTasks(profile, day) {
  if (profile.tasks.day !== day) profile.tasks = { day, prog: [0, 0, 0], claimed: [false, false, false] };
}

export function newAccountProfile(username) {
  const teams = [['eira', 'aodh'], [null, null], [null, null]];
  return {
    v: 1, name: username, photo: null, lvl: 1, xp: 0, gold: 300, gems: 10,
    wins: 0, losses: 0, draws: 0, bestCombo: 0,
    owned: Object.fromEntries(HEROES.filter(hero => DEVELOPMENT_UNLOCK_ALL_HEROES || hero.start).map(hero =>
      [hero.id, initialHero()])),
    team: teams[0], teams, activeTeam: 0, tutorialDone: false, sound: true,
    lastDaily: 0, lastSpin: 0, clan: 'Sin clan', difficulty: 1,
    tasks: { day: 0, prog: [0, 0, 0], claimed: [false, false, false] }, field: 0,
    decoracionPrueba: crearEstadoComprasPrueba(), cartasPersonajes: {},
  };
}

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function index(value, limit, label) {
  if (!Number.isInteger(value) || value < 0 || value >= limit) invalid(`${label} inválido`);
  return value;
}

export function normalizeAccountHeroProgress(profile) {
  for (const hero of Object.values(profile.owned)) {
    hero.lvl = Math.min(MAX_HERO_LEVEL, Math.max(1, hero.lvl));
    hero.xp = 0;
    hero.sk = hero.sk.map(level => Math.min(level, hero.lvl, MAX_SKILL_LEVEL));
    hero.cardProgress = hero.lvl >= MAX_HERO_LEVEL ? 0 :
      Math.min(hero.cardProgress ?? 0, HERO_LEVEL_CARD_COSTS[hero.lvl] - 1);
    hero.skillCardProgress = Array.from({ length: 3 }, (_, i) =>
      Math.min(hero.skillCardProgress?.[i] ?? 0, Math.max(0, SKILL_CARD_COSTS[hero.sk[i]] - 1)));
  }
  return profile;
}

function spendCharacterCard(profile, id) {
  const count = profile.cartasPersonajes?.[id] ?? 0;
  if (count < 1) invalid('No tienes cartas de este personaje');
  if (count === 1) delete profile.cartasPersonajes[id];
  else profile.cartasPersonajes[id] = count - 1;
}

export function applyAccountAction(profile, action, now = Date.now(), random = randomInt, developmentBalances = false) {
  if (!action || typeof action !== 'object' || Array.isArray(action) || typeof action.type !== 'string') {
    invalid('Acción de cuenta inválida');
  }
  switch (action.type) {
    case 'development_balance':
      if (!developmentBalances) invalid('Los saldos de desarrollo están desactivados');
      profile.gold = 100000; profile.gems = 100000;
      break;
    case 'buy_chest':
      return comprarCofre(profile, action.tier, random);
    case 'activate_team': {
      profile.activeTeam = index(action.team, 3, 'Equipo');
      profile.team = profile.teams[profile.activeTeam];
      break;
    }
    case 'equip_hero': {
      const team = profile.teams[index(action.team, 3, 'Equipo')];
      const slot = index(action.slot, 2, 'Puesto');
      if (typeof action.hero !== 'string' || !Object.hasOwn(profile.owned, action.hero)) invalid('Personaje no disponible');
      if (team[1 - slot] === action.hero) team.reverse();
      else team[slot] = action.hero;
      profile.team = profile.teams[profile.activeTeam];
      break;
    }
    case 'swap_team':
      profile.teams[profile.activeTeam].reverse();
      profile.team = profile.teams[profile.activeTeam];
      break;
    case 'set_field':
      profile.field = index(action.field, FIELDS.length, 'Arena');
      break;
    case 'set_sound':
      if (typeof action.value !== 'boolean') invalid('Sonido inválido');
      profile.sound = action.value;
      break;
    case 'set_difficulty':
      if (![1, 2, 3].includes(action.value)) invalid('Dificultad inválida');
      profile.difficulty = action.value;
      break;
    case 'upgrade_skill': {
      const hero = typeof action.hero === 'string' && Object.hasOwn(profile.owned, action.hero) ? profile.owned[action.hero] : null;
      const skill = index(action.skill, 3, 'Poder');
      if (!hero) invalid('Personaje no disponible');
      if (!HERO_BY_ID[action.hero]?.skills[skill].fx.length) invalid('Poder pendiente de implementar');
      const level = hero.sk[skill];
      if (level >= MAX_SKILL_LEVEL || level >= hero.lvl) invalid('Poder no disponible para mejorar');
      spendCharacterCard(profile, action.hero);
      hero.skillCardProgress ??= [0, 0, 0];
      hero.skillCardProgress[skill]++;
      if (hero.skillCardProgress[skill] >= SKILL_CARD_COSTS[level]) {
        hero.sk[skill]++;
        hero.skillCardProgress[skill] = 0;
      }
      break;
    }
    case 'upgrade_hero': {
      const hero = typeof action.hero === 'string' && Object.hasOwn(profile.owned, action.hero) ? profile.owned[action.hero] : null;
      if (!hero) invalid('Personaje no disponible');
      if (hero.lvl >= MAX_HERO_LEVEL) invalid('El personaje ya alcanzó el nivel máximo');
      spendCharacterCard(profile, action.hero);
      hero.cardProgress = (hero.cardProgress ?? 0) + 1;
      if (hero.cardProgress >= HERO_LEVEL_CARD_COSTS[hero.lvl]) {
        hero.lvl++;
        hero.xp = 0;
        hero.cardProgress = 0;
      }
      break;
    }
    case 'exchange_gems': {
      const packs = [{ gems: 5, gold: 300 }, { gems: 20, gold: 1300 }, { gems: 50, gold: 3500 }];
      const pack = packs[index(action.pack, packs.length, 'Paquete')];
      if (profile.gems < pack.gems) invalid('Gemas insuficientes');
      profile.gems -= pack.gems; profile.gold += pack.gold;
      break;
    }
    case 'daily_offer':
      if (now - profile.lastDaily <= 20 * 60 * 60 * 1000) invalid('La oferta diaria aún no está disponible');
      profile.lastDaily = now; profile.gold += 150; profile.gems += 2;
      break;
    case 'tavern_spin': {
      const day = Math.floor(now / DAY);
      if (profile.lastSpin === day) {
        if (profile.gems < 3) invalid('Gemas insuficientes');
        profile.gems -= 3;
      } else profile.lastSpin = day;
      const prizes = [[50, 0, 30], [100, 0, 25], [200, 0, 15], [500, 0, 5], [0, 1, 15], [0, 3, 8], [0, 5, 2]];
      let value = random(100), prize = prizes[0];
      for (const candidate of prizes) {
        prize = candidate;
        if (value < candidate[2]) break;
        value -= candidate[2];
      }
      profile.gold += prize[0]; profile.gems += prize[1];
      return { gold: prize[0], gems: prize[1] };
    }
    case 'complete_tutorial':
      if (profile.tutorialDone) invalid('Tutorial ya completado');
      profile.tutorialDone = true; profile.gold += 400;
      break;
    case 'claim_task': {
      const task = index(action.task, TASK_GOALS.length, 'Tarea');
      rollTasks(profile, Math.floor(now / DAY));
      if (profile.tasks.claimed[task] || profile.tasks.prog[task] < TASK_GOALS[task]) invalid('Tarea no disponible');
      const reward = TASK_REWARDS[task];
      profile.tasks.claimed[task] = true;
      profile.gold += reward.gold; profile.gems += reward.gems;
      return reward;
    }
    case 'decor_buy':
    case 'decor_use':
    case 'decor_update':
    case 'decor_remove': {
      try {
        if (action.type === 'decor_update') {
          if (!action.object || typeof action.object !== 'object' || Array.isArray(action.object) ||
              typeof action.object.piezaId !== 'string' || !Number.isSafeInteger(action.object.unidad)) invalid('Adorno inválido');
          actualizarObjetoPrueba(profile.decoracionPrueba, action.object);
        } else {
          if (typeof action.piece !== 'string') invalid('Pieza inválida');
          if (action.type === 'decor_buy') {
            const result = comprarPiezaPrueba(profile.decoracionPrueba, action.piece, profile);
            if (result === 'saldo-insuficiente') invalid('Oro insuficiente');
          } else {
            if (!Number.isSafeInteger(action.unit)) invalid('Unidad inválida');
            if (action.type === 'decor_use') usarPiezaPrueba(profile.decoracionPrueba, action.piece, action.unit);
            else quitarObjetoPrueba(profile.decoracionPrueba, action.piece, action.unit);
          }
        }
      } catch (error) {
        if (error instanceof DecoracionError) invalid(error.message);
        throw error;
      }
      break;
    }
    default:
      invalid('Acción de cuenta desconocida');
  }
  return null;
}

export function grantCombatRewards(profile, result, field, heroIds, telemetry, finishedAt, random = randomInt) {
  if (!['win', 'lose', 'draw'].includes(result)) throw new Error('Resultado de combate inválido');
  if (!Number.isInteger(field) || field < 0 || field >= FIELDS.length) throw new Error('Arena de combate inválida');
  if (!Array.isArray(heroIds) || heroIds.length !== 2 || heroIds[0] === heroIds[1] ||
      heroIds.some(id => typeof id !== 'string' || !Object.hasOwn(profile.owned, id))) {
    throw new Error('Personajes de combate inválidos');
  }
  if (!telemetry || !Number.isSafeInteger(finishedAt) ||
      !Number.isSafeInteger(telemetry.day) || !Number.isSafeInteger(telemetry.combos) || telemetry.combos < 0 ||
      !Number.isSafeInteger(telemetry.casts) || telemetry.casts < 0 ||
      !Number.isSafeInteger(telemetry.bestCombo) || telemetry.bestCombo < 0) {
    throw new Error('Progreso de combate inválido');
  }
  const gold = Math.round((result === 'win' ? 70 + random(31) : result === 'draw' ? 35 : 20) * FIELDS[field].goldMul);
  const xp = result === 'win' ? 50 : result === 'draw' ? 30 : 15;
  profile.gold += gold; profile.xp += xp;
  let levelUp = false;
  while (profile.xp >= 80 + profile.lvl * 40) {
    profile.xp -= 80 + profile.lvl * 40; profile.lvl++; levelUp = true;
  }
  const day = Math.floor(finishedAt / DAY);
  if (profile.tasks.day <= day) {
    rollTasks(profile, day);
    if (result === 'win') profile.tasks.prog[0] = Math.min(TASK_GOALS[0], profile.tasks.prog[0] + 1);
    if (telemetry.day === day) {
      profile.tasks.prog[1] = Math.min(TASK_GOALS[1], profile.tasks.prog[1] + telemetry.combos);
      profile.tasks.prog[2] = Math.min(TASK_GOALS[2], profile.tasks.prog[2] + telemetry.casts);
    }
  }
  profile.bestCombo = Math.max(profile.bestCombo, telemetry.bestCombo);
  return { gold, xp, heroXp: 0, levelUp, heroUps: [], note: [] };
}
