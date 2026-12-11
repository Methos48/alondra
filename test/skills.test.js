import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle, makeHeroState } from '../build/battle.js';
import { HEROES } from '../build/data.js';
import { H } from '../build/board.js';

const EFFECTS = new Set([
  'blk', 'unl', 'unlAll', 'returnBlocks', 'col', 'colUnl', 'crater', 'conv', 'mana',
  'shield', 'reflect', 'cpy', 'norise', 'frz', 'frzG', 'frzCols',
  'blind', 'shuf', 'cvB', 'cvE', 'silence', 'drain', 'echo', 'autoUnl',
  'manaX', 'dbl',
]);

function battleFor(heroId, field = 0, seed = 1) {
  const config = (id) => ({
    name: id,
    level: 1,
    clan: 'Sin clan',
    heroes: [makeHeroState(id), makeHeroState(id === 'eira' ? 'aodh' : 'eira')],
  });
  const battle = new Battle(config(heroId), config('eira'), field, seed);
  battle.state = 'play';
  return battle;
}

function prepareCast(battle, tier) {
  const side = battle.sides[0];
  side.staff[side.active] = [tier];
  side.board.mana = 10;
  return side;
}

test('el motor del servidor conserva cinco minutos individuales y ocho por equipos', () => {
  for (const count of [2, 4]) {
    const initial = battleFor('eira');
    const configs = initial.sides.map(side => side.cfg);
    const battle = count === 2 ? initial :
      new Battle(configs[0], configs[1], 0, 1, [configs[0], configs[1]]);
    battle.state = 'play';
    battle.sides.forEach(side => { side.board.update = () => {}; });
    assert.equal(battle.timeLeft(), count === 2 ? 300 : 480);
    battle.time = 299.99;
    battle.update(0.05);
    assert.equal(battle.state, count === 2 ? 'over' : 'play');
    if (count === 4) {
      battle.time = 479.99;
      battle.update(0.05);
      assert.equal(battle.state, 'over');
    }
  }
});

test('los 25 personajes tienen tres poderes implementados y los 75 se pueden ejecutar', () => {
  assert.equal(HEROES.length, 25);
  let seed = 1;
  let count = 0;
  for (const hero of HEROES) {
    assert.equal(hero.skills.length, 3, `${hero.name} debe tener tres poderes`);
    for (let tier = 1; tier <= 3; tier++) {
      const skill = hero.skills[tier - 1];
      assert.ok(skill.fx.length, `${hero.name}: ${skill.name} no declara efectos`);
      for (const fx of skill.fx) {
        assert.ok(EFFECTS.has(fx.o), `${hero.name}: ${skill.name} usa efecto desconocido ${fx.o}`);
      }

      const battle = battleFor(hero.id, 0, seed++);
      const side = prepareCast(battle, tier);
      assert.equal(battle.cast(side, 0), true, `${hero.name}: ${skill.name} no se pudo lanzar`);
      assert.equal(battle.events.at(-1).name, skill.name);
      count++;
    }
  }
  assert.equal(count, 75);
});

test('reflejar varios ataques no consume el tiempo de duración del reflejo', () => {
  const battle = battleFor('everard');
  const defender = prepareCast(battle, 1);
  const attacker = battle.sides[1];
  assert.equal(battle.cast(defender, 0), true);
  const duration = defender.board.reflectT;

  battle.send(attacker, [{ w: 2, lvl: 2 }]);
  battle.send(attacker, [{ w: 1 }]);
  battle.send(attacker, [{ w: 3 }]);

  assert.equal(defender.board.reflectT, duration);
  assert.equal(defender.board.pending.length, 0);
  assert.equal(attacker.board.pending.length, 3);
});

test('la congelación de fichas dura lo indicado, sin un segundo adicional', () => {
  const battle = battleFor('eira');
  const caster = prepareCast(battle, 2);
  const target = battle.sides[1].board;
  target.grid.fill(null);
  const gem = target.newGem('fuego');
  target.grid[target.idx(2, H - 1)] = gem;

  assert.equal(battle.cast(caster, 0), true);
  const multiplier = battle.powerMul(caster, caster.hero, 1);
  const expectedDuration = 4 * (0.85 + 0.15 * multiplier);
  assert.equal(gem.frozen, 0);
  while (battle.sides[1].pendingPowers.length) battle.update(0.05);
  assert.ok(Math.abs(gem.frozen - expectedDuration) < 1e-9);
});

