import { randomInt } from 'node:crypto';
import { FIELDS, HEROES, HERO_BY_ID } from '../build/data.js';
import { actualizarObjetoPrueba, comprarPiezaPrueba, crearEstadoComprasPrueba, DecoracionError,
  quitarObjetoPrueba, usarPiezaPrueba } from '../build/compras-prueba.js';

const DAY = 86400000;
const MAX_HERO_LEVEL = 10;
const MAX_SKILL_LEVEL = 5;
const TASK_GOALS = [1, 3, 5];
const TASK_REWARDS = [{ gold: 120, gems: 0 }, { gold: 150, gems: 1 }, { gold: 200, gems: 2 }];

export function rollTasks(profile, day) {
  if (profile.tasks.day !== day) profile.tasks = { day, prog: [0, 0, 0], claimed: [false, false, false] };
}

export function newAccountProfile(username) {
  const teams = [['eira', 'aodh'], [null, null], [null, null]];
  return {
    v: 1, name: username, photo: null, lvl: 1, xp: 0, gold: 300, gems: 10,
    wins: 0, losses: 0, draws: 0, bestCombo: 0,
    owned: Object.fromEntries(HEROES.map(hero => [hero.id, { lvl: 1, xp: 0, sk: [0, 0, 0] }])),
    team: teams[0], teams, activeTeam: 0, tutorialDone: false, sound: true,
    lastDaily: 0, lastSpin: 0, clan: 'Sin clan', difficulty: 2,
    tasks: { day: 0, prog: [0, 0, 0], claimed: [false, false, false] }, field: 0,
    decoracionPrueba: crearEstadoComprasPrueba(),
  };
}

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function index(value, limit, label) {
  if (!Number.isInteger(value) || value < 0 || value >= limit) invalid(`${label} inválido`);
  return value;
}

export function applyAccountAction(profile, action, now = Date.now(), random = randomInt) {
  if (!action || typeof action !== 'object' || Array.isArray(action) || typeof action.type !== 'string') {
    invalid('Acción de cuenta inválida');
  }
  switch (action.type) {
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
      const level = hero.sk[skill], cost = 100 * (level + 1) ** 2;
      if (level >= MAX_SKILL_LEVEL || level >= hero.lvl) invalid('Poder no disponible para mejorar');
      if (profile.gold < cost) invalid('Oro insuficiente');
      profile.gold -= cost;
      hero.sk[skill]++;
      break;
    }
    case 'buy_hero': {
      const hero = typeof action.hero === 'string' && Object.hasOwn(HERO_BY_ID, action.hero) ? HERO_BY_ID[action.hero] : null;
      if (!hero || Object.hasOwn(profile.owned, action.hero)) invalid('Personaje no disponible');
      if (profile.gold < hero.cost) invalid('Oro insuficiente');
      profile.gold -= hero.cost;
      profile.owned[hero.id] = { lvl: 1, xp: 0, sk: [0, 0, 0] };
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
            const result = comprarPiezaPrueba(profile.decoracionPrueba, action.piece);
            if (result === 'duplicada') invalid('Ya tienes esta pieza');
            if (result === 'saldo-insuficiente') invalid('Saldo de prueba insuficiente');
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
  const heroXp = result === 'win' ? 40 : result === 'draw' ? 25 : 15;
  profile.gold += gold; profile.xp += xp;
  let levelUp = false;
  while (profile.xp >= 80 + profile.lvl * 40) {
    profile.xp -= 80 + profile.lvl * 40; profile.lvl++; levelUp = true;
  }
  const heroUps = [];
  for (const id of heroIds) {
    const hero = profile.owned[id];
    if (hero.lvl >= MAX_HERO_LEVEL) continue;
    hero.xp += heroXp;
    let up = false;
    while (hero.lvl < MAX_HERO_LEVEL && hero.xp >= 50 + hero.lvl * 30) {
      hero.xp -= 50 + hero.lvl * 30; hero.lvl++; up = true;
    }
    if (up) heroUps.push(id);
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
  return { gold, xp, heroXp, levelUp, heroUps, note: heroUps.map(id => `${HERO_BY_ID[id].name} sube de nivel`) };
}