test('el presagio identifica los bloques de poderes pero no los combos normales', () => {
  const battle = battleFor('eira');
  const caster = prepareCast(battle, 1);
  assert.equal(battle.cast(caster, 0), true);
  const target = battle.sides[1];
  assert.deepEqual(target.board.pending[0].power, { heroId: 'eira', idx: 0 });
  battle.onCombo(caster, target, 4, 1, 'agua');
  assert.equal(target.board.pending[1].power, undefined);
  battle.setActive(caster, 1);
  assert.deepEqual(target.board.pending[0].power, { heroId: 'eira', idx: 0 });
});

test('los poderes ofensivos sin bloques se anuncian antes de aplicarse y respetan la pausa', () => {
  const battle = battleFor('eira');
  const caster = prepareCast(battle, 2);
  const target = battle.sides[1];
  target.board.grid.fill(null);
  const gem = target.board.newGem('fuego');
  target.board.grid[target.board.idx(2, H - 1)] = gem;
  assert.equal(battle.cast(caster, 0), true);
  assert.deepEqual(target.pendingPowers.map(({ at, power }) => ({ at, power })), [
    { at: 1.1, power: { heroId: 'eira', idx: 1 } },
  ]);
  for (let i = 0; i < 21; i++) battle.update(0.05);
  assert.equal(gem.frozen, 0);
  battle.paused = true;
  battle.update(10);
  assert.equal(target.pendingPowers.length, 1);
  battle.paused = false;
  while (target.pendingPowers.length) battle.update(0.05);
  assert.ok(gem.frozen > 0);
});

test('los bloques reflejados y los de Réquiem conservan el poder que los originó', () => {
  const reflected = battleFor('eira');
  const caster = prepareCast(reflected, 1);
  reflected.sides[1].board.reflectT = 5;
  assert.equal(reflected.cast(caster, 0), true);
  assert.deepEqual(caster.board.pending[0].power, { heroId: 'eira', idx: 0 });
  assert.equal(reflected.sides[1].board.pending.length, 0);

  const echo = battleFor('levana');
  const singer = prepareCast(echo, 3);
  assert.equal(echo.cast(singer, 0), true);
  echo.setActive(singer, 1);
  singer.board.onEchoCombo();
  assert.deepEqual(echo.sides[1].board.pending[0].power, { heroId: 'levana', idx: 2 });
});

test('los contraataques copian el último ataque y Froilán lo duplica', () => {
  const normal = battleFor('everard');
  const everard = prepareCast(normal, 2);
  everard.board.lastIn = [{ w: 2, lvl: 2, cover: 'fuego', element: 'agua' }];
  everard.board.lastInAt = normal.time;
  assert.equal(normal.cast(everard, 0), true);
  assert.deepEqual(normal.sides[1].board.pending.map(p => p.spec), [
    { w: 2, lvl: 2, cover: 'fuego', element: 'agua' },
  ]);

  const doubled = battleFor('froilan');
  const froilan = prepareCast(doubled, 1);
  froilan.board.lastIn = [{ w: 2, lvl: 2, element: 'naturaleza' }];
  froilan.board.lastInAt = doubled.time;
  assert.equal(doubled.cast(froilan, 0), true);
  assert.deepEqual(doubled.sides[1].board.pending.map(p => p.spec), [
    { w: 2, lvl: 2, element: 'naturaleza' },
    { w: 2, lvl: 2, element: 'naturaleza' },
  ]);
});

test('los contraataques no inventan ataques y copian el último sin límite de tiempo', () => {
  for (const [hero, tier, copies] of [['everard', 2, 1], ['froilan', 1, 2]]) {
    const battle = battleFor(hero);
    const side = prepareCast(battle, tier);
    assert.equal(battle.cast(side, 0), true);
    assert.equal(battle.sides[1].board.pending.length, 0);
    battle.time = 60;
    side.board.mana = 10;
    side.board.lastIn = [{ w: 3, lvl: 1, element: 'fuego' }];
    side.board.lastInAt = 0;
    assert.equal(battle.cast(side, 0), true);
    assert.deepEqual(battle.sides[1].board.pending.map(p => p.spec),
      Array.from({ length: copies }, () => ({ w: 3, lvl: 1, element: 'fuego' })));
  }
});

test('Melodía siniestra devuelve hasta dos bloques propios sin alterarlos', () => {
  const battle = battleFor('levana');
  const side = prepareCast(battle, 2);
  side.heroes[0].sk[1] = 5;
  const board = side.board;
  board.grid.fill(null);
  const blocks = [
    { kind: 'b', id: 1, x: 0, y: 1, w: 2, lvl: 2, cover: 'fuego', element: 'agua', only: 'agua', ay: 0, flash: 0 },
    { kind: 'b', id: 2, x: 3, y: 2, w: 1, lvl: 1, element: 'naturaleza', immune: 'luz', ay: 0, flash: 0 },
    { kind: 'b', id: 3, x: 1, y: 3, w: 1, lvl: 1, ay: 0, flash: 0 },
  ];
  for (const block of blocks) {
    for (let x = block.x; x < block.x + block.w; x++) board.grid[board.idx(x, block.y)] = block;
  }
  assert.equal(battle.cast(side, 0), true);
  assert.deepEqual(board.blocks(), [blocks[2]]);
  assert.deepEqual(battle.sides[1].board.pending.map(p => p.spec), [
    { w: 2, lvl: 2, cover: 'fuego', element: 'agua', only: 'agua', immune: undefined, x: 0 },
    { w: 1, lvl: 1, cover: undefined, element: 'naturaleza', only: undefined, immune: 'luz', x: 3 },
  ]);
});

test('Melodía siniestra no crea bloques si no hay bloques propios', () => {
  const battle = battleFor('levana');
  const side = prepareCast(battle, 2);
  side.board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(battle.sides[1].board.pending.length, 0);
});

test('Melodía siniestra puede devolver un solo bloque', () => {
  const battle = battleFor('levana');
  const side = prepareCast(battle, 2);
  side.board.grid.fill(null);
  const block = { kind: 'b', id: 1, x: 2, y: 8, w: 1, lvl: 1, ay: 0, flash: 0 };
  side.board.grid[side.board.idx(block.x, block.y)] = block;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(side.board.blocks().length, 0);
  assert.equal(battle.sides[1].board.pending.length, 1);
});

test('Defensa perfecta libera una barra, no una pieza individual más alta', () => {
  const battle = battleFor('artaher');
  const side = prepareCast(battle, 3);
  side.board.grid.fill(null);
  const single = { kind: 'b', id: 1, x: 0, y: 1, w: 1, lvl: 1, ay: 0, flash: 0 };
  const bar = { kind: 'b', id: 2, x: 1, y: 2, w: 3, lvl: 2, ay: 0, flash: 0 };
  side.board.grid[side.board.idx(0, 1)] = single;
  for (let x = bar.x; x < bar.x + bar.w; x++) side.board.grid[side.board.idx(x, bar.y)] = bar;
  assert.equal(battle.cast(side, 0), true);
  assert.deepEqual(side.board.blocks(), [single]);
  assert.equal(battle.sides[1].board.pending[0].spec.w, 3);
});

test('el combate de cuatro jugadores dirige los ataques en círculo y pierde el equipo de quien llega al tope', () => {
  const config = name => ({ name, level: 1, clan: 'Sin clan', heroes: [
    makeHeroState('eira'), makeHeroState('aodh'),
  ] });
  const battle = new Battle(config('11'), config('21'), 0, 1, [config('12'), config('22')]);
  battle.state = 'play';
  for (const side of battle.sides) battle.send(side, [{ w: 1 }]);
  for (const side of battle.sides) assert.equal(side.board.pending.length, 1);
  for (const side of battle.sides) {
    side.board.pending = [];
    side.staff[0] = [2];
    side.board.mana = 10;
    assert.equal(battle.cast(side, 0), true);
  }
  for (let i = 0; i < 4; i++) {
    assert.equal(battle.sides[(i + 1) % 4].pendingPowers[0].from, i);
  }
  battle.sides[2].board.onLose();
  assert.equal(battle.result, 'lose');
});
