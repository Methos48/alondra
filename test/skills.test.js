import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Battle, makeHeroState } from '../build/battle.js';
import { HEROES } from '../build/data.js';
import { H } from '../build/board.js';
import { applyAccountAction, newAccountProfile } from '../src/account-profile.js';

const EFFECTS = new Set([
  'blk', 'blockRow', 'blockColumn', 'blockBottomRow', 'blockFullRow', 'blockVerticalPair', 'bottomRowSquares', 'diagonalBlocks', 'candies', 'unl', 'unlRandomSquares', 'unlAll', 'unlElement', 'unlRow', 'clearGems', 'clearGemRows', 'clearCross', 'clearRow', 'clawTriangle', 'clawSweep', 'attackPerSquare', 'copyElementSquares', 'mirrorElements', 'attackMissingElement', 'recolorSquares', 'returnBlocks', 'feast', 'returnSelected', 'unlockSelected', 'unlockAroundSquare', 'returnLastLanded', 'col', 'colUnl', 'crater', 'conv', 'balanceElement', 'waterNeighbors', 'mana',
  'shield', 'reflect', 'cpy', 'norise', 'frz', 'frzG', 'frzCols',
  'blind', 'shuf', 'cvB', 'cvE', 'riseRush', 'silence', 'drain', 'manaDrain', 'manaTrade', 'tripleManaCost', 'manaSurge', 'danoJumps', 'echo', 'autoUnl',
  'manaX', 'darkCombo', 'waterCombo', 'comboLock', 'blockMana', 'comboMana', 'comboShield', 'natureWard', 'copyAlly', 'vine', 'evade', 'dbl', 'clarity',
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

function putBlock(board, x, y, options = {}) {
  const block = { kind: 'b', id: y * 7 + x, x, y, w: 1, lvl: 1, ay: 0, flash: 0, ...options };
  for (let k = 0; k < block.w; k++) board.grid[board.idx(x + k, y)] = block;
  return block;
}

test('Lirien consume 3, 5 y 7 de maná y ejecuta sus tres poderes de agua', () => {
  for (const tier of [1, 2, 3]) {
    const battle = battleFor('lirien'), caster = prepareCast(battle, tier), rival = battle.sides[1];
    rival.board.grid.fill(null);
    for (let x = 0; x < 7; x++) rival.board.grid[rival.board.idx(x, H - 1)] = rival.board.newGem(x % 2 ? 'fuego' : 'agua');
    caster.board.mana = [0, 3, 5, 7][tier] - 1;
    assert.equal(battle.cast(caster, 0), false);
    assert.equal(caster.board.mana, [0, 3, 5, 7][tier] - 1);
    caster.board.mana = 10;
    assert.equal(battle.cast(caster, 0), true);
    assert.equal(caster.board.mana, 10 - [0, 3, 5, 7][tier]);
    if (tier === 2) {
      battle.time = rival.pendingPowers[0].at;
      battle.update(0);
      const frozen = rival.board.gems().filter(({ g }) => g.frozen > 0);
      const multiplier = battle.powerMul(caster, caster.hero, 1);
      assert.equal(frozen.length, Math.max(1, Math.round(3 * multiplier)));
      assert.ok(frozen.every(({ g }) => Math.abs(g.frozen - 3 * (0.85 + 0.15 * multiplier)) < 1e-9));
    } else {
      assert.equal(rival.board.pending.length, tier === 1 ? 1 : 3);
      assert.ok(rival.board.pending.every(({ spec }) => spec.cover === 'agua' &&
        spec.lvl === (tier === 1 ? 1 : 2) && (tier === 1 || spec.freezeAfter === 3)));
    }
  }
  assert.ok(newAccountProfile('Prueba').owned.lirien);
});

test('las descripciones distinguen cantidades y duraciones variables de efectos fijos', () => {
  const skill = (hero, index) => HEROES.find(item => item.id === hero).skills[index].desc;
  assert.match(skill('azariel', 1), /cantidad y la duración son base/);
  assert.match(skill('aodh', 0), /cantidad es base/);
  assert.match(skill('everard', 0), /duración es base/);
  assert.doesNotMatch(skill('solana', 1), /varía con nivel y arena/);
  assert.doesNotMatch(skill('amadahy', 1), /varía con nivel y arena/);
  assert.match(skill('mahina', 2), /6 cuadros oscuros separados/);
  assert.match(skill('garland', 2), /subida de tu tablero/);
  assert.match(skill('exiss', 1), /ataque de combo/);
});

test('Solana lanza una sola columna de luz de seis casillas y dos niveles', () => {
  const battle = battleFor('solana'), caster = prepareCast(battle, 2), board = battle.sides[1].board;
  caster.hero.lvl = 30; caster.hero.sk[1] = 5;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 1);
  const spec = { ...board.pending[0].spec, x: 3 };
  assert.equal(spec.w, 1);
  assert.equal(spec.h, 6);
  assert.equal(spec.lvl, 2);
  assert.equal(spec.cover, 'luz');
  assert.equal(spec.only, 'oscuridad');
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const column = board.at(3, 0);
  for (let y = 0; y < 6; y++) assert.equal(board.at(3, y), column);
  board.update(0.35);
  assert.equal(column.y, 6);
  assert.equal(board.at(3, 11), column);
  assert.equal(board.unlock(column, 1, 'luz'), false);
  assert.equal(column.lvl, 2);
  assert.equal(board.unlock(column, 1, 'oscuridad'), true);
  assert.equal(column.lvl, 1);
  assert.equal(board.at(3, 11), column);
  assert.equal(board.unlock(column, 1, 'oscuridad'), true);
  for (let y = 6; y < 12; y++) assert.equal(board.at(3, y).kind, 'g');
});

test('la columna de Solana busca espacio para sus seis casillas y conserva su forma al reflejarse', () => {
  const battle = battleFor('solana'), caster = prepareCast(battle, 2), board = battle.sides[1].board;
  board.grid.fill(null);
  for (let x = 0; x < 7; x++) board.grid[board.idx(x, 5)] = board.newGem('agua');
  board.reflectT = 5;
  assert.equal(battle.cast(caster, 0), true);
  const spec = caster.board.pending[0].spec;
  assert.equal(spec.h, 6);
  assert.equal(spec.only, 'oscuridad');
  assert.equal(board.spawn(spec), false);
  board.grid[board.idx(4, 5)] = null;
  assert.equal(board.spawn({ ...spec, x: 3 }), true);
  assert.equal(board.at(4, 0).h, 6);
  assert.equal(board.at(4, 5), board.at(4, 0));
});

test('solo las combinaciones de oscuridad debilitan la columna de Solana', () => {
  const battle = battleFor('solana'), caster = prepareCast(battle, 2), board = battle.sides[1].board;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  const spec = { ...board.pending[0].spec, x: 3 };
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const column = board.at(3, 0);
  board.update(0.35);
  for (let x = 0; x < 3; x++) putBlock(board, x, 11);
  for (const [element, level] of [['luz', 2], ['oscuridad', 1], ['oscuridad', 0]]) {
    for (let x = 0; x < 3; x++) board.grid[board.idx(x, 10)] = board.newGem(element);
    board.update(0.01);
    assert.equal(column.lvl, level);
    if (level > 0) assert.equal(board.at(3, 10), column);
    else for (let y = 6; y < 12; y++) assert.equal(board.at(3, y).kind, 'g');
    board.update(0.3);
  }
});

test('Candance libera por completo la barra vertical elegida sin afectar las demás', () => {
  const battle = battleFor('candance'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, h: 3, x: 2, lvl: 3, element: 'fuego', only: 'agua' }), true);
  assert.equal(board.spawn({ w: 1, h: 2, x: 5, lvl: 2, element: 'agua' }), true);
  const other = board.at(5, 0);
  assert.equal(battle.targetKind(side, 0), 'ownVerticalBlock');
  assert.equal(battle.cast(side, 0, { x: 2, y: 1 }), true);
  assert.equal(side.board.mana, 3);
  for (let y = 0; y < 3; y++) assert.equal(board.at(2, y).kind, 'g');
  assert.equal(board.at(5, 0), other);
  assert.equal(board.at(5, 1), other);
  assert.equal(other.lvl, 2);
});

test('Candance rechaza objetivos inválidos y barras protegidas sin gastar maná', () => {
  const battle = battleFor('candance'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  putBlock(board, 0, 5, { w: 3, lvl: 3 });
  assert.equal(board.spawn({ w: 1, h: 3, x: 4, lvl: 2, protectT: 3 }), true);
  assert.equal(battle.canCast(side, 0), 'sin barras verticales');
  assert.equal(battle.cast(side, 0, { x: 4, y: 1 }), false);
  assert.equal(board.mana, 10);
  assert.equal(board.spawn({ w: 1, h: 2, x: 6, lvl: 2 }), true);
  for (const target of [{ x: 0, y: 5 }, { x: 4, y: 1 }, { x: 0, y: 0 }]) {
    assert.equal(battle.cast(side, 0, target), false);
    assert.equal(board.mana, 10);
    assert.equal(side.cooldowns[0][2], 0);
  }
  assert.equal(board.at(4, 0).lvl, 2);
  assert.equal(board.at(6, 0).lvl, 2);
});

test('la IA de Candance selecciona una barra vertical válida', () => {
  const battle = battleFor('candance'), side = prepareCast(battle, 3), board = side.board;
  side.cfg.ai = 1;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, h: 3, x: 3, lvl: 2 }), true);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.blocks().length, 0);
});

test('Inna lanza una barra vertical indivisible que cae, sube y se libera completa', () => {
  const battle = battleFor('inna'), caster = prepareCast(battle, 2), board = battle.sides[1].board;
  caster.hero.lvl = 30; caster.hero.sk[1] = 5;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 1);
  const spec = { ...board.pending[0].spec, x: 3 };
  assert.equal(spec.h, 3);
  assert.equal(spec.w, 1);
  board.pending = [];
  board.grid[board.idx(3, 1)] = board.newGem('luz');
  board.rng.pick = choices => choices[0];
  assert.equal(board.spawn(spec), true);
  const bar = board.at(0, 0);
  assert.equal(bar.h, 3);
  assert.equal(board.at(0, 1), bar);
  assert.equal(board.at(0, 2), bar);
  board.update(0.5);
  assert.equal(bar.y, 9);
  assert.equal(board.at(0, 11), bar);
  assert.equal(board.blocks().length, 1);
  board.noRiseT = 0;
  assert.equal(board.raiseRow(), true);
  assert.equal(bar.y, 8);
  assert.equal(board.at(0, 8), bar);
  assert.equal(board.at(0, 9), bar);
  assert.equal(board.at(0, 10), bar);
  assert.equal(board.unlock(bar), true);
  for (let y = 8; y <= 10; y++) assert.equal(board.at(0, y).kind, 'g');
});

test('la barra vertical helada de Inna requiere fuego y mantiene sus dos niveles', () => {
  const battle = battleFor('inna'), caster = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  const spec = { ...board.pending[0].spec, x: 3 };
  assert.equal(spec.h, 3);
  assert.equal(spec.lvl, 2);
  assert.equal(spec.cover, 'agua');
  assert.equal(spec.only, 'fuego');
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const bar = board.at(3, 0);
  assert.equal(board.unlock(bar, 1, 'agua'), false);
  assert.equal(bar.lvl, 2);
  assert.equal(board.unlock(bar, 1, 'fuego'), true);
  assert.equal(bar.lvl, 1);
  assert.equal(board.at(3, 2), bar);
  assert.equal(board.unlock(bar, 1, 'fuego'), true);
  for (let y = 0; y < 3; y++) assert.equal(board.at(3, y).kind, 'g');
});

test('la barra vertical espera si no hay espacio y sus segmentos reciben golpes de combinaciones', () => {
  const board = battleFor('inna').sides[1].board;
  board.grid.fill(null); board.noRiseT = 20;
  for (let x = 0; x < 7; x++) board.grid[board.idx(x, 1)] = board.newGem('luz');
  assert.equal(board.spawn({ w: 1, h: 3, x: 3 }), false);
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, h: 3, x: 3, lvl: 2, only: 'fuego' }), true);
  const bar = board.at(3, 0);
  board.update(0.5);
  for (let x = 0; x < 3; x++) board.grid[board.idx(x, 10)] = board.newGem('agua');
  for (let x = 0; x < 3; x++) putBlock(board, x, 11);
  board.update(0.01);
  assert.equal(bar.lvl, 2);
  board.update(0.3);
  for (let x = 0; x < 3; x++) board.grid[board.idx(x, 10)] = board.newGem('fuego');
  board.update(0.01);
  assert.equal(bar.lvl, 1);
  assert.equal(board.at(3, 9), bar);
  assert.equal(board.at(3, 10), bar);
  assert.equal(board.at(3, 11), bar);
});

test('una barra vertical no activa el peligro mientras todavía está cayendo', () => {
  const board = battleFor('inna').sides[1].board;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, h: 3, x: 3 }), true);
  assert.equal(board.isInDanger(), false);
  putBlock(board, 3, 3);
  assert.equal(board.isInDanger(), true);
});

test('las barras verticales se conservan al reflejarse, devolverse y recibir ayuda de equipo', () => {
  const reflected = battleFor('inna'), caster = prepareCast(reflected, 3), defender = reflected.sides[1].board;
  defender.reflectT = 5;
  assert.equal(reflected.cast(caster, 0), true);
  assert.equal(caster.board.pending[0].spec.h, 3);

  const returned = battleFor('giliel'), sender = prepareCast(returned, 3), board = sender.board;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(board.spawn({ w: 1, h: 3, x: 2, lvl: 2, cover: 'agua', only: 'fuego' }), true);
  assert.equal(returned.cast(sender, 0), true);
  assert.equal(board.blocks().length, 0);
  assert.equal(returned.sides[1].board.pending[0].spec.h, 3);
  assert.equal(returned.sides[1].board.pending[0].spec.only, 'fuego');

  const cfg = id => ({ name: id, level: 1, clan: 'Sin clan', heroes: [makeHeroState('inna'), makeHeroState('aodh')] });
  const team = new Battle(cfg('a'), cfg('b'), 0, 1, [cfg('c'), cfg('d')]);
  team.state = 'play';
  const ally = team.sides[2].board;
  ally.grid.fill(null);
  assert.equal(ally.spawn({ w: 1, h: 3, x: 4, lvl: 2 }), true);
  assert.equal(team.helpAlly(team.sides[0]), true);
  assert.equal(ally.blocks().length, 0);
  assert.equal(team.sides[0].board.pending[0].spec.h, 3);
});

test('los poderes de cuadros no seleccionan barras verticales', () => {
  const battle = battleFor('candance'), caster = prepareCast(battle, 2), board = caster.board;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, h: 3, x: 2 }), true);
  assert.equal(battle.canCast(caster, 0), 'sin cuadros');
  const defense = battleFor('dharani'), side = prepareCast(defense, 1);
  side.board.grid.fill(null);
  assert.equal(side.board.spawn({ w: 1, h: 3, x: 2 }), true);
  assert.equal(defense.cast(side, 0), true);
  assert.equal(side.board.blocks()[0].h, 3);
});

test('Gavin entierra el cuadro al aterrizar y crea una mata por movimiento válido', () => {
  const battle = battleFor('gavin'), caster = prepareCast(battle, 3), board = battle.sides[1].board;
  caster.hero.lvl = 30; caster.hero.sk[2] = 5;
  board.grid.fill(null); board.noRiseT = 20;
  for (let y = 7; y < H; y++) putBlock(board, 3, y);
  board.grid[board.idx(5, 11)] = board.newGem('agua');
  board.grid[board.idx(6, 11)] = board.newGem('luz');
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 1);
  const spec = { ...board.pending[0].spec, x: 3 };
  assert.equal(spec.buried, 'forming');
  assert.equal(spec.lvl, 2);
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const original = board.at(3, 0);
  assert.equal(original.buried, 'forming');
  board.update(0.35);
  assert.equal(original.y, 6);
  assert.equal(original.lvl, 3);
  assert.equal(original.buried, 'fixed');
  board.rng.pick = choices => choices[0];
  assert.equal(board.swap(0, 0, 1, 0), false);
  assert.equal(board.blocks().filter(block => block.brush).length, 0);
  assert.equal(board.swap(5, 11, 1, 0), true);
  const brush = board.at(0, 7);
  assert.equal(brush.brush, true);
  assert.equal(brush.lvl, 3);
  assert.equal(brush.element, 'naturaleza');
  board.removeBlock(board.at(3, 7));
  board.update(0.3);
  assert.equal(original.y, 6);
  assert.equal(brush.y, 11);
  assert.equal(board.unlock(brush), true);
  assert.equal(board.unlock(brush), true);
  assert.equal(board.at(0, 11), brush);
  assert.equal(board.unlock(brush), true);
  assert.equal(board.at(0, 11), null);
  assert.equal(board.swap(5, 11, 1, 0), true);
  const remaining = board.blocks().find(block => block.brush);
  assert.ok(remaining);
  assert.equal(board.unlock(original, 1, undefined, true), true);
  assert.equal(board.blocks().includes(remaining), true);
  assert.equal(board.swap(5, 11, 1, 0), true);
  assert.equal(board.blocks().filter(block => block.brush).length, 1);
});

test('cada cuadro enterrado crea una mata y se desplaza con las filas', () => {
  const board = battleFor('gavin').sides[1].board;
  board.grid.fill(null); board.rng.pick = choices => choices[0];
  const first = putBlock(board, 2, 5, { lvl: 3, buried: 'fixed' });
  const second = putBlock(board, 4, 5, { lvl: 3, buried: 'fixed' });
  board.grid[board.idx(5, 11)] = board.newGem('agua');
  board.grid[board.idx(6, 11)] = board.newGem('luz');
  assert.equal(board.swap(5, 11, 1, 0), true);
  assert.equal(board.blocks().filter(block => block.brush).length, 2);
  assert.ok(board.blocks().filter(block => block.brush).every(block => block.y > first.y));
  assert.equal(board.raiseRow(), true);
  assert.equal(first.y, 4);
  assert.equal(second.y, 4);
  board.update(0.2);
  assert.equal(first.y, 4);
  assert.equal(second.y, 4);
});

test('las matas se debilitan mediante combinaciones y dejan un hueco al liberarse', () => {
  const board = battleFor('gavin').sides[1].board;
  board.grid.fill(null); board.noRiseT = 20;
  const brush = putBlock(board, 3, 11, { lvl: 3, element: 'naturaleza', brush: true });
  for (let level = 2; level >= 0; level--) {
    for (let x = 0; x < 3; x++) board.grid[board.idx(x, 11)] = board.newGem('agua');
    board.update(0.01);
    if (level > 0) assert.equal(brush.lvl, level);
    else assert.equal(board.at(3, 11), null);
    board.update(0.3);
  }
});

test('deslizar una ficha crea una mata solo si el movimiento tiene éxito', () => {
  const board = battleFor('gavin').sides[1].board;
  board.grid.fill(null); board.rng.pick = choices => choices[0];
  putBlock(board, 3, 5, { lvl: 3, buried: 'fixed' });
  board.grid[board.idx(1, 11)] = board.newGem('agua');
  assert.equal(board.slide(1, 11, 4), 4);
  assert.equal(board.blocks().filter(block => block.brush).length, 1);
  assert.equal(board.slide(4, 11, 4), 4);
  assert.equal(board.blocks().filter(block => block.brush).length, 1);
});

test('los bloques enterrados y las matas conservan sus propiedades al devolverse', () => {
  const battle = battleFor('narie'), caster = prepareCast(battle, 1), board = caster.board, target = battle.sides[1].board;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  const original = putBlock(board, 3, 5, { lvl: 2, element: 'naturaleza', buried: 'fixed' });
  assert.equal(battle.cast(caster, 0, { x: 3, y: 5 }), true);
  assert.equal(target.pending[0].spec.buried, 'falling');
  assert.equal(target.pending[0].spec.lvl, 2);
  for (let i = 0; i < 40; i++) battle.update(0.05);
  const returned = target.blocks()[0];
  assert.equal(returned.buried, 'fixed');
  assert.equal(returned.lvl, original.lvl);

  const second = battleFor('narie'), sender = prepareCast(second, 1), source = sender.board, destination = second.sides[1].board;
  source.grid.fill(null);
  putBlock(source, 2, 5, { lvl: 2, element: 'naturaleza', brush: true });
  assert.equal(second.cast(sender, 0, { x: 2, y: 5 }), true);
  assert.equal(destination.pending[0].spec.brush, true);
  assert.equal(destination.pending[0].spec.lvl, 2);
});

test('Miriel espera a aterrizar y multiplica sus sombras en cinco rondas de medio segundo', () => {
  const battle = battleFor('miriel'), caster = prepareCast(battle, 3), board = battle.sides[1].board;
  caster.hero.lvl = 30; caster.hero.sk[2] = 5;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 1);
  const spec = board.pending[0].spec;
  assert.equal(spec.multiplyStart, 'land');
  assert.equal(spec.element, 'oscuridad');
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const original = board.at(spec.x, 0);
  board.update(0.55);
  assert.equal(original.y, 10);
  assert.equal(original.multiplyOnLand, true);
  assert.equal(original.multiplyAt, undefined);
  board.update(0.055);
  assert.equal(original.y, 11);
  assert.equal(original.multiplyOnLand, undefined);
  const first = original.multiplyAt;
  assert.ok(Math.abs(first - 1.605) < 1e-8);
  assert.ok(Math.abs(original.multiplyUntil - 3.605) < 1e-8);
  assert.equal(original.multiplyEvery, 0.5);
  board.update(0.99);
  assert.equal(board.blocks().length, 1);
  board.update(0.01);
  assert.equal(board.blocks().length, 2);
  assert.ok(board.blocks().every(block => block.element === 'oscuridad' && block.multiplyEvery === 0.5));
  assert.equal(board.unlock(original), true);
  for (let round = 2; round <= 4; round++) {
    board.update(0.5);
    assert.ok(board.blocks().length > 1);
    assert.ok(board.blocks().every(block => Math.abs(block.multiplyAt - (first + round * 0.5)) < 1e-8));
  }
  board.update(0.5);
  assert.ok(board.blocks().every(block => block.multiplyAt === undefined && block.multiplyEvery === undefined));
  const count = board.blocks().length;
  board.update(2);
  assert.equal(board.blocks().length, count);
});

test('las sombras eliminadas antes de aterrizar no se multiplican y conservan sus fases al devolverse', () => {
  const destroyed = battleFor('miriel').sides[1].board;
  destroyed.grid.fill(null); destroyed.noRiseT = 20;
  assert.equal(destroyed.spawn({ w: 1, x: 3, element: 'oscuridad', multiplyStart: 'land' }), true);
  assert.equal(destroyed.unlock(destroyed.at(3, 0)), true);
  destroyed.update(5);
  assert.equal(destroyed.blocks().length, 0);

  const landed = battleFor('miriel').sides[1].board;
  landed.grid.fill(null); landed.noRiseT = 20;
  assert.equal(landed.spawn({ w: 1, x: 3, element: 'oscuridad', multiplyStart: 'land' }), true);
  landed.update(0.61);
  assert.equal(landed.unlock(landed.at(3, 11)), true);
  landed.update(2);
  assert.equal(landed.blocks().length, 0);

  const battle = battleFor('narie'), caster = prepareCast(battle, 1), board = caster.board, target = battle.sides[1].board;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  assert.equal(board.spawn({ w: 1, x: 3, element: 'oscuridad', multiplyStart: 'land' }), true);
  assert.equal(battle.cast(caster, 0, { x: 3, y: 0 }), true);
  assert.equal(target.pending[0].spec.multiplyOnLand, true);
  for (let i = 0; i < 40; i++) battle.update(0.05);
  const returned = target.blocks()[0];
  assert.ok(returned);
  assert.equal(returned.multiplyOnLand, undefined);
  assert.equal(returned.multiplyEvery, 0.5);
  assert.ok(returned.multiplyAt > target.time);

  const active = battleFor('narie'), sender = prepareCast(active, 1), source = sender.board, destination = active.sides[1].board;
  source.grid.fill(null); source.noRiseT = 20;
  assert.equal(source.spawn({ w: 1, x: 3, element: 'oscuridad', multiplyStart: 'land' }), true);
  source.update(0.61);
  const block = source.at(3, 11);
  assert.equal(active.cast(sender, 0, { x: 3, y: 11 }), true);
  assert.equal(destination.pending[0].spec.multiplyAt, block.multiplyAt);
  assert.equal(destination.pending[0].spec.multiplyUntil, block.multiplyUntil);
  assert.equal(destination.pending[0].spec.multiplyEvery, 0.5);
});

test('la espada ascendente crece, refuerza bloqueos y rellena huecos de la columna', () => {
  const battle = battleFor('nyere'), caster = prepareCast(battle, 3), board = battle.sides[1].board;
  caster.hero.lvl = 30; caster.hero.sk[2] = 5;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 1);
  const spec = board.pending[0].spec;
  assert.equal(spec.towerIn, 1);
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const original = board.at(spec.x, 0);
  board.grid[board.idx(original.x, 0)] = null;
  original.x = 3; original.y = 11; board.grid[board.idx(3, 11)] = original;
  const bar = putBlock(board, 2, 9, { w: 3, lvl: 1, element: 'agua', immune: 'fuego' });
  board.grid[board.idx(3, 10)] = board.newGem('luz');
  board.update(0.99);
  assert.equal(board.at(3, 10).kind, 'g');
  board.update(0.01);
  const first = board.at(3, 10);
  assert.equal(first.kind, 'b');
  assert.equal(first.element, 'naturaleza');
  assert.equal(first.towerIn, undefined);
  board.update(1);
  assert.equal(bar.lvl, 2);
  assert.equal(bar.immune, 'fuego');
  board.update(1);
  assert.equal(bar.lvl, 2);
  assert.equal(board.at(3, 8).kind, 'b');
  board.removeBlock(first);
  board.update(1);
  assert.equal(board.at(3, 10).kind, 'b');
  assert.notEqual(board.at(3, 10), first);
  assert.equal(bar.lvl, 2);
  assert.equal(board.unlock(original), true);
  const count = board.blocks().length;
  board.update(3);
  assert.equal(board.blocks().length, count);
  assert.ok(board.blocks().every(block => block.towerIn === undefined));
});

test('la espada ascendente espera ante dulces, fichas desapareciendo y el borde superior', () => {
  for (const obstacle of ['candy', 'popping', 'edge']) {
    const board = battleFor('nyere').sides[1].board;
    board.grid.fill(null); board.noRiseT = 20;
    assert.equal(board.spawn({ w: 1, x: 3, element: 'naturaleza', towerIn: 1 }), true);
    const original = board.at(3, 0);
    if (obstacle !== 'edge') {
      board.grid[board.idx(3, 0)] = null;
      original.y = 11; board.grid[board.idx(3, 11)] = original;
      if (obstacle === 'candy') putBlock(board, 3, 10, { candyT: 5 });
      else { const gem = board.newGem('agua'); gem.pop = 5; board.grid[board.idx(3, 10)] = gem; }
    }
    board.update(1);
    assert.equal(board.blocks(true).length, obstacle === 'candy' ? 2 : 1);
    if (obstacle === 'candy') assert.equal(board.at(3, 10).lvl, 1);
    if (obstacle === 'popping') assert.equal(board.at(3, 10).kind, 'g');
    assert.equal(original.towerIn, 1);
  }
});

test('la espada ascendente pausa su reloj en tránsito y puede reflejarse o repetirse', () => {
  const battle = battleFor('narie'), caster = prepareCast(battle, 1), board = caster.board, target = battle.sides[1].board;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  assert.equal(board.spawn({ w: 1, x: 3, element: 'naturaleza', towerIn: 1 }), true);
  const original = board.at(3, 0);
  board.grid[board.idx(3, 0)] = null; original.y = 11; board.grid[board.idx(3, 11)] = original;
  battle.paused = true; battle.update(10);
  assert.equal(original.towerIn, 1);
  battle.paused = false;
  for (let i = 0; i < 10; i++) battle.update(0.05);
  assert.ok(Math.abs(original.towerIn - 0.5) < 1e-8);
  assert.equal(battle.cast(caster, 0, { x: 3, y: 11 }), true);
  assert.ok(Math.abs(target.pending[0].spec.towerIn - 0.5) < 1e-8);
  for (let i = 0; i < 23; i++) battle.update(0.05);
  const returned = target.blocks()[0];
  assert.ok(returned);
  assert.ok(returned.towerIn > 0.4 && returned.towerIn <= 0.5 + 1e-8);
  for (let i = 0; i < 10; i++) battle.update(0.05);
  assert.equal(target.blocks().length, 2);

  const reflected = battleFor('nyere'), sender = prepareCast(reflected, 3), defender = reflected.sides[1].board;
  defender.reflectT = 5;
  assert.equal(reflected.cast(sender, 0), true);
  assert.equal(sender.board.pending[0].spec.towerIn, 1);

  const copied = battleFor('exiss'), exiss = prepareCast(copied, 2), rival = copied.sides[1].board;
  exiss.cfg.heroes[1] = makeHeroState('nyere');
  exiss.lastAttacks[1] = { heroId: 'nyere', idx: 2, at: 0 };
  assert.equal(copied.cast(exiss, 0), true);
  assert.equal(rival.pending.length, 2);
  assert.ok(rival.pending.every(item => item.spec.towerIn === 1));
});

test('Nyére lanza dos cuadros que se multiplican cada segundo durante tres segundos', () => {
  const battle = battleFor('nyere'), caster = prepareCast(battle, 2), board = battle.sides[1].board;
  caster.hero.lvl = 30; caster.hero.sk[1] = 5;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 2);
  assert.equal(new Set(board.pending.map(item => item.spec.x)).size, 2);
  assert.ok(board.pending.every(item => item.spec.w === 1 && item.spec.multiplyStart === true));
  const spec = board.pending[0].spec;
  board.pending = [];
  assert.equal(board.spawn(spec), true);
  const original = board.at(spec.x, 0);
  board.grid[board.idx(original.x, 0)] = null;
  original.x = 3; original.y = 11;
  board.grid[board.idx(3, 11)] = original;
  board.rng.pick = choices => choices[0];
  board.update(0.99);
  assert.equal(board.blocks().length, 1);
  board.update(0.01);
  assert.equal(board.blocks().length, 2);
  assert.ok(board.blocks().every(block => block.multiplyAt === 2 && block.multiplyUntil === 3));
  board.update(1);
  assert.equal(board.blocks().length, 4);
  board.update(1);
  assert.equal(board.blocks().length, 8);
  assert.ok(board.blocks().every(block => block.multiplyAt === undefined && block.multiplyUntil === undefined));
  board.update(5);
  assert.equal(board.blocks().length, 8);
});

test('Nyére sustituye fichas o usa huecos y reintenta si no hay posiciones válidas', () => {
  const battle = battleFor('nyere'), board = battle.sides[1].board;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(board.spawn({ w: 1, x: 3, element: 'naturaleza', multiplyStart: true }), true);
  const original = board.at(3, 0);
  board.grid[board.idx(3, 0)] = null; original.y = 11; board.grid[board.idx(3, 11)] = original;
  putBlock(board, 2, 11); putBlock(board, 4, 11);
  const popping = board.newGem('agua'); popping.pop = 3;
  board.grid[board.idx(3, 10)] = popping;
  board.update(1);
  assert.equal(board.blocks().length, 3);
  assert.equal(board.at(3, 10), popping);
  const gem = board.newGem('fuego');
  board.grid[board.idx(4, 11)] = gem;
  board.update(1);
  assert.equal(board.at(4, 11).kind, 'b');
  assert.equal(board.at(4, 11).multiplyUntil, 3);
  assert.equal(original.multiplyAt, 3);
});

test('las copias siguen activas si se libera el original, sin reiniciar el plazo en tránsito', () => {
  const battle = battleFor('nyere'), board = battle.sides[1].board;
  board.grid.fill(null); board.noRiseT = 20;
  assert.equal(board.spawn({ w: 1, x: 3, element: 'naturaleza', multiplyStart: true }), true);
  const original = board.at(3, 0);
  board.grid[board.idx(3, 0)] = null; original.y = 11; board.grid[board.idx(3, 11)] = original;
  board.rng.pick = choices => choices[0];
  board.update(1);
  assert.equal(board.blocks().length, 2);
  assert.equal(board.unlock(original), true);
  assert.equal(board.blocks().length, 1);
  board.update(1);
  assert.equal(board.blocks().length, 2);
  board.update(1);
  assert.equal(board.blocks().length, 4);
  board.grid.fill(null);
  board.update(1);
  assert.equal(board.spawn({ w: 1, x: 3, element: 'naturaleza', multiplyAt: 2, multiplyUntil: 3 }), true);
  assert.equal(board.at(3, 0).multiplyAt, undefined);
  board.update(2);
  assert.equal(board.blocks().length, 1);
});

test('la multiplicación se pausa y conserva su vencimiento cuando se devuelve el cuadro', () => {
  const battle = battleFor('narie'), caster = prepareCast(battle, 1), board = caster.board, target = battle.sides[1].board;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  assert.equal(board.spawn({ w: 1, x: 3, element: 'naturaleza', multiplyStart: true }), true);
  const original = board.at(3, 0);
  board.grid[board.idx(3, 0)] = null; original.y = 11; board.grid[board.idx(3, 11)] = original;
  battle.paused = true;
  battle.update(10);
  assert.equal(board.time, 0);
  assert.equal(board.blocks().length, 1);
  battle.paused = false;
  for (let i = 0; i < 25; i++) battle.update(0.05);
  assert.equal(original.multiplyAt, 2);
  assert.equal(original.multiplyUntil, 3);
  assert.equal(battle.cast(caster, 0, { x: original.x, y: original.y }), true);
  assert.equal(target.pending[0].spec.multiplyAt, 2);
  assert.equal(target.pending[0].spec.multiplyUntil, 3);
  for (let i = 0; i < 24; i++) battle.update(0.05);
  assert.equal(target.blocks().length, 1);
  assert.equal(target.blocks()[0].multiplyAt, 3);
  assert.equal(target.blocks()[0].multiplyUntil, 3);
  for (let i = 0; i < 12; i++) battle.update(0.05);
  assert.equal(target.blocks().length, 2);
  assert.ok(target.blocks().every(block => block.multiplyAt === undefined));
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(target.blocks().length, 2);
});

test('los cuadros de Nyére se reflejan y Exiss puede repetirlos', () => {
  const battle = battleFor('nyere'), caster = prepareCast(battle, 2), target = battle.sides[1].board;
  target.reflectT = 5;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(caster.board.pending.length, 2);
  assert.ok(caster.board.pending.every(item => item.spec.multiplyStart === true));

  const copied = battleFor('exiss'), exiss = prepareCast(copied, 2), rival = copied.sides[1].board;
  exiss.cfg.heroes[1] = makeHeroState('nyere');
  exiss.lastAttacks[1] = { heroId: 'nyere', idx: 1, at: 0 };
  assert.equal(copied.cast(exiss, 0), true);
  assert.equal(rival.pending.length, 4);
  assert.ok(rival.pending.every(item => item.spec.multiplyStart === true));
});

test('Helliva convierte el 40 % de todas las fichas en su tablero, redondeando hacia arriba', () => {
  for (const element of ['agua', 'luz', 'oscuridad']) {
    const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
    const battle = new Battle(config('Uno', 'helliva'), config('Dos', 'aodh'), 0, 7,
      [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
    battle.state = 'play';
    const caster = prepareCast(battle, 2);
    for (const side of battle.sides) side.board.grid.fill(null);
    for (let i = 0; i < 14; i++) {
      caster.board.grid[i] = caster.board.newGem(i < 3 ? element : 'fuego');
    }
    for (const side of battle.sides.slice(1)) {
      for (let i = 0; i < 3; i++) side.board.grid[i] = side.board.newGem(element);
    }
    const popping = caster.board.newGem('fuego'); popping.pop = 1;
    caster.board.grid[14] = popping;
    const block = putBlock(caster.board, 1, 2, { lvl: 2 });
    assert.equal(battle.cast(caster, 0, { element }), true);
    assert.equal(caster.board.gems().filter(({ g }) => g.e === element).length, 13);
    assert.equal(caster.board.gems().filter(({ g }) => g.e === 'fuego').length, 1);
    assert.equal(popping.e, 'fuego');
    assert.equal(block.lvl, 2);
    assert.ok(battle.sides.slice(1).every(side => side.board.gems().length === 3));
    assert.ok(battle.sides.slice(1).every(side => side.board.gems().every(({ g }) => g.e === element)));
  }
});

test('Helliva limita la conversión a las fichas disponibles y valida el elemento', () => {
  const exact = battleFor('helliva'), exactCaster = prepareCast(exact, 2);
  exactCaster.board.grid.fill(null); exact.sides[1].board.grid.fill(null);
  for (let i = 0; i < 35; i++) exactCaster.board.grid[i] = exactCaster.board.newGem('fuego');
  assert.equal(exact.cast(exactCaster, 0, { element: 'agua' }), true);
  assert.equal(exactCaster.board.gems().filter(({ g }) => g.e === 'agua').length, 14);

  const battle = battleFor('helliva'), caster = prepareCast(battle, 2), rival = battle.sides[1];
  caster.board.grid.fill(null); rival.board.grid.fill(null);
  caster.board.grid[0] = caster.board.newGem('fuego');
  for (let i = 0; i < 10; i++) rival.board.grid[i] = rival.board.newGem('agua');
  assert.equal(battle.cast(caster, 0), false);
  assert.equal(battle.cast(caster, 0, { element: 'fuego' }), false);
  assert.equal(battle.cast(caster, 0, { x: 0, y: 0 }), false);
  assert.equal(caster.board.mana, 10);
  assert.equal(caster.cooldowns[0][1], 0);
  assert.equal(battle.cast(caster, 0, { element: 'luz' }), true);
  assert.equal(caster.board.grid[0].e, 'luz');
  assert.equal(caster.board.mana, 5);

  const aiBattle = battleFor('helliva'), ai = prepareCast(aiBattle, 2);
  ai.cfg.ai = 1;
  assert.equal(aiBattle.cast(ai, 0), true);
});

test('Helliva copia cuadros y barras válidos con un solo elemento y conserva sus propiedades', () => {
  const battle = battleFor('helliva'), caster = prepareCast(battle, 3), target = battle.sides[1].board;
  target.grid.fill(null);
  const square = putBlock(target, 0, 10, { element: 'agua', manaDrainOwner: 0, protectT: 1.5 });
  const bar = putBlock(target, 1, 10, { w: 3, lvl: 3, element: 'luz', only: 'agua', immune: 'fuego', freezeAfter: 2 });
  const covered = putBlock(target, 4, 10, { element: 'fuego', cover: 'oscuridad', burnDark: true, manaOwner: 0, manaTickIn: 4 });
  putBlock(target, 5, 10, { element: 'fuego' });
  putBlock(target, 6, 10, { element: 'agua', candyT: 3 });
  assert.equal(battle.cast(caster, 0), true);
  const copies = target.pending.map(item => item.spec);
  assert.equal(copies.length, 3);
  assert.deepEqual(copies.map(spec => spec.w), [1, 3, 1]);
  assert.ok(copies.every(spec => spec.lvl === 2));
  assert.ok(['agua', 'luz', 'oscuridad'].includes(copies[0].element));
  assert.ok(copies.every(spec => spec.element === copies[0].element && spec.cover === copies[0].element));
  assert.equal(copies[0].manaDrainOwner, 0);
  assert.equal(copies[0].protectT, 1.5);
  assert.equal(copies[1].only, 'agua');
  assert.equal(copies[1].immune, 'fuego');
  assert.equal(copies[1].freezeAfter, 2);
  assert.equal(copies[2].burnDark, true);
  assert.equal(copies[2].manaOwner, 0);
  assert.equal(copies[2].manaTickIn, 4);
  assert.equal(target.at(0, 10), square);
  assert.equal(target.at(1, 10), bar);
  assert.equal(target.at(4, 10), covered);
  target.grid.fill(null);
  assert.equal(target.spawn(copies[0]), true);
  const copy = target.at(copies[0].x, 0);
  assert.equal(copy.manaDrainOwner, 0);
  copy.protectT = 0;
  caster.board.mana = 0; target.mana = 10;
  target.unlock(copy, 1, undefined, true);
  assert.equal(caster.board.mana, 6);
  assert.equal(target.mana, 4);
});

test('Helliva necesita bloqueos válidos y respeta las defensas rivales', () => {
  const battle = battleFor('helliva'), caster = prepareCast(battle, 3), target = battle.sides[1].board;
  target.grid.fill(null);
  putBlock(target, 0, 10, { element: 'fuego' });
  assert.equal(battle.canCast(caster, 0), 'sin bloqueos rivales');
  assert.equal(battle.cast(caster, 0), false);
  assert.equal(caster.board.mana, 10);
  assert.equal(caster.cooldowns[0][2], 0);
  putBlock(target, 1, 10, { element: 'agua' });
  target.shieldT = 5;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(target.pending.length, 0);
  assert.ok(battle.events.some(event => event.t === 'denied' && event.why === 'shield'));

  const reflected = battleFor('helliva'), sender = prepareCast(reflected, 3), defender = reflected.sides[1].board;
  defender.grid.fill(null);
  putBlock(defender, 0, 11, { element: 'luz', immune: 'fuego' });
  defender.reflectT = 5;
  assert.equal(reflected.cast(sender, 0), true);
  assert.equal(sender.board.pending.length, 1);
  assert.equal(sender.board.pending[0].spec.immune, 'fuego');
});

test('las copias de Helliva y Exiss comparten un elemento en cada lanzamiento', () => {
  const battle = battleFor('exiss'), caster = prepareCast(battle, 2), target = battle.sides[1].board;
  caster.cfg.heroes[1] = makeHeroState('helliva');
  caster.lastAttacks[1] = { heroId: 'helliva', idx: 2, at: 0 };
  target.grid.fill(null);
  assert.equal(battle.canCast(caster, 0), 'sin bloqueos rivales');
  putBlock(target, 0, 11, { element: 'agua' });
  putBlock(target, 1, 11, { element: 'luz' });
  let picks = 0;
  battle.rng.pick = choices => choices[picks++ % choices.length];
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(target.pending.length, 4);
  assert.equal(picks, 1);
  assert.ok(target.pending.every(item => item.spec.element === 'agua' && item.spec.cover === 'agua'));

  const doubled = battleFor('helliva'), sender = prepareCast(doubled, 3), defender = doubled.sides[1].board;
  defender.grid.fill(null);
  putBlock(defender, 0, 11, { element: 'agua' });
  sender.board.dbl = true;
  let rolls = 0;
  doubled.rng.pick = choices => choices[rolls++ % choices.length];
  assert.equal(doubled.cast(sender, 0), true);
  assert.equal(defender.pending.length, 2);
  assert.equal(rolls, 1);
  assert.equal(defender.pending[0].spec.element, defender.pending[1].spec.element);
});

test('Helliva copia únicamente los bloqueos del rival seleccionado en equipos', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'helliva'), config('Dos', 'aodh'), 0, 7,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  battle.state = 'play';
  const caster = prepareCast(battle, 3), defaultTarget = battle.sides[1].board, selected = battle.sides[3].board;
  defaultTarget.grid.fill(null); selected.grid.fill(null);
  putBlock(defaultTarget, 0, 11, { element: 'agua' });
  assert.equal(battle.selectAlternate(caster), true);
  assert.equal(battle.canCast(caster, 0), 'sin bloqueos rivales');
  putBlock(selected, 1, 11, { w: 2, element: 'oscuridad' });
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(defaultTarget.pending.length, 0);
  assert.equal(selected.pending.length, 1);
  assert.equal(selected.pending[0].spec.w, 2);
});

test('Anela transforma todas las fichas del elemento indicado sin alterar las demás', () => {
  const battle = battleFor('anela', 1);
  const caster = prepareCast(battle, 2);
  const rival = battle.sides[1];
  for (const board of [caster.board, rival.board]) board.grid.fill(null);
  for (let x = 0; x < 7; x++) {
    rival.board.grid[rival.board.idx(x, 11)] = rival.board.newGem(x % 2 ? 'fuego' : 'agua');
    caster.board.grid[caster.board.idx(x, 11)] = caster.board.newGem(x % 2 ? 'luz' : 'oscuridad');
  }
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(rival.board.at(0, 11).e, 'agua');
  battle.time = rival.pendingPowers[0].at;
  battle.update(0);
  for (let x = 0; x < 7; x++) {
    const element = rival.board.at(x, 11).e;
    if (x % 2) assert.equal(element, 'fuego');
    else assert.ok(['fuego', 'luz', 'naturaleza', 'oscuridad'].includes(element));
  }
  prepareCast(battle, 3);
  assert.equal(battle.cast(caster, 0), true);
  for (let x = 0; x < 7; x++) assert.equal(caster.board.at(x, 11).e, x % 2 ? 'luz' : 'fuego');
});

test('Amarie y Círdan lanzan sus cantidades base de cuadros de luz', () => {
  for (const [id, counts] of [['amarie', [1, 2, 3]], ['cirdan', [1, 3]]]) {
    for (let tier = 1; tier <= counts.length; tier++) {
      const battle = battleFor(id), caster = prepareCast(battle, tier);
      assert.equal(battle.cast(caster, 0), true);
      const pending = battle.sides[1].board.pending;
      assert.equal(pending.length, counts[tier - 1]);
      assert.ok(pending.every(({ spec }) => spec.w === 1 && (tier === 1 && id === 'cirdan' || spec.cover === 'luz')));
      if (tier > 1) assert.equal(new Set(pending.map(({ spec }) => spec.x)).size, counts[tier - 1]);
    }
  }
});

test('Círdan envía una hilera simultánea de cuadros independientes y la defensa los neutraliza', () => {
  const battle = battleFor('cirdan'), caster = prepareCast(battle, 3), target = battle.sides[1].board;
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(target.pending.length, 1);
  const spec = target.pending[0].spec;
  assert.equal(spec.attackRow, true);
  assert.equal(spec.row.length, 7);
  assert.equal(new Set(spec.row.map(block => block.id)).size, 7);
  assert.ok(spec.row.every(block => block.kind === 'b' && block.w === 1 && block.cover === 'luz'));
  target.grid.fill(null);
  assert.equal(target.spawn(spec), true);
  assert.equal(target.blocks().length, 7);
  target.grid.fill(null);
  target.autoUnlT = 5;
  assert.equal(target.spawn(spec), true);
  assert.equal(target.blocks().length, 0);
});

test('Amadahy envía tres cuadros independientes por la misma columna y espera si está ocupada', () => {
  const battle = battleFor('amadahy'), caster = prepareCast(battle, 2), board = battle.sides[1].board;
  board.grid.fill(null);
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(board.pending.length, 3);
  const specs = board.pending.map(p => p.spec);
  assert.equal(new Set(specs.map(spec => spec.x)).size, 1);
  assert.ok(specs.every(spec => spec.w === 1 && spec.lvl === 1 && spec.fixedX && spec.element === 'agua'));
  const x = specs[0].x;
  board.grid[board.idx(x, 0)] = board.newGem('fuego');
  assert.equal(board.spawn(specs[0]), false);
  assert.equal(board.blocks().length, 0);
  board.grid[board.idx(x, 0)] = null;
  board.pending = [];
  for (const spec of specs) {
    assert.equal(board.spawn(spec), true);
    for (let i = 0; i < 15; i++) board.update(0.06);
  }
  const blocks = board.blocks();
  assert.equal(blocks.length, 3);
  assert.ok(blocks.every(block => block.x === x && block.w === 1));
  assert.deepEqual(blocks.map(block => block.y).sort((a, b) => a - b), [9, 10, 11]);

  const actual = battleFor('amadahy'), source = prepareCast(actual, 2), destination = actual.sides[1].board;
  destination.grid.fill(null);
  assert.equal(actual.cast(source, 0), true);
  for (let i = 0; i < 50; i++) destination.update(0.06);
  assert.equal(destination.pending.length, 0);
  assert.equal(destination.blocks().length, 3);
  assert.equal(new Set(destination.blocks().map(block => block.x)).size, 1);
});

test('hay personajes únicos por raza y los poderes pendientes no consumen maná', () => {
  assert.equal(HEROES.length, 76);
  assert.equal(new Set(HEROES.map(hero => hero.id)).size, 76);
  for (const race of ['humano', 'enano', 'elfoBlanco', 'elfoOscuro', 'orco']) {
    assert.equal(HEROES.filter(hero => hero.race === race).length, race === 'humano' ? 16 : 15);
  }
  const skill = HEROES.find(hero => hero.id === 'brenton').skills[2], effects = skill.fx;
  skill.fx = [];
  try {
    const battle = battleFor('brenton'), side = prepareCast(battle, 3);
    assert.equal(battle.canCast(side, 0), 'pendiente');
    assert.equal(battle.cast(side, 0), false);
    assert.equal(side.board.mana, 10);
    assert.equal(side.cooldowns[0][2], 0);
    const profile = newAccountProfile('Prueba');
    profile.cartasPersonajes.brenton = 5;
    assert.throws(() => applyAccountAction(profile, { type: 'upgrade_skill', hero: 'brenton', skill: 2 }), /pendiente/);
    assert.equal(profile.cartasPersonajes.brenton, 5);
  } finally { skill.fx = effects; }
});

test('Irvette convierte el elemento menos presente que realmente existe', () => {
  const battle = battleFor('irvette', 1), side = prepareCast(battle, 1), board = side.board;
  board.grid.fill(null);
  for (let x = 0; x < 5; x++) board.grid[board.idx(x, 11)] = board.newGem(x < 2 ? 'agua' : 'fuego');
  assert.equal(battle.cast(side, 0), true);
  assert.ok(board.gems().every(({ g }) => g.e === 'fuego'));
});

test('Nacilë distingue cuadros y barras al quitar un nivel', () => {
  const battle = battleFor('nacile'), side = prepareCast(battle, 1), board = side.board;
  board.grid.fill(null);
  const bar = putBlock(board, 0, 9, { w: 2, lvl: 2 });
  const square = putBlock(board, 3, 10, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(bar.lvl, 2);
  assert.equal(square.lvl, 1);
  prepareCast(battle, 2);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(bar.lvl, 1);
});

test('Bartar debilita todas las barras y transforma una barra completa en luz', () => {
  const battle = battleFor('bartar'), side = prepareCast(battle, 1), board = side.board;
  board.grid.fill(null);
  const first = putBlock(board, 0, 9, { w: 2, lvl: 2 });
  const second = putBlock(board, 3, 10, { w: 3, lvl: 2 });
  const square = putBlock(board, 6, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(first.lvl, 1);
  assert.equal(second.lvl, 1);
  assert.equal(square.lvl, 2);
  prepareCast(battle, 3);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 9).e, 'luz');
  assert.equal(board.at(1, 9).e, 'luz');
  assert.equal(board.at(3, 10), second);
  assert.equal(square.lvl, 2);
});

test('Angrod elimina fichas verdes y solo el segundo nivel de bloques de naturaleza', () => {
  const battle = battleFor('angrod'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const green = putBlock(board, 0, 10, { w: 2, lvl: 2, element: 'naturaleza', cover: 'naturaleza' });
  const simple = putBlock(board, 2, 10, { lvl: 1, element: 'naturaleza' });
  const fire = putBlock(board, 3, 10, { lvl: 2, element: 'fuego', cover: 'fuego' });
  board.grid[board.idx(0, 11)] = board.newGem('naturaleza');
  board.grid[board.idx(1, 11)] = board.newGem('agua');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 11), null);
  assert.equal(board.at(1, 11).e, 'agua');
  assert.equal(green.lvl, 1);
  assert.equal(simple.lvl, 1);
  assert.equal(fire.lvl, 2);
});

test('Keegan lanza tres cuadros protegidos que resisten hasta transcurrir tres segundos', () => {
  const battle = battleFor('keegan'), side = prepareCast(battle, 2), target = battle.sides[1].board;
  side.hero.lvl = 30;
  side.hero.sk[1] = 5;
  target.grid.fill(null);
  target.autoUnlT = 10;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pending.length, 3);
  assert.equal(new Set(target.pending.map(p => p.spec.x)).size, 3);
  assert.ok(target.pending.every(p => p.spec.w === 1 && p.spec.protectT === 3));
  const spec = target.pending[0].spec;
  target.pending.length = 0;
  assert.equal(target.spawn(spec), true);
  const block = target.blocks()[0];
  assert.equal(block.protectT, 3);
  assert.equal(target.unlock(block, 1, 'agua'), false);
  assert.equal(target.unlock(block, 1, undefined, true), false);
  target.update(2.99);
  assert.ok(block.protectT > 0);
  assert.equal(target.unlock(block), false);
  target.update(0.01);
  assert.equal(block.protectT, 0);
  assert.equal(target.unlock(block), true);
});

test('Keegan envía tres cuadros originales de fuego por columnas distintas y espera si están ocupadas', () => {
  const battle = battleFor('keegan'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  side.hero.lvl = 30; side.hero.sk[2] = 5;
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.pending.length, 3);
  assert.equal(new Set(board.pending.map(item => item.spec.x)).size, 3);
  assert.ok(board.pending.every(item => item.spec.w === 1 && item.spec.fixedX && item.spec.burnDark));
  const spec = board.pending[0].spec;
  const blocker = board.newGem('agua');
  board.grid[board.idx(spec.x, 0)] = blocker;
  assert.equal(board.spawn(spec), false);
  assert.equal(board.at(spec.x, 0), blocker);
  board.grid[board.idx(spec.x, 0)] = null;
  assert.equal(board.spawn(spec), true);
  assert.equal(board.at(spec.x, 0).burnDark, true);
});

test('los cuadros originales de Keegan convierten contactos ortogonales repetidos sin producir cadenas', () => {
  const board = battleFor('keegan').sides[1].board;
  board.grid.fill(null);
  const original = putBlock(board, 3, 5, { burnDark: true, element: 'fuego' });
  for (const [x, y] of [[3, 4], [2, 5], [4, 5], [3, 6], [2, 4], [1, 5]]) {
    board.grid[board.idx(x, y)] = board.newGem('oscuridad');
  }
  board.update(0);
  for (const [x, y] of [[3, 4], [2, 5], [4, 5], [3, 6]]) {
    const block = board.at(x, y);
    assert.equal(block.kind, 'b');
    assert.equal(block.element, 'fuego');
    assert.equal(block.burnDark, undefined);
  }
  assert.equal(board.at(2, 4).kind, 'g');
  assert.equal(board.at(1, 5).kind, 'g');
  assert.equal(board.unlock(board.at(3, 4)), true);
  board.grid[board.idx(3, 4)] = board.newGem('oscuridad');
  board.update(0);
  assert.equal(board.at(3, 4).kind, 'b');
  assert.equal(board.unlock(original), true);
  board.grid[board.idx(3, 4)] = board.newGem('oscuridad');
  board.update(0);
  assert.equal(board.at(3, 4).kind, 'g');
});

test('el fuego de Keegan detecta contacto durante cada paso de caída y respeta fichas que desaparecen', () => {
  const board = battleFor('keegan').sides[1].board;
  board.grid.fill(null);
  const original = putBlock(board, 3, 0, { burnDark: true });
  const dark = board.newGem('oscuridad'); dark.vineT = 5;
  board.grid[board.idx(2, 2)] = dark;
  putBlock(board, 2, 3);
  board.update(0.11);
  assert.equal(original.y, 2);
  assert.equal(board.at(2, 2).kind, 'b');
  const popping = board.newGem('oscuridad');
  popping.pop = 1;
  board.grid[board.idx(4, 2)] = popping;
  board.update(0);
  assert.equal(board.at(4, 2), popping);
});

test('el fuego de Keegan se conserva al reflejarlo, devolverlo y repetirlo con Exiss', () => {
  const attack = battleFor('keegan'), source = prepareCast(attack, 3);
  attack.sides[1].board.reflectT = 5;
  assert.equal(attack.cast(source, 0), true);
  assert.equal(source.board.pending.length, 3);
  assert.ok(source.board.pending.every(item => item.spec.burnDark));

  const returned = battleFor('narie'), defender = prepareCast(returned, 1);
  defender.board.grid.fill(null);
  putBlock(defender.board, 0, 11, { burnDark: true, element: 'fuego' });
  assert.equal(returned.cast(defender, 0, { x: 0, y: 11 }), true);
  assert.equal(returned.sides[1].board.pending[0].spec.burnDark, true);

  const copied = battleFor('exiss'), side = prepareCast(copied, 2);
  side.cfg.heroes[1] = makeHeroState('keegan');
  side.lastAttacks[1] = { heroId: 'keegan', idx: 2, at: 0 };
  assert.equal(copied.cast(side, 0), true);
  assert.equal(copied.sides[1].board.pending.length, 6);
  assert.ok(copied.sides[1].board.pending.every(item => item.spec.burnDark && item.spec.element === 'fuego'));
});

test('los cuadros protegidos detienen la rotura propagada por combinaciones', () => {
  const battle = battleFor('keegan'), board = battle.sides[1].board;
  board.grid.fill(null);
  for (let x = 0; x < 3; x++) board.grid[board.idx(x, H - 1)] = board.newGem('agua');
  const protectedBlock = putBlock(board, 3, H - 1, { protectT: 3 });
  const behind = putBlock(board, 4, H - 1);
  board.update(0);
  assert.equal(board.at(3, H - 1), protectedBlock);
  assert.equal(board.at(4, H - 1), behind);
});

test('Nerea lanza tres cuadros de hielo y congela una ficha vecina durante tres segundos', () => {
  const battle = battleFor('nerea'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  side.hero.lvl = 30; side.hero.sk[2] = 5;
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.pending.length, 3);
  assert.equal(new Set(board.pending.map(item => item.spec.x)).size, 3);
  assert.ok(board.pending.every(item => item.spec.w === 1 && item.spec.lvl === 2 &&
    item.spec.cover === 'agua' && item.spec.freezeAfter === 3));
  const spec = { ...board.pending[0].spec, x: 2 };
  board.pending.length = 0;
  assert.equal(board.spawn(spec), true);
  const block = board.blocks()[0];
  board.grid[board.idx(block.x, block.y)] = null;
  block.y = 10; board.grid[board.idx(block.x, block.y)] = block;
  const gem = board.newGem('luz');
  board.grid[board.idx(2, 11)] = gem;
  board.update(2.99);
  assert.equal(gem.frozen, 0);
  assert.equal(board.unlock(block), true);
  board.update(0.01);
  assert.equal(block.freezeAfter, 0);
  assert.equal(gem.frozen, 3);
  assert.equal(board.canSwap(2, 11, 1, 0), false);
  board.update(2.99);
  assert.ok(gem.frozen > 0);
  board.update(0.01);
  assert.ok(gem.frozen < 1e-9);
});

test('el hielo de Nerea no se activa al liberarlo antes ni espera si no hay fichas vecinas', () => {
  const board = battleFor('nerea').sides[1].board;
  board.grid.fill(null);
  const gem = board.newGem('luz');
  board.grid[board.idx(1, 11)] = gem;
  const broken = putBlock(board, 1, 10, { lvl: 2, freezeAfter: 3 });
  board.unlock(broken, 1, undefined, true);
  board.update(3);
  assert.equal(gem.frozen, 0);
  board.grid.fill(null);
  const isolated = putBlock(board, 0, 11, { lvl: 2, freezeAfter: 3 });
  board.update(3);
  assert.equal(isolated.freezeAfter, 0);
  const later = board.newGem('agua');
  board.grid[board.idx(1, 11)] = later;
  board.update(1);
  assert.equal(later.frozen, 0);
});

test('cada cuadro de Nerea congela solo una ficha adyacente, incluidas las diagonales', () => {
  const board = battleFor('nerea').sides[1].board;
  board.grid.fill(null);
  putBlock(board, 2, 10, { lvl: 2, freezeAfter: 3 });
  const neighbors = ['agua', 'fuego', 'luz'].map((element, index) => {
    const gem = board.newGem(element);
    board.grid[board.idx(index + 1, 11)] = gem;
    return gem;
  });
  const distant = board.newGem('oscuridad');
  board.grid[board.idx(5, 11)] = distant;
  board.rng.int = () => 0;
  board.update(3);
  assert.equal(neighbors[0].frozen, 3);
  assert.equal(neighbors.filter(gem => gem.frozen > 0).length, 1);
  assert.equal(distant.frozen, 0);
});

test('Candance prioriza tres cuadros separados incluso si el primero impediría elegirlos', () => {
  const battle = battleFor('candance'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const center = putBlock(board, 1, 0, { lvl: 2 });
  const left = putBlock(board, 0, 1, { lvl: 2 });
  const right = putBlock(board, 2, 1, { lvl: 2 });
  const far = putBlock(board, 5, 1, { lvl: 2 });
  battle.rng.shuffle = items => items;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(center.lvl, 2);
  assert.equal(left.lvl, 1);
  assert.equal(right.lvl, 1);
  assert.equal(far.lvl, 1);
});

test('Candance completa hasta tres con cuadros juntos y respeta barras y protección', () => {
  for (const count of [1, 2, 3]) {
    const battle = battleFor('candance'), side = prepareCast(battle, 2), board = side.board;
    board.grid.fill(null);
    const squares = Array.from({ length: count }, (_, x) => putBlock(board, x, 11, { lvl: 2 }));
    const protectedBlock = putBlock(board, 4, 11, { lvl: 2, protectT: 3 });
    const bar = putBlock(board, 5, 11, { w: 2, lvl: 2 });
    assert.equal(battle.cast(side, 0), true);
    assert.ok(squares.every(block => block.lvl === 1));
    assert.equal(protectedBlock.lvl, 2);
    assert.equal(bar.lvl, 2);
  }
});

test('Candance elige aleatoriamente cuando hay más de tres cuadros separados', () => {
  for (const [reverse, expected] of [[false, [1, 1, 1, 2]], [true, [2, 1, 1, 1]]]) {
    const battle = battleFor('candance'), side = prepareCast(battle, 2), board = side.board;
    board.grid.fill(null);
    const squares = [0, 2, 4, 6].map(x => putBlock(board, x, 11, { lvl: 2 }));
    battle.rng.shuffle = items => reverse ? items.reverse() : items;
    assert.equal(battle.cast(side, 0), true);
    assert.deepEqual(squares.map(block => block.lvl), expected);
  }
});

test('Candance no consume recursos cuando no hay cuadros disponibles', () => {
  const battle = battleFor('candance'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  putBlock(board, 0, 11, { lvl: 2, protectT: 3 });
  putBlock(board, 2, 11, { w: 2, lvl: 2 });
  assert.equal(battle.canCast(side, 0), 'sin cuadros');
  assert.equal(battle.cast(side, 0), false);
  assert.equal(board.mana, 10);
  assert.equal(side.cooldowns[0][1], 0);
});

test('cada don de Kirië regenera maná cada cinco segundos y deja de hacerlo al liberarse', () => {
  const battle = battleFor('kirie'), side = prepareCast(battle, 2), board = battle.sides[1].board;
  side.hero.lvl = 30; side.hero.sk[1] = 5;
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.pending.length, 3);
  assert.equal(new Set(board.pending.map(item => item.spec.x)).size, 3);
  assert.ok(board.pending.every(item => item.spec.w === 1 && item.spec.manaOwner === 0 && item.spec.manaTickIn === 5));
  const specs = board.pending.map(item => item.spec);
  board.pending.length = 0;
  for (const spec of specs) {
    assert.equal(board.spawn(spec), true);
    const block = board.at(spec.x, 0);
    board.grid[board.idx(block.x, 0)] = null;
    block.y = 11; board.grid[board.idx(block.x, 11)] = block;
  }
  side.board.mana = 0;
  battle.gainMana(side, 1);
  const amount = side.board.mana;
  side.board.mana = 0;
  board.update(4.99);
  assert.equal(side.board.mana, 0);
  board.update(0.01);
  assert.ok(Math.abs(side.board.mana - 3 * amount) < 1e-8);
  const blocks = board.blocks();
  assert.ok(blocks.every(block => block.manaTickIn > 0 && block.manaTickIn <= 5));
  board.unlock(blocks[0]);
  board.update(5);
  assert.ok(Math.abs(side.board.mana - 5 * amount) < 1e-8);
  side.board.mana = 9.9;
  board.update(5);
  assert.equal(side.board.mana, 10);
});

test('los dones no producen maná en tránsito ni al ser reflejados al tablero propio', () => {
  const battle = battleFor('kirie'), side = prepareCast(battle, 2), rival = battle.sides[1];
  rival.board.reflectT = 10;
  assert.equal(battle.cast(side, 0), true);
  side.board.mana = 0;
  assert.equal(side.board.pending.length, 3);
  assert.ok(side.board.pending.every(item => item.spec.manaOwner === 0 && item.spec.manaTickIn === 5));
  side.board.grid.fill(null);
  side.board.update(0.5);
  assert.equal(side.board.mana, 0);
  assert.ok(side.board.pending.every(item => item.spec.manaTickIn === 5));
  side.board.update(1);
  const blocks = side.board.blocks();
  assert.equal(blocks.length, 3);
  side.board.update(5);
  assert.equal(side.board.mana, 0);
  assert.ok(blocks.every(block => block.manaTickIn === 5));
});

test('los dones se pausan, no generan maná en tableros aliados y conservan el tiempo al devolverse', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'kirie'), config('Dos', 'eira'), 0, 7,
    [config('Tres', 'eira'), config('Cuatro', 'eira')]);
  battle.state = 'play';
  const owner = battle.sides[0], enemy = battle.sides[1].board, ally = battle.sides[2].board;
  owner.board.mana = 0; enemy.grid.fill(null); ally.grid.fill(null);
  const alliedBlock = putBlock(ally, 0, 11, { manaOwner: 0, manaTickIn: 2 });
  ally.update(4);
  assert.equal(owner.board.mana, 0);
  assert.equal(alliedBlock.manaTickIn, 2);
  const enemyBlock = putBlock(enemy, 0, 11, { manaOwner: 0, manaTickIn: 2 });
  battle.paused = true;
  battle.update(10);
  assert.equal(enemyBlock.manaTickIn, 2);
  battle.paused = false;
  enemy.update(2);
  assert.ok(owner.board.mana > 0);
  assert.equal(enemyBlock.manaTickIn, 5);

  const returning = battleFor('narie'), caster = prepareCast(returning, 1);
  caster.board.grid.fill(null);
  putBlock(caster.board, 0, 11, { manaOwner: 1, manaTickIn: 2.5 });
  assert.equal(returning.cast(caster, 0, { x: 0, y: 11 }), true);
  assert.equal(returning.sides[1].board.pending[0].spec.manaOwner, 1);
  assert.equal(returning.sides[1].board.pending[0].spec.manaTickIn, 2.5);
});

test('Exiss repite los dones de Kirië atribuyendo la regeneración a su propio jugador', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), board = battle.sides[1].board;
  side.cfg.heroes[1] = makeHeroState('kirie');
  side.lastAttacks[1] = { heroId: 'kirie', idx: 1, at: 0 };
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.pending.length, 6);
  assert.ok(board.pending.every(item => item.spec.manaOwner === 0 && item.spec.manaTickIn === 5 && item.spec.element === 'naturaleza'));
});

test('el temporizador del hielo se pausa y se conserva al devolverlo o copiarlo con Exiss', () => {
  const battle = battleFor('narie'), side = prepareCast(battle, 1), board = side.board;
  board.grid.fill(null);
  const block = putBlock(board, 0, 11, { freezeAfter: 2.25, lvl: 2 });
  battle.paused = true;
  battle.update(3);
  assert.equal(block.freezeAfter, 2.25);
  battle.paused = false;
  assert.equal(battle.cast(side, 0, { x: 0, y: 11 }), true);
  assert.equal(battle.sides[1].board.pending[0].spec.freezeAfter, 2.25);

  const copy = battleFor('exiss'), caster = prepareCast(copy, 2), rival = copy.sides[1].board;
  caster.cfg.heroes[1] = makeHeroState('nerea');
  caster.lastAttacks[1] = { heroId: 'nerea', idx: 2, at: 0 };
  assert.equal(copy.cast(caster, 0), true);
  assert.equal(rival.pending.length, 6);
  assert.ok(rival.pending.every(item => item.spec.freezeAfter === 3 && item.spec.element === 'agua'));
});

test('Aithne duplica únicamente los cuadros de fuego rivales conservando sus propiedades', () => {
  const battle = battleFor('aithne'), side = prepareCast(battle, 2), target = battle.sides[1].board;
  target.grid.fill(null);
  const fire = putBlock(target, 0, 11, { element: 'fuego', immune: 'oscuridad', protectT: 1.5 });
  const covered = putBlock(target, 1, 11, { lvl: 2, element: 'agua', cover: 'fuego', only: 'agua' });
  putBlock(target, 2, 11, { element: 'agua' });
  putBlock(target, 3, 11, { w: 2, element: 'fuego' });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pending.length, 2);
  const [first, second] = target.pending.map(p => p.spec);
  assert.deepEqual([first.w, first.lvl, first.element, first.immune, first.x], [1, 1, 'fuego', 'oscuridad', 0]);
  assert.equal(first.protectT, 1.5);
  assert.deepEqual([second.w, second.lvl, second.element, second.cover, second.only, second.x], [1, 2, 'agua', 'fuego', 'agua', 1]);
  assert.equal(target.at(0, 11), fire);
  assert.equal(target.at(1, 11), covered);
});

test('Avivar no inventa ataques sin cuadros de fuego y respeta los escudos', () => {
  for (const shield of [false, true]) {
    const battle = battleFor('aithne'), side = prepareCast(battle, 2), target = battle.sides[1].board;
    target.grid.fill(null);
    if (shield) {
      putBlock(target, 0, 11, { element: 'fuego' });
      target.shieldT = 5;
    } else putBlock(target, 0, 11, { element: 'agua' });
    assert.equal(battle.cast(side, 0), true);
    assert.equal(target.pending.length, 0);
    assert.equal(battle.events.some(event => event.t === 'denied' && event.why === 'shield'), shield);
  }
});

test('la forja de Aithne cuenta el fuego de todos los tableros y prioriza cuadros separados', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'aithne'), config('Dos', 'eira'), 0, 7,
    [config('Tres', 'eira'), config('Cuatro', 'eira')]);
  battle.state = 'play';
  const side = prepareCast(battle, 3), target = battle.sides[1];
  for (const member of battle.sides) member.board.grid.fill(null);
  const corners = [[0, 5], [2, 5], [0, 7], [2, 7]];
  for (const [x, y] of [...corners, [1, 6]]) target.board.grid[target.board.idx(x, y)] = target.board.newGem('fuego');
  target.board.grid[target.board.idx(6, 11)] = target.board.newGem('agua');
  const otherFire = [[0, 3], [2, 3], [4, 3], [6, 3], [0, 5], [2, 5], [4, 5], [6, 5], [0, 7]];
  for (const member of [battle.sides[0], battle.sides[2], battle.sides[3]]) {
    for (const [x, y] of otherFire) member.board.grid[member.board.idx(x, y)] = member.board.newGem('fuego');
  }
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.board.blocks().length, 0);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const blocks = target.board.blocks();
  assert.equal(blocks.length, 4);
  assert.ok(corners.every(([x, y]) => target.board.at(x, y).kind === 'b'));
  assert.ok(blocks.every(block => block.w === 1 && block.element === 'fuego' && block.cover === 'fuego'));
  assert.equal(target.board.at(1, 6).e, 'fuego');
  assert.equal(target.board.at(6, 11).e, 'agua');
});

test('la forja completa con fichas juntas y no supera las fichas de fuego disponibles', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'aithne'), config('Dos', 'eira'), 0, 7,
    [config('Tres', 'eira'), config('Cuatro', 'eira')]);
  battle.state = 'play';
  const side = prepareCast(battle, 3), target = battle.sides[1];
  for (const member of battle.sides) member.board.grid.fill(null);
  const adjacent = [[0, 10], [1, 10], [0, 11]];
  for (const [x, y] of adjacent) target.board.grid[target.board.idx(x, y)] = target.board.newGem('fuego');
  const otherFire = [[0, 3], [2, 3], [4, 3], [6, 3], [0, 5], [2, 5]];
  for (const member of [battle.sides[0], battle.sides[2], battle.sides[3]]) {
    for (const [x, y] of otherFire) member.board.grid[member.board.idx(x, y)] = member.board.newGem('fuego');
  }
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(target.board.blocks().length, 3);
  assert.ok(adjacent.every(([x, y]) => target.board.at(x, y).kind === 'b'));
});

test('la forja ignora fichas que desaparecen y no inventa objetivos enemigos', () => {
  const battle = battleFor('aithne'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  side.board.grid.fill(null); board.grid.fill(null);
  const disappearing = board.newGem('fuego');
  disappearing.pop = 1;
  board.grid[board.idx(0, 11)] = disappearing;
  board.grid[board.idx(1, 11)] = board.newGem('agua');
  side.board.grid[side.board.idx(0, 11)] = side.board.newGem('fuego');
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 0);
  assert.equal(board.at(0, 11), disappearing);
  assert.equal(board.at(1, 11).e, 'agua');
});

test('Exiss repite la forja de Aithne recalculando el fuego antes de cada conversión', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1];
  side.cfg.heroes[1] = makeHeroState('aithne');
  side.lastAttacks[1] = { heroId: 'aithne', idx: 2, at: 0 };
  side.board.grid.fill(null); target.board.grid.fill(null);
  const positions = [[0, 3], [2, 3], [4, 3], [6, 3], [0, 5], [2, 5]];
  for (const [x, y] of positions.slice(0, 5)) side.board.grid[side.board.idx(x, y)] = side.board.newGem('fuego');
  for (const [x, y] of positions) target.board.grid[target.board.idx(x, y)] = target.board.newGem('fuego');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(target.board.blocks().length, 3);
  assert.ok(target.board.blocks().every(block => block.element === 'fuego'));
});

test('Bewegliono cuenta solo cuadros de luz rivales y limpia sus propias fichas verdes', () => {
  const battle = battleFor('bewegliono'), side = prepareCast(battle, 2), own = side.board, enemy = battle.sides[1].board;
  own.grid.fill(null); enemy.grid.fill(null);
  putBlock(enemy, 0, 11, { element: 'luz' });
  putBlock(enemy, 1, 11, { cover: 'luz' });
  putBlock(enemy, 2, 11, { w: 2, element: 'luz' });
  putBlock(enemy, 4, 11, { element: 'fuego' });
  putBlock(own, 0, 10, { element: 'luz' });
  own.grid[own.idx(1, 11)] = own.newGem('naturaleza');
  own.grid[own.idx(2, 11)] = own.newGem('fuego');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(enemy.pending.length, 4);
  assert.ok(enemy.pending.every(({ spec }) => spec.element === 'luz'));
  prepareCast(battle, 3);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(own.at(1, 11), null);
  assert.equal(own.at(2, 11).e, 'fuego');
  const empty = battleFor('bewegliono'), caster = prepareCast(empty, 2);
  empty.sides[1].board.grid.fill(null);
  assert.equal(empty.cast(caster, 0), true);
  assert.equal(empty.sides[1].board.pending.length, 0);
});

test('Khersiwë convierte todas las fichas de luz rivales incluso mientras caen', () => {
  const battle = battleFor('khersiwe'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  board.grid[board.idx(0, 11)] = board.newGem('luz');
  board.grid[board.idx(1, 8)] = board.newGem('luz');
  board.grid[board.idx(2, 11)] = board.newGem('fuego');
  putBlock(board, 6, 11, { id: 100000 });
  battle.rng.int = () => 0;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 11).kind, 'g');
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.at(0, 11).kind, 'b');
  assert.equal(board.at(1, 8).kind, 'b');
  assert.notEqual(board.at(0, 11).id, board.at(1, 8).id);
  assert.notEqual(board.at(0, 11).id, 100000);
  assert.notEqual(board.at(1, 8).id, 100000);
  assert.equal(board.at(2, 11).e, 'fuego');
});

test('Tharsus libera solo los bloqueos de luz, incluidas barras y varios niveles', () => {
  const battle = battleFor('tharsus'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  putBlock(board, 0, 10, { w: 2, lvl: 2, element: 'luz' });
  putBlock(board, 2, 10, { lvl: 1, cover: 'luz' });
  const other = putBlock(board, 3, 10, { lvl: 2, element: 'fuego' });
  assert.equal(battle.cast(side, 0), true);
  for (let x = 0; x < 3; x++) assert.equal(board.at(x, 10).kind, 'g');
  assert.equal(board.at(3, 10), other);
  assert.equal(other.lvl, 2);
});

test('Amadahy lanza siete cuadros separados en una sola hilera', () => {
  const battle = battleFor('amadahy'), side = prepareCast(battle, 3), target = battle.sides[1].board;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pending.length, 1);
  const row = target.pending[0].spec.row;
  assert.equal(row.length, 7);
  assert.equal(new Set(row.map(block => block.id)).size, 7);
  assert.ok(row.every(block => block.w === 1 && block.element === 'agua'));
});

test('Valya calcula sus ataques según el déficit respecto al promedio de elementos', () => {
  for (const [total, leaves, expected] of [[20, 2, 5], [20, 4, 0], [20, 0, 10], [0, 0, 0]]) {
    const battle = battleFor('valya'), side = prepareCast(battle, 2), board = side.board;
    board.grid.fill(null);
    for (let i = 0; i < total; i++) board.grid[i] = board.newGem(i < leaves ? 'naturaleza' : 'agua');
    assert.equal(battle.cast(side, 0), true);
    assert.equal(battle.sides[1].board.pending.length, expected, `total=${total}, naturaleza=${leaves}`);
  }
});

test('Indis convierte los cuadros rivales en luz sin alterar barras ni su resistencia', () => {
  const battle = battleFor('indis'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  const square = putBlock(board, 0, 11, { lvl: 2, element: 'fuego', immune: 'agua' });
  const bar = putBlock(board, 1, 11, { w: 2, element: 'oscuridad' });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(square.element, 'fuego');
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(square.element, 'luz');
  assert.equal(square.cover, 'luz');
  assert.equal(square.lvl, 2);
  assert.equal(square.immune, 'agua');
  assert.equal(bar.element, 'oscuridad');
});

test('Caranthir duplica solo ataques de combos con oscuridad mientras dura su poder', () => {
  for (const [elements, expires, expected] of [
    [{ oscuridad: 4 }, false, 2],
    [{ oscuridad: 3, fuego: 3 }, false, 2],
    [{ fuego: 4 }, false, 1],
    [{ oscuridad: 4 }, true, 1],
  ]) {
    const battle = battleFor('caranthir'), side = prepareCast(battle, 2), board = side.board;
    board.grid.fill(null);
    assert.equal(battle.cast(side, 0), true);
    assert.equal(board.darkComboT, 5);
    if (expires) board.darkComboT = 0.01;
    board.comboAcc = Object.values(elements).reduce((a, b) => a + b, 0);
    board.chain = 1; board.comboElems = elements; board.quiet = 0.6;
    board.update(expires ? 0.02 : 0);
    const pending = battle.sides[1].board.pending;
    assert.equal(pending.length, expected);
    assert.equal(pending[0].power, undefined);
    if (expected === 2) assert.deepEqual(pending[1].power, { heroId: 'caranthir', idx: 1 });
  }
});

test('Percival espera una combinación de agua y envía el ataque normal y uno doble solo una vez', () => {
  const battle = battleFor('percival'), side = prepareCast(battle, 3), board = side.board;
  const target = battle.sides[1].board;
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.waterCombo, true);

  const combo = (elements) => {
    board.comboAcc = Object.values(elements).reduce((a, b) => a + b, 0);
    board.chain = 1; board.comboElems = elements; board.quiet = 0.6;
    board.update(0);
  };
  combo({ fuego: 4 });
  assert.equal(board.waterCombo, true);
  assert.equal(target.pending.length, 1);
  target.pending.length = 0;
  battle.setActive(side, 1);
  combo({ agua: 3, fuego: 3 });
  assert.equal(board.waterCombo, false);
  assert.equal(target.pending.length, 2);
  assert.equal(target.pending[0].spec.w, 3);
  assert.equal(target.pending[0].spec.lvl, 1);
  assert.equal(target.pending[1].spec.w, 3);
  assert.equal(target.pending[1].spec.lvl, 2);
  assert.equal(target.pending[1].spec.cover, 'agua');
  assert.deepEqual(target.pending[1].power, { heroId: 'percival', idx: 2 });
  target.pending.length = 0;
  combo({ agua: 4 });
  assert.equal(target.pending.length, 1);
});

test('Marea se activa con tres fichas de agua reales y se consume si el rival bloquea', () => {
  for (const shield of [false, true]) {
    const battle = battleFor('percival'), side = prepareCast(battle, 3), board = side.board;
    const target = battle.sides[1].board;
    board.grid.fill(null);
    for (let x = 0; x < 3; x++) board.grid[board.idx(x, H - 1)] = board.newGem('agua');
    target.shieldT = shield ? 10 : 0;
    assert.equal(battle.cast(side, 0), true);
    for (let i = 0; i < 15; i++) board.update(0.1);
    assert.equal(board.waterCombo, false);
    assert.equal(target.pending.length, shield ? 0 : 2);
    if (!shield) assert.deepEqual(target.pending.map(p => [p.spec.w, p.spec.lvl]), [[3, 1], [3, 2]]);
  }
});

test('Irvette convierte todos los bloqueos de la fila con más casillas de bloqueo', () => {
  const battle = battleFor('irvette'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const other = putBlock(board, 0, 9, { w: 2, lvl: 2 });
  putBlock(board, 0, 10, { w: 2, lvl: 2 });
  putBlock(board, 3, 10, { lvl: 1 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 9), other);
  for (const x of [0, 1, 3]) assert.equal(board.at(x, 10).kind, 'g');
});

test('Irvette devuelve el último bloque que aterrizó, conservando sus propiedades', () => {
  const battle = battleFor('irvette'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, x: 0, element: 'agua' }), true);
  board.update(0.7);
  const first = board.at(0, H - 1);
  assert.equal(board.lastLanded(), first);
  assert.equal(board.spawn({ w: 2, x: 3, lvl: 2, element: 'fuego', immune: 'luz' }), true);
  const second = board.at(3, 0);
  assert.equal(board.lastLanded(), first);
  board.update(0.7);
  assert.equal(board.lastLanded(), second);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, H - 1), first);
  assert.equal(board.at(3, H - 1), null);
  assert.equal(board.at(4, H - 1), null);
  assert.equal(board.lastLanded(), null);
  assert.deepEqual(battle.sides[1].board.pending[0].spec,
    { w: 2, lvl: 2, cover: undefined, element: 'fuego', only: undefined, immune: 'luz', x: 3 });
});

test('Irvette no devuelve un bloque que todavía no ha aterrizado', () => {
  const battle = battleFor('irvette'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 1, x: 0 }), true);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.blocks().length, 1);
  assert.equal(battle.sides[1].board.pending.length, 0);
});

test('Isildor pierde ataques en tránsito durante cinco segundos sin alterar el último ataque recibido', () => {
  const battle = battleFor('isildor'), side = prepareCast(battle, 2), rival = battle.sides[1];
  side.board.grid.fill(null);
  const gem = side.board.newGem('fuego');
  side.board.grid[side.board.idx(0, H - 1)] = gem;
  side.board.lastIn = [{ w: 2, element: 'luz' }];
  battle.send(rival, [{ w: 1, element: 'agua' }]);
  assert.equal(battle.cast(side, 0), true);
  rival.board.mana = 10;
  assert.equal(battle.cast(rival, 1), true);
  for (let i = 0; i < 30; i++) battle.update(0.05);
  assert.equal(side.board.pending.length, 0);
  assert.equal(side.pendingPowers.length, 0);
  assert.equal(side.board.blocks().length, 0);
  assert.equal(gem.frozen, 0);
  assert.deepEqual(side.board.lastIn, [{ w: 2, element: 'luz' }]);
  for (let i = 0; i < 72; i++) battle.update(0.05);
  assert.equal(side.board.evasionT, 0);
  battle.send(rival, [{ w: 1, element: 'agua' }], 0);
  battle.update(0.05);
  assert.equal(side.board.blocks().length, 1);
  assert.deepEqual(side.board.lastIn, [{ w: 1, element: 'agua' }]);
});

test('la invisibilidad de Isildor no bloquea la ayuda recibida de un compañero', () => {
  const config = (name, id) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(id), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'isildor'), config('Dos', 'eira'), 0, 1,
    [config('Tres', 'eira'), config('Cuatro', 'eira')]);
  battle.state = 'play';
  const side = prepareCast(battle, 2), ally = battle.sides[2].board;
  side.board.grid.fill(null); ally.grid.fill(null);
  ally.grid[ally.idx(0, H - 1)] = ally.newGem('agua');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(battle.helpAlly(side), true);
  for (let i = 0; i < 24; i++) battle.update(0.05);
  assert.equal(side.board.pending.length, 0);
  assert.ok(side.board.gems().some(({ g }) => g.e === 'agua'));
});

test('la hilera lunar desplaza las fichas y reemplaza los bloques inferiores', () => {
  const battle = battleFor('isildor'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null);
  const gem = board.newGem('agua');
  board.grid[board.idx(1, H - 1)] = gem;
  const old = putBlock(board, 3, H - 1, { w: 2, lvl: 2, element: 'fuego' });
  const above = putBlock(board, 3, H - 2, { w: 2, lvl: 2, element: 'luz' });
  const nextRow = board.nextRow;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.pending[0].spec.bottomRow, true);
  assert.ok(battle.events.filter(event => event.t === 'cast' || event.t === 'attack').every(event => event.silent === true));
  for (let i = 0; i < 22; i++) battle.update(0.05);
  const bottom = Array.from({ length: 7 }, (_, x) => board.at(x, H - 1));
  assert.ok(bottom.every(block => block?.kind === 'b' && block.w === 1 && block.element === 'oscuridad'));
  assert.equal(new Set(bottom).size, 7);
  assert.equal(board.at(1, H - 2), gem);
  assert.equal(board.at(3, H - 3), above);
  assert.equal(board.at(4, H - 3), above);
  assert.ok(!board.blocks().includes(old));
  assert.equal(board.nextRow, nextRow);
});

test('la hilera lunar espera espacio en la fila superior y respeta la defensa', () => {
  const battle = battleFor('isildor'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null);
  const upper = board.newGem('agua');
  board.grid[board.idx(0, 0)] = upper;
  assert.equal(battle.cast(side, 0), true);
  const attack = board.pending[0];
  assert.equal(board.spawn(attack.spec), false);
  assert.equal(board.at(0, 0), upper);
  board.grid[board.idx(0, 0)] = null;
  board.autoUnlT = 1;
  assert.equal(board.spawn(attack.spec), true);
  assert.equal(board.blocks().length, 0);
});

test('la invisibilidad también desvía la hilera lunar', () => {
  const battle = battleFor('isildor'), side = prepareCast(battle, 2), rival = battle.sides[1];
  rival.cfg.heroes[0] = makeHeroState('isildor');
  rival.staff[0] = [3]; rival.board.mana = 10;
  side.board.grid.fill(null);
  const gem = side.board.newGem('agua');
  side.board.grid[side.board.idx(1, H - 1)] = gem;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(battle.cast(rival, 0), true);
  for (let i = 0; i < 24; i++) battle.update(0.05);
  assert.equal(side.board.pending.length, 0);
  assert.equal(side.board.at(1, H - 1), gem);
  assert.equal(side.board.blocks().length, 0);
});

test('la invisibilidad termina exactamente al vencer y no elimina los ataques posteriores', () => {
  const battle = battleFor('isildor'), side = battle.sides[0], rival = battle.sides[1];
  side.board.grid.fill(null);
  side.board.evasionT = 0.1;
  battle.send(rival, [{ w: 1, x: 0 }], 0.099);
  battle.send(rival, [{ w: 1, x: 2 }], 0.1);
  side.pendingPowers.push({ at: 0.099, from: rival.id, fx: { o: 'frz', t: 10 }, multiplier: 1, power: { heroId: 'eira', idx: 1 } });
  side.pendingPowers.push({ at: 0.1, from: rival.id, fx: { o: 'frz', t: 2 }, multiplier: 1, power: { heroId: 'eira', idx: 1 } });
  battle.update(0.05);
  battle.update(0.05);
  assert.equal(side.board.evasionT, 0);
  assert.equal(side.board.blocks().length, 1);
  assert.equal(side.board.blocks()[0].x, 2);
  assert.equal(side.board.frozenT, 2);
});

test('los contraataques registran únicamente las partes del ataque que realmente llegan', () => {
  const battle = battleFor('everard'), side = battle.sides[0], rival = battle.sides[1];
  side.board.grid.fill(null);
  battle.send(rival, [{ w: 1, x: 0 }, { w: 1, x: 2 }], 0);
  assert.deepEqual(side.board.lastIn, []);
  battle.update(0.05);
  assert.deepEqual(side.board.lastIn.map(spec => spec.x), [0]);
  battle.update(0.05);
  battle.update(0.05);
  assert.deepEqual(side.board.lastIn.map(spec => spec.x), [0, 2]);
});

test('Nacilë exige una ficha rival y su enredadera atraviesa bloques y casillas vacías', () => {
  const battle = battleFor('nacile'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  side.hero.sk[2] = 1;
  board.grid.fill(null);
  for (const [x, y] of [[5, 11], [6, 11], [6, 10], [4, 10], [2, 10]]) {
    board.grid[board.idx(x, y)] = board.newGem('agua');
  }
  const block = putBlock(board, 5, 10);
  assert.equal(battle.cast(side, 0), false);
  assert.equal(battle.cast(side, 0, { x: 5, y: 10 }), false);
  assert.equal(side.board.mana, 10);
  assert.deepEqual(side.staff[0], [3]);
  assert.equal(battle.cast(side, 0, { x: 5, y: 11 }), true);
  assert.equal(board.at(5, 11).vineT, undefined);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  for (const [x, y] of [[5, 11], [6, 11], [6, 10], [4, 10], [2, 10]]) {
    assert.equal(board.at(x, y).vineT, 5);
  }
  assert.equal(board.at(5, 10), block);
});

test('las fichas enredadas no se mueven ni forman combos y se liberan tras cinco segundos', () => {
  const battle = battleFor('nacile'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null);
  for (let x = 0; x < 3; x++) board.grid[board.idx(x, 11)] = board.newGem(x === 2 ? 'fuego' : 'agua');
  assert.equal(battle.cast(side, 0, { x: 2, y: 11 }), true);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  board.at(2, 11).e = 'agua';
  assert.equal(board.canSwap(2, 11, -1, 0), false);
  assert.equal(board.findMatches().size, 0);
  board.update(4.99);
  assert.equal(board.at(2, 11).vineT > 0, true);
  assert.equal(board.findMatches().size, 0);
  board.update(0.01);
  assert.equal(board.at(2, 11).vineT, 0);
  assert.ok(board.at(2, 11).pop > 0);
});

test('la enredadera sigue la ficha seleccionada durante el aviso y detiene su caída', () => {
  const battle = battleFor('nacile'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null);
  const gem = board.newGem('agua');
  board.grid[board.idx(4, 11)] = gem;
  board.grid[board.idx(5, 11)] = board.newGem('fuego');
  assert.equal(battle.cast(side, 0, { x: 4, y: 11 }), true);
  assert.equal(board.swap(4, 11, 1, 0), true);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  assert.equal(gem.vineT, 5);
  board.grid[board.idx(5, 11)] = null;
  board.grid[board.idx(5, 5)] = gem;
  board.update(0.5);
  assert.equal(board.at(5, 5), gem);
});

test('Nacilë respeta los giros por nivel y el límite de siete casillas', () => {
  for (const [level, expected] of [
    [0, [[4, 8], [5, 8], [6, 8], [6, 7], [6, 6], [6, 5], [6, 4]]],
    [1, [[4, 8], [5, 8], [6, 8], [6, 7], [5, 7], [4, 7], [3, 7]]],
    [2, [[4, 8], [5, 8], [6, 8], [6, 7], [5, 7], [4, 7], [3, 7]]],
  ]) {
    const battle = battleFor('nacile'), side = prepareCast(battle, 3), board = battle.sides[1].board;
    side.hero.sk[2] = level;
    board.grid.fill(null);
    for (let y = 0; y < H; y++) for (let x = 0; x < 7; x++) {
      board.grid[board.idx(x, y)] = board.newGem(['agua', 'fuego', 'luz', 'naturaleza', 'oscuridad'][(x + y) % 5]);
    }
    assert.equal(battle.cast(side, 0, { x: 4, y: 8 }), true);
    battle.time = battle.sides[1].pendingPowers[0].at;
    battle.update(0);
    const actual = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < 7; x++) if (board.at(x, y).vineT) actual.push(`${x},${y}`);
    assert.deepEqual(actual.sort(), expected.map(([x, y]) => `${x},${y}`).sort());
  }
});

test('Exiss también solicita una ficha rival al repetir la enredadera de Nacilë', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), rival = battle.sides[1];
  side.cfg.heroes[1] = makeHeroState('nacile');
  side.lastAttacks[1] = { heroId: 'nacile', idx: 2, at: 0 };
  assert.equal(battle.requiresTarget(side, 0), true);
  assert.equal(battle.cast(side, 0), false);
  const { x, y } = rival.board.gems()[0];
  assert.equal(battle.cast(side, 0, { x, y }), true);
  assert.equal(rival.pendingPowers.length, 2);
  assert.ok(rival.pendingPowers.every(item => item.power.heroId === 'exiss'));
});

test('Exiss conserva el sigilo al repetir la hilera lunar', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), rival = battle.sides[1];
  side.cfg.heroes[1] = makeHeroState('isildor');
  side.lastAttacks[1] = { heroId: 'isildor', idx: 2, at: 0 };
  assert.equal(battle.cast(side, 0), true);
  assert.equal(rival.board.pending.length, 2);
  assert.ok(rival.board.pending.every(item => item.spec.bottomRow && item.power.heroId === 'exiss'));
  const events = battle.events.filter(event => event.t === 'cast' || event.t === 'attack');
  assert.equal(events.length, 3);
  assert.ok(events.every(event => event.silent === true));
});

test('las tres lanzas de Bennett convierten la ficha inferior al liberar cada cuadro por completo', () => {
  const battle = battleFor('bennett'), side = prepareCast(battle, 3), target = battle.sides[1].board;
  side.hero.lvl = 30; side.hero.sk[2] = 5;
  target.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pending.length, 3);
  assert.equal(new Set(target.pending.map(item => item.spec.x)).size, 3);
  assert.ok(target.pending.every(item => item.spec.w === 1 && item.spec.breakBelow === 'agua'));
  const spec = { ...target.pending[0].spec, x: 2, lvl: 2 };
  target.pending.length = 0;
  assert.equal(target.spawn(spec), true);
  const block = target.blocks()[0];
  target.grid[target.idx(block.x, block.y)] = null;
  block.y = 10;
  target.grid[target.idx(block.x, block.y)] = block;
  const below = target.newGem('fuego');
  target.grid[target.idx(block.x, 11)] = below;
  assert.equal(target.unlock(block), true);
  assert.equal(target.at(block.x, 11), below);
  assert.equal(target.unlock(block), true);
  assert.equal(target.at(block.x, 10).kind, 'g');
  const converted = target.at(block.x, 11);
  assert.equal(converted.kind, 'b');
  assert.equal(converted.element, 'agua');
  assert.equal(converted.lvl, 1);
  assert.equal(converted.breakBelow, undefined);
  assert.equal(new Set(target.blocks().map(item => item.id)).size, target.blocks().length);
});

test('las lanzas de Bennett no crean bloqueos sin una ficha inferior y funcionan con combos', () => {
  const battle = battleFor('bennett'), board = battle.sides[1].board;
  board.grid.fill(null);
  for (let x = 0; x < 3; x++) {
    board.grid[board.idx(x, 10)] = board.newGem('fuego');
    board.grid[board.idx(x, 11)] = board.newGem(['agua', 'luz', 'oscuridad'][x]);
  }
  putBlock(board, 3, 10, { breakBelow: 'agua' });
  board.grid[board.idx(3, 11)] = board.newGem('luz');
  board.update(0);
  assert.equal(board.at(3, 10).kind, 'g');
  assert.equal(board.at(3, 11).kind, 'b');
  const bottom = putBlock(board, 5, 11, { breakBelow: 'agua' });
  const existing = putBlock(board, 6, 11);
  const above = putBlock(board, 6, 10, { breakBelow: 'agua' });
  board.unlock(bottom);
  board.unlock(above);
  assert.equal(board.at(6, 11), existing);
  assert.equal(board.at(5, 11).kind, 'g');
});

test('las lanzas conservan su efecto al devolverlas y cuando Exiss las repite', () => {
  const battle = battleFor('narie'), side = prepareCast(battle, 1);
  side.board.grid.fill(null);
  putBlock(side.board, 1, 11, { element: 'agua', breakBelow: 'agua' });
  assert.equal(battle.cast(side, 0, { x: 1, y: 11 }), true);
  assert.equal(battle.sides[1].board.pending[0].spec.breakBelow, 'agua');

  const copy = battleFor('exiss'), caster = prepareCast(copy, 2);
  caster.cfg.heroes[1] = makeHeroState('bennett');
  caster.lastAttacks[1] = { heroId: 'bennett', idx: 2, at: 0 };
  assert.equal(copy.cast(caster, 0), true);
  assert.equal(copy.sides[1].board.pending.length, 6);
  assert.ok(copy.sides[1].board.pending.every(item => item.spec.breakBelow === 'agua'));
});

test('Halyare devuelve el último ataque común recibido, no el último poder', () => {
  const battle = battleFor('halyare'), side = prepareCast(battle, 3), rival = battle.sides[1];
  side.board.grid.fill(null);
  assert.equal(battle.cast(side, 0), false);
  assert.equal(side.board.mana, 10);
  battle.send(rival, [{ w: 3, lvl: 2, element: 'agua' }], 0, undefined, true);
  side.board.update(0);
  battle.send(rival, [{ w: 1, element: 'fuego' }], 0, { heroId: 'eira', idx: 0 });
  side.board.update(0);
  assert.equal(side.board.lastIn[0].element, 'fuego');
  assert.equal(side.board.lastCommonIn[0].element, 'agua');
  assert.equal(battle.cast(side, 0), true);
  assert.deepEqual(rival.board.pending[0].spec, { w: 3, lvl: 2, element: 'agua', convertOnBreak: 'oscuridad' });
});

test('el contraataque de Halyare convierte una o dos fichas solo al liberar el último nivel', () => {
  const counts = new Set();
  for (let seed = 1; seed <= 10; seed++) {
    const board = battleFor('halyare', 0, seed).sides[1].board;
    board.grid.fill(null);
    for (let x = 0; x < 7; x++) board.grid[board.idx(x, 11)] = board.newGem('luz');
    const block = putBlock(board, 2, 10, { w: 3, lvl: 2, convertOnBreak: 'oscuridad' });
    board.unlock(block);
    assert.equal(board.blocks().length, 1);
    board.unlock(block);
    const converted = board.blocks();
    counts.add(converted.length);
    assert.ok(converted.length === 1 || converted.length === 2);
    assert.ok(converted.every(b => b.w === 1 && b.lvl === 1 && b.element === 'oscuridad' && !b.convertOnBreak));
    assert.equal(new Set(converted.map(b => b.id)).size, converted.length);
  }
  assert.deepEqual([...counts].sort(), [1, 2]);
});

test('Halyare registra ataques comunes reflejados y conserva el efecto al devolverlo', () => {
  const battle = battleFor('halyare'), side = prepareCast(battle, 3), rival = battle.sides[1];
  side.board.grid.fill(null);
  rival.board.reflectT = 5;
  battle.send(side, [{ w: 3 }], 0, undefined, true);
  side.board.update(0);
  assert.equal(side.board.lastCommonIn[0].w, 3);
  const second = battleFor('narie'), caster = prepareCast(second, 1);
  caster.board.grid.fill(null);
  putBlock(caster.board, 1, 11, { convertOnBreak: 'oscuridad' });
  assert.equal(second.cast(caster, 0, { x: 1, y: 11 }), true);
  assert.equal(second.sides[1].board.pending[0].spec.convertOnBreak, 'oscuridad');
});

test('Exiss necesita un ataque común antes de repetir el contraataque de Halyare', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), rival = battle.sides[1];
  side.cfg.heroes[1] = makeHeroState('halyare');
  side.lastAttacks[1] = { heroId: 'halyare', idx: 2, at: 0 };
  assert.equal(battle.canCast(side, 0), 'sin ataque común');
  side.board.lastCommonIn = [{ w: 3, lvl: 1, element: 'agua' }];
  assert.equal(battle.cast(side, 0), true);
  assert.equal(rival.board.pending.length, 2);
  assert.ok(rival.board.pending.every(item => item.spec.convertOnBreak === 'oscuridad'));
});

test('la protección de Katyin limpia ceguera e inmovilizaciones sin borrar otros efectos', () => {
  const battle = battleFor('katyin'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const gem = board.newGem('fuego');
  gem.frozen = 4; gem.vineT = 3;
  board.grid[board.idx(0, 11)] = gem;
  board.frozenT = 4; board.blindT = 3; board.colLockT = 2; board.comboLockT = 6;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.clarityT, 5);
  assert.equal(board.frozenT, 0);
  assert.equal(board.blindT, 0);
  assert.equal(board.colLockT, 0);
  assert.equal(gem.frozen, 0);
  assert.equal(gem.vineT, undefined);
  assert.equal(board.comboLockT, 6);
  battle.paused = true;
  battle.update(10);
  assert.equal(board.clarityT, 5);
});

test('la protección de Katyin bloquea nuevos impedimentos pero no otros poderes', () => {
  const battle = battleFor('katyin'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const gem = board.newGem('agua');
  board.grid[board.idx(0, 11)] = gem;
  assert.equal(battle.cast(side, 0), true);
  const power = { heroId: 'eira', idx: 1 };
  for (const fx of [{ o: 'frz', t: 3 }, { o: 'frzG', t: 3, n: 1 }, { o: 'frzCols', t: 3 },
    { o: 'blind', t: 3 }, { o: 'vine', target: { x: 0, y: 11 }, skillLevel: 0 }, { o: 'riseRush' }]) {
    side.pendingPowers.push({ at: 1, from: 1, fx, multiplier: 1, power });
  }
  battle.time = 1;
  battle.update(0);
  assert.equal(board.frozenT, 0);
  assert.equal(board.blindT, 0);
  assert.equal(board.colLockT, 0);
  assert.equal(gem.frozen, 0);
  assert.equal(gem.vineT, undefined);
  assert.equal(board.riseRushT, 3);
  assert.equal(battle.events.filter(event => event.t === 'denied' && event.why === 'protección').length, 5);
});

test('la protección termina al vencer y neutraliza el hielo de Nerea mientras dura', () => {
  const battle = battleFor('katyin'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const gem = board.newGem('agua');
  board.grid[board.idx(1, 11)] = gem;
  const ice = putBlock(board, 0, 11, { freezeAfter: 1 });
  assert.equal(battle.cast(side, 0), true);
  board.clarityT = 2;
  board.update(1);
  assert.equal(ice.freezeAfter, 0);
  assert.equal(gem.frozen, 0);
  ice.freezeAfter = 1;
  board.update(1);
  assert.equal(board.clarityT, 0);
  assert.equal(gem.frozen, 3);

  board.clarityT = 0.05;
  side.pendingPowers.push({ at: 0.049, from: 1, fx: { o: 'frz', t: 3 }, multiplier: 1, power: { heroId: 'eira', idx: 1 } });
  side.pendingPowers.push({ at: 0.05, from: 1, fx: { o: 'blind', t: 3 }, multiplier: 1, power: { heroId: 'eira', idx: 1 } });
  battle.update(0.05);
  assert.equal(board.frozenT, 0);
  assert.ok(board.blindT > 0);
});

test('Katyin convierte en agua la ficha propia elegida y su entorno sin afectar bloqueos', () => {
  for (const [cx, cy] of [[3, 5], [0, 0]]) {
    const battle = battleFor('katyin'), side = prepareCast(battle, 2), board = side.board, enemy = battle.sides[1].board;
    board.grid.fill(null); enemy.grid.fill(null);
    for (let y = 0; y < H; y++) for (let x = 0; x < 7; x++) board.grid[board.idx(x, y)] = board.newGem('fuego');
    const bx = cx === 0 ? 1 : cx + 1, by = cy === 0 ? 1 : cy + 1;
    const block = putBlock(board, bx, by, { element: 'oscuridad' });
    const rival = enemy.newGem('luz');
    enemy.grid[enemy.idx(cx, cy)] = rival;
    assert.equal(battle.cast(side, 0, { x: bx, y: by }), false);
    assert.equal(battle.cast(side, 0, { x: -1, y: 0 }), false);
    assert.equal(board.mana, 10);
    assert.equal(battle.cast(side, 0, { x: cx, y: cy }), true);
    for (let y = 0; y < H; y++) for (let x = 0; x < 7; x++) {
      const cell = board.at(x, y);
      if (cell === block) continue;
      assert.equal(cell.e, Math.abs(x - cx) <= 1 && Math.abs(y - cy) <= 1 ? 'agua' : 'fuego');
    }
    assert.equal(enemy.at(cx, cy), rival);
    assert.equal(rival.e, 'luz');
  }
});

test('Nárie, Lúa y Halyare devuelven el cuadro propio elegido sin alterar los demás', () => {
  for (const id of ['narie', 'lua', 'halyare']) {
    const battle = battleFor(id), side = prepareCast(battle, 1), board = side.board, enemy = battle.sides[1].board;
    board.grid.fill(null);
    const square = putBlock(board, 2, 11, { lvl: 2, element: 'agua', cover: 'luz', immune: 'fuego', protectT: 1 });
    const bar = putBlock(board, 4, 11, { w: 2 });
    assert.equal(battle.cast(side, 0), false);
    assert.equal(battle.cast(side, 0, { x: 4, y: 11 }), false);
    assert.equal(side.board.mana, 10);
    assert.equal(side.cooldowns[0][0], 0);
    assert.equal(battle.cast(side, 0, { x: 2, y: 11 }), true);
    assert.equal(board.at(2, 11), null);
    assert.equal(board.at(4, 11), bar);
    assert.equal(enemy.pending.length, 1);
    assert.deepEqual(enemy.pending[0].spec, {
      w: 1, lvl: 2, element: 'agua', cover: 'luz', only: undefined, immune: 'fuego', protectT: 1, x: 2,
    });
    assert.equal(square.lvl, 2);
  }
});

test('Halyare quita un nivel al bloqueo seleccionado, salvo fuego o protección activa', () => {
  for (const level of [1, 2]) {
    const battle = battleFor('halyare'), side = prepareCast(battle, 2), board = side.board;
    board.grid.fill(null);
    const bar = putBlock(board, 1, 11, { w: 2, lvl: level, element: 'agua' });
    putBlock(board, 4, 11, { element: 'fuego' });
    putBlock(board, 5, 11, { element: 'agua', cover: 'fuego', lvl: 2 });
    putBlock(board, 6, 11, { element: 'agua', protectT: 2 });
    for (const x of [4, 5, 6]) assert.equal(battle.cast(side, 0, { x, y: 11 }), false);
    assert.equal(side.board.mana, 10);
    assert.equal(battle.cast(side, 0, { x: 2, y: 11 }), true);
    if (level === 1) assert.equal(board.at(1, 11).kind, 'g');
    else { assert.equal(board.at(1, 11), bar); assert.equal(bar.lvl, 1); }
  }
});

test('Miriel quita un nivel alrededor del cuadro seleccionado sin afectar fuego ni barras dos veces', () => {
  const battle = battleFor('miriel'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const selected = putBlock(board, 3, 5, { lvl: 2, element: 'agua' });
  const bar = putBlock(board, 2, 4, { w: 3, lvl: 2, element: 'luz' });
  const fire = putBlock(board, 4, 5, { lvl: 2, element: 'fuego' });
  const covered = putBlock(board, 2, 6, { lvl: 2, element: 'agua', cover: 'fuego' });
  const protectedBlock = putBlock(board, 3, 6, { lvl: 2, element: 'luz', protectT: 3 });
  putBlock(board, 4, 6, { element: 'oscuridad' });
  const outside = putBlock(board, 5, 6, { lvl: 2 });
  assert.equal(battle.cast(side, 0, { x: 2, y: 4 }), false);
  assert.equal(battle.cast(side, 0, { x: 2, y: 5 }), false);
  assert.equal(side.board.mana, 10);
  assert.equal(battle.cast(side, 0, { x: 3, y: 5 }), true);
  assert.equal(selected.lvl, 1);
  assert.equal(bar.lvl, 1);
  assert.equal(fire.lvl, 2);
  assert.equal(covered.lvl, 2);
  assert.equal(protectedBlock.lvl, 2);
  assert.equal(board.at(4, 6).kind, 'g');
  assert.equal(outside.lvl, 2);
});

test('el látigo de Miriel funciona en los bordes y Exiss puede repetirlo', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.heroes[1] = makeHeroState('miriel');
  side.lastAttacks[1] = { heroId: 'miriel', idx: 1, at: 0 };
  board.grid.fill(null);
  putBlock(board, 0, 11, { lvl: 1, element: 'fuego' });
  const neighbor = putBlock(board, 1, 11, { lvl: 2, element: 'agua' });
  const outside = putBlock(board, 2, 11, { lvl: 2, element: 'agua' });
  assert.equal(battle.targetKind(side, 0), 'ownSquare');
  assert.equal(battle.cast(side, 0, { x: 0, y: 11 }), true);
  assert.equal(board.at(0, 11).kind, 'b');
  assert.equal(board.at(1, 11).kind, 'g');
  assert.equal(neighbor.lvl, 0);
  assert.equal(outside.lvl, 2);
});

test('Nuramin limpia la fila elegida y quita solo un nivel a cada bloqueo válido', () => {
  for (const [level, skillLevel] of [[1, 0], [30, 5]]) {
    const battle = battleFor('nuramin'), side = prepareCast(battle, 3), board = side.board;
    side.hero.lvl = level; side.hero.sk[2] = skillLevel;
    board.grid.fill(null);
    board.grid[board.idx(0, 6)] = board.newGem('agua');
    const frozen = board.newGem('fuego'); frozen.frozen = 5; frozen.vineT = 3;
    board.grid[board.idx(1, 6)] = frozen;
    putBlock(board, 2, 6);
    const bar = putBlock(board, 3, 6, { w: 2, lvl: 2 });
    const protectedBlock = putBlock(board, 5, 6, { lvl: 2, protectT: 1 });
    const candy = putBlock(board, 6, 6, { candyT: 5 });
    const outsideGem = board.newGem('naturaleza');
    board.grid[board.idx(0, 5)] = outsideGem;
    const outsideBlock = putBlock(board, 3, 5, { lvl: 2 });
    assert.equal(battle.targetKind(side, 0), 'ownGem');
    assert.equal(battle.cast(side, 0), false);
    assert.equal(battle.cast(side, 0, { x: 2, y: 6 }), false);
    assert.equal(board.mana, 10);
    assert.equal(battle.cast(side, 0, { x: 0, y: 6 }), true);
    assert.equal(board.at(0, 6), null);
    assert.equal(board.at(1, 6), null);
    assert.equal(board.at(2, 6).kind, 'g');
    assert.equal(bar.lvl, 1);
    assert.equal(board.at(4, 6), bar);
    assert.equal(protectedBlock.lvl, 2);
    assert.equal(board.at(6, 6), candy);
    assert.equal(board.at(0, 5), outsideGem);
    assert.equal(outsideBlock.lvl, 2);
  }
});

test('la IA selecciona una ficha propia para el golpe amplio de Nuramin', () => {
  const battle = battleFor('nuramin'), side = prepareCast(battle, 3), board = side.board;
  side.cfg.ai = 1;
  board.grid.fill(null);
  board.grid[board.idx(0, 11)] = board.newGem('agua');
  const block = putBlock(board, 1, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 11), null);
  assert.equal(block.lvl, 1);
});

test('Exiss repite el golpe amplio de Nuramin en la fila elegida', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.heroes[1] = makeHeroState('nuramin');
  side.lastAttacks[1] = { heroId: 'nuramin', idx: 2, at: 0 };
  board.grid.fill(null);
  board.grid[board.idx(0, 11)] = board.newGem('agua');
  const block = putBlock(board, 1, 11, { lvl: 2 });
  assert.equal(battle.targetKind(side, 0), 'ownGem');
  assert.equal(battle.cast(side, 0, { x: 0, y: 11 }), true);
  assert.equal(board.at(1, 11).kind, 'g');
  assert.equal(block.lvl, 0);
});

test('Nemole limpia la cruz elegida y quita un solo nivel a cada bloqueo alcanzado', () => {
  const battle = battleFor('nemole'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const selected = board.newGem('agua');
  board.grid[board.idx(3, 6)] = selected;
  const frozen = board.newGem('fuego'); frozen.frozen = 5; frozen.vineT = 3;
  board.grid[board.idx(3, 2)] = frozen;
  const bar = putBlock(board, 4, 6, { w: 3, lvl: 2, element: 'agua' });
  const vertical = putBlock(board, 2, 4, { w: 3, lvl: 2, element: 'luz' });
  putBlock(board, 0, 6, { element: 'fuego' });
  const protectedBlock = putBlock(board, 3, 8, { lvl: 2, protectT: 1 });
  const untouched = board.newGem('naturaleza');
  board.grid[board.idx(4, 5)] = untouched;
  assert.equal(battle.cast(side, 0, { x: 4, y: 6 }), false);
  assert.equal(side.board.mana, 10);
  assert.equal(battle.cast(side, 0, { x: 3, y: 6 }), true);
  assert.equal(board.at(3, 6), null);
  assert.equal(board.at(3, 2), null);
  assert.equal(bar.lvl, 1);
  assert.equal(vertical.lvl, 1);
  assert.equal(board.at(0, 6).kind, 'g');
  assert.equal(protectedBlock.lvl, 2);
  assert.equal(board.at(4, 5), untouched);
});

test('Exiss repite la cruz de Nemole desde la misma posición elegida', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.heroes[1] = makeHeroState('nemole');
  side.lastAttacks[1] = { heroId: 'nemole', idx: 2, at: 0 };
  board.grid.fill(null);
  board.grid[board.idx(0, 11)] = board.newGem('agua');
  const block = putBlock(board, 1, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0, { x: 0, y: 11 }), true);
  assert.equal(block.lvl, 0);
  assert.equal(board.at(1, 11).kind, 'g');
});

test('Ilika usa la punta elegida para atacar su tablero y respeta los bloqueos de luz', () => {
  const battle = battleFor('ilika'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  board.grid[board.idx(3, 5)] = board.newGem('fuego');
  const normal = putBlock(board, 2, 6, { lvl: 2, element: 'agua' });
  const light = putBlock(board, 4, 6, { lvl: 2, element: 'luz' });
  const untouched = putBlock(board, 3, 6, { lvl: 2 });
  assert.equal(battle.requiresTarget(side, 0), true);
  assert.equal(battle.cast(side, 0), false);
  assert.equal(battle.cast(side, 0, { x: -1, y: 5 }), false);
  assert.equal(side.board.mana, 10);
  assert.equal(battle.cast(side, 0, { x: 3, y: 5 }), true);
  assert.equal(board.at(3, 5), null);
  assert.equal(normal.lvl, 1);
  assert.equal(light.lvl, 2);
  assert.equal(untouched.lvl, 2);
  assert.equal(battle.sides[1].board.pending.length, 0);
});

test('las garras permiten elegir huecos y recortan los bordes sin golpear dos veces una barra', () => {
  const battle = battleFor('ilika'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const bar = putBlock(board, 2, 6, { w: 3, lvl: 2 });
  assert.equal(battle.cast(side, 0, { x: 3, y: 5 }), true);
  assert.equal(bar.lvl, 1);
  side.cooldowns[0][1] = 0; side.board.mana = 10;
  board.grid[board.idx(1, 11)] = board.newGem('agua');
  assert.equal(battle.cast(side, 0, { x: 0, y: 10 }), true);
  assert.equal(board.at(1, 11), null);
  side.cooldowns[0][1] = 0; side.board.mana = 10;
  const protectedBlock = putBlock(board, 6, 11, { lvl: 2, protectT: 2 });
  assert.equal(battle.cast(side, 0, { x: 6, y: 11 }), true);
  assert.equal(protectedBlock.lvl, 2);
});

test('la IA de Ilika elige una posición que alcanza un objetivo válido', () => {
  const battle = battleFor('ilika'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.ai = 1;
  board.grid.fill(null);
  const block = putBlock(board, 0, 0, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(block.lvl, 1);
});

test('las garras amplias de Ilika suben una fila por mejora y respetan el área y los bloqueos especiales', () => {
  for (const level of [0, 1, 2, 3, 4, 5]) {
    const battle = battleFor('ilika'), side = prepareCast(battle, 3), board = side.board;
    side.hero.sk[2] = level;
    board.grid.fill(null);
    const start = 6 - level;
    const inside = board.newGem('agua'), above = board.newGem('fuego'), outside = board.newGem('luz');
    board.grid[board.idx(3, start)] = inside;
    board.grid[board.idx(3, start - 1)] = above;
    board.grid[board.idx(1, 11)] = outside;
    const bar = putBlock(board, 0, 10, { w: 7, lvl: 2 });
    const light = putBlock(board, 2, 9, { lvl: 2, element: 'luz' });
    const protectedBlock = putBlock(board, 4, 8, { lvl: 2, protectT: 2 });
    const disappearing = board.newGem('agua'); disappearing.pop = 0.1;
    board.grid[board.idx(2, 7)] = disappearing;
    assert.equal(battle.cast(side, 0), true);
    assert.equal(board.at(3, start), null);
    assert.equal(board.at(3, start - 1), above);
    assert.equal(board.at(1, 11), outside);
    assert.equal(bar.lvl, 1);
    assert.equal(light.lvl, 2);
    assert.equal(protectedBlock.lvl, 2);
    assert.equal(board.at(2, 7), disappearing);
    assert.equal(battle.sides[1].board.pending.length, 0);
  }
});

test('los saltos de Dano alcanzan bloqueos en las cuatro direcciones sin golpear dos veces', () => {
  const battle = battleFor('giliel'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  for (let x = 2; x <= 4; x++) board.grid[board.idx(x, 6)] = board.newGem('agua');
  for (let x = 2; x <= 4; x++) board.grid[board.idx(x, 7)] = board.newGem(['fuego', 'luz', 'naturaleza'][x - 2]);
  const left = putBlock(board, 0, 6, { lvl: 2 });
  const right = putBlock(board, 6, 6, { lvl: 2 });
  const above = putBlock(board, 3, 4, { lvl: 2 });
  const below = putBlock(board, 2, 8, { w: 3, lvl: 2 });
  const immune = putBlock(board, 2, 4, { immune: 'agua' });
  const diagonal = putBlock(board, 1, 5);
  const distant = putBlock(board, 3, 3);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.danoJumpsT, 3);
  board.update(0);
  for (const block of [left, right, above, below]) assert.equal(block.lvl, 1);
  for (const block of [immune, diagonal, distant]) assert.equal(board.at(block.x, block.y), block);
  assert.deepEqual(battle.events.filter(event => event.t === 'match').map(event => event.n), [3]);
});

test('los saltos de Dano duran tres segundos, se pausan y terminan al vencer', () => {
  const battle = battleFor('giliel'), side = prepareCast(battle, 2), board = side.board;
  for (const member of battle.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  assert.equal(battle.cast(side, 0), true);
  battle.paused = true;
  battle.update(10);
  assert.equal(board.danoJumpsT, 3);
  battle.paused = false;
  for (let i = 0; i < 59; i++) battle.update(0.05);
  assert.ok(board.danoJumpsT > 0);
  battle.update(0.05);
  assert.equal(board.danoJumpsT, 0);
  for (let x = 2; x <= 4; x++) board.grid[board.idx(x, 6)] = board.newGem('agua');
  for (let x = 2; x <= 4; x++) board.grid[board.idx(x, 7)] = board.newGem(['fuego', 'luz', 'naturaleza'][x - 2]);
  const distant = putBlock(board, 2, 4, { lvl: 2 });
  board.update(0);
  assert.equal(distant.lvl, 2);
  assert.deepEqual(battle.events.filter(event => event.t === 'match').map(event => event.n), [3]);
});

test('Giliel devuelve tres bloqueos completos, incluidas barras y propiedades especiales', () => {
  const battle = battleFor('giliel'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const bar = putBlock(board, 1, 4, { w: 3, lvl: 2, element: 'agua', cover: 'agua', only: 'fuego', freezeAfter: 2 });
  const special = putBlock(board, 0, 5, { lvl: 3, element: 'fuego', burnDark: true, protectT: 2 });
  const mana = putBlock(board, 5, 5, { element: 'naturaleza', manaOwner: 1, manaTickIn: 4 });
  const other = putBlock(board, 0, 6);
  board.grid[board.idx(6, 3)] = board.newGem('agua');
  assert.equal(battle.cast(side, 0), true);
  for (const block of [bar, special, mana]) for (let x = block.x; x < block.x + block.w; x++) assert.equal(board.at(x, block.y), null);
  assert.equal(board.at(0, 6), other);
  assert.equal(board.at(6, 3).kind, 'g');
  const attacks = battle.sides[1].board.pending.map(item => item.spec);
  assert.equal(attacks.length, 3);
  assert.deepEqual({ w: attacks[0].w, lvl: attacks[0].lvl, cover: attacks[0].cover, only: attacks[0].only, freezeAfter: attacks[0].freezeAfter },
    { w: 3, lvl: 2, cover: 'agua', only: 'fuego', freezeAfter: 2 });
  assert.equal(attacks[1].lvl, 3);
  assert.equal(attacks[1].burnDark, true);
  assert.equal(attacks[1].protectT, 2);
  assert.equal(attacks[2].manaOwner, 1);
  assert.equal(attacks[2].manaTickIn, 4);
});

test('Giliel completa el banquete con fichas y no consume recursos sin objetivos', () => {
  const battle = battleFor('giliel'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const candy = putBlock(board, 0, 2, { candyT: 5 });
  const block = putBlock(board, 1, 3, { lvl: 2, element: 'agua' });
  board.grid[board.idx(2, 4)] = board.newGem('fuego');
  board.grid[board.idx(3, 4)] = board.newGem('agua');
  board.grid[board.idx(4, 4)] = board.newGem('luz');
  const disappearing = board.newGem('agua'); disappearing.pop = 0.1;
  board.grid[board.idx(0, 1)] = disappearing;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 2), candy);
  assert.equal(board.at(1, 3), null);
  assert.equal(board.at(2, 4), null);
  assert.equal(board.at(3, 4), null);
  assert.equal(board.at(4, 4).kind, 'g');
  assert.equal(board.at(0, 1), disappearing);
  const attacks = battle.sides[1].board.pending.map(item => item.spec);
  assert.deepEqual(attacks.map(spec => [spec.w, spec.lvl, spec.element]), [[1, 2, 'agua'], [1, 1, 'naturaleza'], [1, 1, 'naturaleza']]);

  const emptyBattle = battleFor('giliel'), emptySide = prepareCast(emptyBattle, 3);
  emptySide.board.grid.fill(null);
  putBlock(emptySide.board, 0, 0, { candyT: 5 });
  assert.equal(emptyBattle.canCast(emptySide, 0), 'sin objetivos');
  assert.equal(emptyBattle.cast(emptySide, 0), false);
  assert.equal(emptySide.board.mana, 10);
  assert.equal(emptySide.cooldowns[0][2], 0);
  assert.deepEqual(emptySide.staff[0], [3]);
  emptySide.board.grid[emptySide.board.idx(1, 0)] = emptySide.board.newGem('agua');
  assert.equal(emptyBattle.cast(emptySide, 0), true);
  assert.equal(emptyBattle.sides[1].board.pending.length, 1);
});

test('Exiss repite el banquete con los objetivos disponibles y mantiene el elemento de Giliel', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.heroes[1] = makeHeroState('giliel');
  side.lastAttacks[1] = { heroId: 'giliel', idx: 2, at: 0 };
  board.grid.fill(null);
  assert.equal(battle.canCast(side, 0), 'sin objetivos');
  board.grid[board.idx(1, 11)] = board.newGem('agua');
  board.grid[board.idx(2, 11)] = board.newGem('fuego');
  assert.equal(battle.cast(side, 0), true);
  const attacks = battle.sides[1].board.pending;
  assert.equal(attacks.length, 2);
  assert.ok(attacks.every(item => item.spec.element === 'naturaleza' && item.power.heroId === 'exiss'));
});

test('la joya de Sua drena hasta seis puntos al liberarse y pierde el excedente', () => {
  for (const [available, receiverMana, expectedTarget, expectedReceiver] of [
    [10, 0, 4, 6], [3, 0, 0, 3], [10, 8, 4, 10], [0, 2, 0, 2],
  ]) {
    const battle = battleFor('sua'), caster = prepareCast(battle, 2), target = battle.sides[1].board;
    caster.hero.lvl = 30; caster.hero.sk[1] = 5;
    target.grid.fill(null);
    assert.equal(battle.cast(caster, 0), true);
    assert.equal(target.pending.length, 1);
    const spec = target.pending[0].spec;
    assert.equal(spec.manaDrainOwner, caster.id);
    assert.equal(target.spawn(spec), true);
    const block = target.at(spec.x, 0);
    block.lvl = 2;
    caster.board.mana = receiverMana; target.mana = available;
    target.unlock(block);
    assert.equal(target.mana, available);
    assert.equal(caster.board.mana, receiverMana);
    target.unlock(block);
    assert.equal(target.mana, expectedTarget);
    assert.equal(caster.board.mana, expectedReceiver);
  }
});

test('la joya conserva su origen al reflejarse, devolverse y repetirse con Exiss', () => {
  const reflected = battleFor('sua'), caster = prepareCast(reflected, 2), rival = reflected.sides[1];
  rival.board.reflectT = 5;
  assert.equal(reflected.cast(caster, 0), true);
  const spec = caster.board.pending[0].spec;
  assert.equal(spec.manaDrainOwner, caster.id);
  caster.board.grid.fill(null);
  assert.equal(caster.board.spawn(spec), true);
  caster.board.mana = 7; rival.board.mana = 1;
  caster.board.unlock(caster.board.at(spec.x, 0));
  assert.equal(caster.board.mana, 7);
  assert.equal(rival.board.mana, 1);

  const returning = battleFor('narie'), returner = prepareCast(returning, 1);
  returner.board.grid.fill(null);
  putBlock(returner.board, 0, 11, { manaDrainOwner: 1 });
  assert.equal(returning.cast(returner, 0, { x: 0, y: 11 }), true);
  assert.equal(returning.sides[1].board.pending[0].spec.manaDrainOwner, 1);

  const copied = battleFor('exiss'), exiss = prepareCast(copied, 2), target = copied.sides[1].board;
  exiss.cfg.heroes[1] = makeHeroState('sua');
  exiss.lastAttacks[1] = { heroId: 'sua', idx: 1, at: 0 };
  assert.equal(copied.cast(exiss, 0), true);
  assert.equal(target.pending.length, 2);
  assert.ok(target.pending.every(item => item.spec.manaDrainOwner === exiss.id));
  target.grid.fill(null);
  const copiedSpec = target.pending[0].spec;
  assert.equal(target.spawn(copiedSpec), true);
  exiss.board.mana = 0; target.mana = 10;
  target.unlock(target.at(copiedSpec.x, 0));
  assert.equal(exiss.board.mana, 6);
  assert.equal(target.mana, 4);
});

test('una combinación libera la joya, pero el tablero aliado no sufre el drenaje', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'sua'), config('Dos', 'aodh'), 0, 7,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  battle.state = 'play';
  const caster = prepareCast(battle, 2), target = battle.sides[1].board, ally = battle.sides[2].board;
  target.grid.fill(null); ally.grid.fill(null);
  assert.equal(battle.cast(caster, 0), true);
  const spec = target.pending[0].spec;
  assert.equal(target.spawn(spec), true);
  const block = target.at(spec.x, 0);
  target.grid[target.idx(spec.x, 0)] = null;
  block.x = 0; block.y = 10;
  target.grid[target.idx(0, 10)] = block;
  for (let x = 0; x < 3; x++) target.grid[target.idx(x, 11)] = target.newGem('agua');
  target.onClear = () => {};
  caster.board.mana = 0; target.mana = 10;
  target.update(0.01);
  assert.equal(caster.board.mana, 6);
  assert.equal(target.mana, 4);
  const alliedBlock = putBlock(ally, 0, 11, { manaDrainOwner: caster.id });
  caster.board.mana = 0; ally.mana = 10;
  ally.unlock(alliedBlock);
  assert.equal(caster.board.mana, 0);
  assert.equal(ally.mana, 10);
});

test('Sua recibe la mitad de la regeneración rival durante dos segundos y respeta la pausa', () => {
  const battle = battleFor('sua'), caster = prepareCast(battle, 3), target = battle.sides[1];
  for (const member of battle.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  target.board.mana = 0;
  battle.gainMana(target, 1);
  const normalGain = target.board.mana;
  assert.equal(battle.cast(caster, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(target.board.manaTradeT, 2);
  caster.board.mana = 0; target.board.mana = 0;
  battle.gainMana(target, 2);
  assert.ok(Math.abs(target.board.mana - normalGain) < 1e-8);
  assert.ok(Math.abs(caster.board.mana - normalGain) < 1e-8);
  caster.board.mana = 10; target.board.mana = 0;
  battle.gainMana(target, 2);
  assert.equal(caster.board.mana, 10);
  assert.ok(Math.abs(target.board.mana - normalGain) < 1e-8);
  battle.paused = true;
  battle.update(10);
  assert.equal(target.board.manaTradeT, 2);
  battle.paused = false;
  for (let i = 0; i < 39; i++) battle.update(0.05);
  assert.ok(target.board.manaTradeT > 0);
  battle.update(0.05);
  assert.equal(target.board.manaTradeT, 0);
  assert.equal(target.manaTrade, undefined);
  caster.board.mana = 0; target.board.mana = 0;
  battle.gainMana(target, 2);
  assert.ok(Math.abs(target.board.mana - normalGain * 2) < 1e-8);
  assert.equal(caster.board.mana, 0);
});

test('el intercambio de Sua afecta la regeneración automática después de las bonificaciones', () => {
  const battle = battleFor('sua'), caster = prepareCast(battle, 3), target = battle.sides[1];
  for (const member of battle.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  battle.time = 3;
  assert.equal(battle.cast(caster, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  caster.board.mana = 0; target.board.mana = 0;
  target.board.manaSurgeT = 3;
  for (let i = 0; i < 18; i++) battle.update(0.05);
  assert.ok(Math.abs(battle.time - 5) < 1e-8);
  assert.equal(target.board.mana, 1);
  assert.equal(caster.board.mana, 2);

  const boundary = battleFor('sua'), boundaryCaster = prepareCast(boundary, 3), boundaryTarget = boundary.sides[1];
  for (const member of boundary.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  boundary.time = 1.9;
  assert.equal(boundary.cast(boundaryCaster, 0), true);
  boundary.time = boundaryTarget.pendingPowers[0].at;
  boundary.update(0);
  boundaryCaster.board.mana = 0; boundaryTarget.board.mana = 0;
  for (let i = 0; i < 40; i++) boundary.update(0.05);
  assert.equal(boundaryCaster.board.mana, 1);
  assert.equal(boundaryTarget.board.mana, 1);
  assert.equal(boundaryTarget.board.manaTradeT, 0);
});

test('el intercambio respeta invisibilidad, repetición y selección de rival', () => {
  const avoided = battleFor('sua'), caster = prepareCast(avoided, 3), target = avoided.sides[1];
  target.board.evasionT = 5;
  assert.equal(avoided.cast(caster, 0), true);
  avoided.time = target.pendingPowers[0].at;
  avoided.update(0);
  assert.equal(target.board.manaTradeT, 0);
  assert.equal(target.manaTrade, undefined);

  const copied = battleFor('exiss'), exiss = prepareCast(copied, 2), rival = copied.sides[1];
  exiss.cfg.heroes[1] = makeHeroState('sua');
  exiss.lastAttacks[1] = { heroId: 'sua', idx: 2, at: 0 };
  rival.board.mana = 0;
  copied.gainMana(rival, 1);
  const normalGain = rival.board.mana;
  assert.equal(copied.cast(exiss, 0), true);
  copied.time = rival.pendingPowers[0].at;
  copied.update(0);
  assert.equal(rival.board.manaTradeT, 2);
  exiss.board.mana = 0; rival.board.mana = 0;
  copied.gainMana(rival, 2);
  assert.ok(Math.abs(rival.board.mana - normalGain) < 1e-8);
  assert.ok(Math.abs(exiss.board.mana - normalGain) < 1e-8);

  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const team = new Battle(config('Uno', 'sua'), config('Dos', 'aodh'), 0, 1,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  team.state = 'play';
  const attacker = prepareCast(team, 3), selected = team.sides[3];
  assert.equal(team.selectAlternate(attacker), true);
  assert.equal(team.cast(attacker, 0), true);
  team.time = selected.pendingPowers[0].at;
  team.update(0);
  assert.equal(team.sides[1].board.manaTradeT, 0);
  assert.equal(selected.board.manaTradeT, 2);
  assert.equal(selected.manaTrade.recipient, attacker.id);
});

test('Aranissë transfiere medio punto por segundo durante cinco segundos y se pausa', () => {
  const battle = battleFor('aranisse'), caster = prepareCast(battle, 1), target = battle.sides[1];
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(target.pendingPowers.length, 1);
  caster.board.mana = 2; target.board.mana = 8;
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(target.board.manaDrainT, 5);
  assert.equal(target.board.mana, 8);
  for (let i = 0; i < 19; i++) battle.update(0.05);
  assert.equal(caster.board.mana, 2);
  assert.equal(target.board.mana, 8);
  battle.paused = true;
  battle.update(10);
  assert.ok(Math.abs(target.board.manaDrainT - 4.05) < 1e-8);
  battle.paused = false;
  battle.update(0.05);
  assert.equal(caster.board.mana, 2.5);
  assert.equal(target.board.mana, 7.5);
  for (let i = 0; i < 80; i++) battle.update(0.05);
  assert.ok(Math.abs(caster.board.mana - 5.5) < 1e-8);
  assert.ok(Math.abs(target.board.mana - 6.5) < 1e-8);
  assert.equal(target.board.manaDrainT, 0);
  assert.equal(target.manaDrains.length, 0);
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.ok(Math.abs(caster.board.mana - 5.5) < 1e-8);
  assert.ok(Math.abs(target.board.mana - 6.5) < 1e-8);
});

test('el drenaje respeta el maná disponible y la capacidad del receptor', () => {
  const battle = battleFor('aranisse'), caster = prepareCast(battle, 1), target = battle.sides[1];
  assert.equal(battle.cast(caster, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  caster.board.mana = 9.9; target.board.mana = 0.3;
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(caster.board.mana, 10);
  assert.ok(Math.abs(target.board.mana - 0.2) < 1e-8);
  caster.board.mana = 9.8;
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(caster.board.mana, 10);
  assert.ok(Math.abs(target.board.mana) < 1e-8);
});

test('la invisibilidad evita el drenaje y Exiss puede duplicarlo', () => {
  const avoided = battleFor('aranisse'), caster = prepareCast(avoided, 1), target = avoided.sides[1];
  target.board.evasionT = 5;
  assert.equal(avoided.cast(caster, 0), true);
  avoided.time = target.pendingPowers[0].at;
  avoided.update(0);
  assert.equal(target.manaDrains.length, 0);
  assert.equal(target.board.manaDrainT, 0);

  const battle = battleFor('exiss'), side = prepareCast(battle, 2), rival = battle.sides[1];
  side.cfg.heroes[1] = makeHeroState('aranisse');
  side.lastAttacks[1] = { heroId: 'aranisse', idx: 0, at: 0 };
  assert.equal(battle.cast(side, 0), true);
  side.board.mana = 2; rival.board.mana = 8;
  battle.time = rival.pendingPowers[0].at;
  battle.update(0);
  assert.equal(rival.manaDrains.length, 2);
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(side.board.mana, 3);
  assert.equal(rival.board.mana, 7);
});

test('el drenaje mantiene al rival elegido en combates por equipos', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'aranisse'), config('Dos', 'aodh'), 0, 1,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  battle.state = 'play';
  const caster = prepareCast(battle, 1), primary = battle.sides[1], selected = battle.sides[3];
  assert.equal(battle.selectAlternate(caster), true);
  assert.equal(battle.cast(caster, 0), true);
  caster.board.mana = 2; primary.board.mana = 8; selected.board.mana = 8;
  battle.time = selected.pendingPowers[0].at;
  battle.update(0);
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(caster.board.mana, 2.5);
  assert.equal(primary.board.mana, 8);
  assert.equal(selected.board.mana, 7.5);
});

test('Aranissë triplica durante cinco segundos el coste de los seis poderes enemigos', () => {
  const battle = battleFor('aranisse'), caster = prepareCast(battle, 2), rival = battle.sides[1];
  assert.equal(battle.cast(caster, 0), true);
  assert.equal(rival.board.tripleManaCostT, 0);
  battle.time = rival.pendingPowers[0].at;
  battle.update(0);
  assert.equal(rival.board.tripleManaCostT, 5);
  for (const active of [0, 1]) {
    battle.setActive(rival, active);
    rival.staff[active] = [1, 2, 3];
    rival.board.mana = 10;
    assert.deepEqual([1, 2, 3].map(tier => battle.powerManaCost(rival, tier)), [9, 15, 21]);
    assert.equal(battle.canCast(rival, 1), 'maná');
    assert.equal(battle.canCast(rival, 2), 'maná');
    rival.board.mana = 8.99;
    assert.equal(battle.cast(rival, 0), false);
    assert.equal(rival.board.mana, 8.99);
    rival.board.mana = 10;
    assert.equal(battle.cast(rival, 0), true);
    assert.equal(rival.board.mana, 1);
  }
  battle.paused = true;
  battle.update(10);
  assert.equal(rival.board.tripleManaCostT, 5);
  battle.paused = false;
  for (let i = 0; i < 99; i++) battle.update(0.05);
  assert.ok(rival.board.tripleManaCostT > 0);
  assert.equal(battle.powerManaCost(rival, 2), 15);
  battle.update(0.05);
  assert.equal(rival.board.tripleManaCostT, 0);
  assert.deepEqual([1, 2, 3].map(tier => battle.powerManaCost(rival, tier)), [3, 5, 7]);
  rival.board.mana = 10;
  assert.equal(battle.canCast(rival, 1), null);
});

test('el coste triple respeta invisibilidad, repetición y selección de rival', () => {
  const avoided = battleFor('aranisse'), caster = prepareCast(avoided, 2), rival = avoided.sides[1];
  rival.board.evasionT = 5;
  assert.equal(avoided.cast(caster, 0), true);
  avoided.time = rival.pendingPowers[0].at;
  avoided.update(0);
  assert.equal(rival.board.tripleManaCostT, 0);

  const copied = battleFor('exiss'), exiss = prepareCast(copied, 2), copiedTarget = copied.sides[1];
  exiss.cfg.heroes[1] = makeHeroState('aranisse');
  exiss.lastAttacks[1] = { heroId: 'aranisse', idx: 1, at: 0 };
  assert.equal(copied.cast(exiss, 0), true);
  copied.time = copiedTarget.pendingPowers[0].at;
  copied.update(0);
  assert.equal(copiedTarget.board.tripleManaCostT, 5);
  assert.equal(copied.powerManaCost(copiedTarget, 1), 9);

  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const team = new Battle(config('Uno', 'aranisse'), config('Dos', 'aodh'), 0, 1,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  team.state = 'play';
  const attacker = prepareCast(team, 2), selected = team.sides[3];
  assert.equal(team.selectAlternate(attacker), true);
  assert.equal(team.cast(attacker, 0), true);
  team.time = selected.pendingPowers[0].at;
  team.update(0);
  assert.equal(team.sides[1].board.tripleManaCostT, 0);
  assert.equal(selected.board.tripleManaCostT, 5);
});

test('el impulso de Aranissë reduce a la mitad el coste de ambos personajes sin cambiar las recargas', () => {
  const battle = battleFor('aranisse'), side = prepareCast(battle, 3);
  side.cooldowns[1][1] = 4;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(side.board.mana, 3);
  assert.equal(side.board.manaSurgeT, 5);
  assert.equal(side.cooldowns[0][2], 10);
  assert.equal(side.cooldowns[1][1], 4);
  for (const active of [0, 1]) {
    battle.setActive(side, active);
    side.staff[active] = [1];
    side.board.mana = 1.5;
    assert.deepEqual([1, 2, 3].map(tier => battle.powerManaCost(side, tier)), [1.5, 2.5, 3.5]);
    assert.equal(battle.cast(side, 0), true);
    assert.equal(side.board.mana, 0);
    assert.equal(side.cooldowns[active][0], 2);
  }
  side.board.tripleManaCostT = 5;
  assert.deepEqual([1, 2, 3].map(tier => battle.powerManaCost(side, tier)), [4.5, 7.5, 10.5]);
  side.board.tripleManaCostT = 0;
  battle.paused = true;
  battle.update(10);
  assert.equal(side.board.manaSurgeT, 5);
  battle.paused = false;
  for (let i = 0; i < 99; i++) battle.update(0.05);
  assert.ok(side.board.manaSurgeT > 0);
  battle.update(0.05);
  assert.equal(side.board.manaSurgeT, 0);
  assert.deepEqual([1, 2, 3].map(tier => battle.powerManaCost(side, tier)), [3, 5, 7]);
});

test('el impulso duplica el maná ganado y el automático solo mientras permanece activo', () => {
  const battle = battleFor('aranisse'), side = prepareCast(battle, 3);
  for (const member of battle.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  side.board.mana = 0;
  battle.gainMana(side, 1);
  const normalGain = side.board.mana;
  side.board.mana = 10;
  battle.time = 0.1;
  assert.equal(battle.cast(side, 0), true);
  side.board.mana = 0;
  battle.gainMana(side, 1);
  assert.ok(Math.abs(side.board.mana - normalGain * 2) < 1e-8);
  side.board.mana = 0;
  for (let i = 0; i < 98; i++) battle.update(0.05);
  assert.equal(side.board.mana, 2);
  for (let i = 0; i < 2; i++) battle.update(0.05);
  assert.equal(side.board.manaSurgeT, 0);
  side.board.mana = 0;
  battle.gainMana(side, 1);
  assert.ok(Math.abs(side.board.mana - normalGain) < 1e-8);

  const boundary = battleFor('aranisse'), caster = prepareCast(boundary, 3);
  for (const member of boundary.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  assert.equal(boundary.cast(caster, 0), true);
  caster.board.mana = 0;
  for (let i = 0; i < 100; i++) boundary.update(0.05);
  assert.equal(caster.board.mana, 1);
});

test('la cascada de Damia duplica la subida exactamente durante tres segundos y se pausa con la partida', () => {
  const battle = battleFor('damia'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  board.rise = 0;
  board.riseSpeed = () => 0.1;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.riseRushT, 0);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.riseRushT, 3);
  battle.paused = true;
  battle.update(10);
  assert.equal(board.riseRushT, 3);
  assert.equal(board.rise, 0);
  battle.paused = false;
  board.update(2);
  assert.ok(Math.abs(board.rise - 0.4) < 1e-8);
  assert.equal(board.riseRushT, 1);
  board.update(2);
  assert.ok(Math.abs(board.rise - 0.7) < 1e-8);
  assert.equal(board.riseRushT, 0);
});

test('la cascada respeta la subida detenida y se pierde ante invisibilidad', () => {
  const battle = battleFor('damia'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  board.rise = 0; board.riseSpeed = () => 0.1; board.noRiseT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  board.update(3);
  assert.equal(board.rise, 0);
  assert.equal(board.riseRushT, 0);
  board.noRiseT = 2; board.riseRushT = 3;
  board.update(3);
  assert.ok(Math.abs(board.rise - 0.2) < 1e-8);
  assert.equal(board.riseRushT, 0);
  side.cooldowns[0][1] = 0; side.board.mana = 10;
  board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.riseRushT, 0);
});

test('Exiss repite la cascada de Damia sin acumular multiplicadores', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  side.cfg.heroes[1] = makeHeroState('damia');
  side.lastAttacks[1] = { heroId: 'damia', idx: 1, at: 0 };
  board.grid.fill(null);
  board.rise = 0; board.riseSpeed = () => 0.1;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.riseRushT, 3);
  board.update(1);
  assert.ok(Math.abs(board.rise - 0.2) < 1e-8);
});

test('Damia convierte la fila con más fichas en cuadros independientes y respeta huecos y bloqueos', () => {
  const battle = battleFor('damia'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  for (const [x, y] of [[0, 5], [2, 5], [4, 5], [0, 8], [2, 8], [4, 8], [0, 3], [2, 3]]) {
    board.grid[board.idx(x, y)] = board.newGem(['agua', 'luz', 'fuego', 'oscuridad', 'naturaleza'][x % 5]);
  }
  const disappearing = board.newGem('agua');
  disappearing.pop = 1;
  board.grid[board.idx(4, 3)] = disappearing;
  const existing = putBlock(board, 1, 5, { id: 100000 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 5).kind, 'g');
  assert.deepEqual(target.pendingPowers[0].power, { heroId: 'damia', idx: 2 });
  battle.rng.int = () => 0;
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const converted = [0, 2, 4].map(x => board.at(x, 5));
  assert.ok(converted.every(block => block.kind === 'b' && block.w === 1 && block.lvl === 1 && block.element === 'agua'));
  assert.equal(new Set([existing.id, ...converted.map(block => block.id)]).size, 4);
  assert.equal(board.at(1, 5), existing);
  assert.equal(board.at(3, 5), null);
  assert.equal(board.at(4, 3), disappearing);
  assert.equal(board.at(0, 8).kind, 'g');
  board.unlock(converted[0]);
  assert.equal(board.at(0, 5).kind, 'g');
  assert.equal(board.at(2, 5), converted[1]);
});

test('el corte de Damia se pierde ante invisibilidad y no modifica un tablero sin fichas', () => {
  const battle = battleFor('damia'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  const block = putBlock(board, 0, 10);
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.deepEqual(board.blocks(), [block]);
  side.cooldowns[0][2] = 0; side.board.mana = 10;
  board.grid[board.idx(1, 10)] = board.newGem('agua');
  board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.at(1, 10).kind, 'g');
});

test('Exiss repite el corte de Damia conservando el elemento de su acompañante', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  side.cfg.heroes[1] = makeHeroState('damia');
  side.lastAttacks[1] = { heroId: 'damia', idx: 2, at: 0 };
  board.grid.fill(null);
  for (const [x, y] of [[0, 5], [2, 5], [0, 8]]) board.grid[board.idx(x, y)] = board.newGem('fuego');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.deepEqual(board.blocks().map(block => [block.y, block.element]), [[5, 'agua'], [5, 'agua'], [8, 'agua']]);
});

test('Oliover elige la diagonal con más fichas, llena huecos y refuerza cuadros y barras', () => {
  const battle = battleFor('oliover'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  for (const [x, y] of [[0, 9], [1, 8], [6, 3]]) board.grid[board.idx(x, y)] = board.newGem('agua');
  const single = putBlock(board, 3, 6, { lvl: 1 });
  const double = putBlock(board, 4, 5, { lvl: 2 });
  const bar = putBlock(board, 5, 4, { w: 2, lvl: 2, immune: 'luz' });
  const other = putBlock(board, 0, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 9).kind, 'g');
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  for (const [x, y] of [[0, 9], [1, 8], [2, 7], [6, 3]]) {
    const block = board.at(x, y);
    assert.equal(block.kind, 'b');
    assert.equal(block.w, 1);
    assert.equal(block.element, 'fuego');
  }
  assert.equal(single.lvl, 2);
  assert.equal(double.lvl, 3);
  assert.equal(bar.lvl, 3);
  assert.equal(board.at(6, 4), bar);
  assert.equal(bar.immune, 'luz');
  assert.equal(other.lvl, 2);
});

test('Oliover llena siete huecos en caso de empate y la invisibilidad evita el ataque', () => {
  const battle = battleFor('oliover'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  for (let x = 0; x < 7; x++) assert.equal(board.at(x, x).kind, 'b');
  assert.equal(board.blocks().length, 7);
  board.grid.fill(null);
  side.cooldowns[0][2] = 0; side.board.mana = 10;
  board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 0);
});

test('Milo crea cuadros de luz en la diagonal con más fichas y refuerza los bloqueos', () => {
  const battle = battleFor('milo'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  for (const [x, y] of [[0, 9], [1, 8], [6, 3]]) board.grid[board.idx(x, y)] = board.newGem('agua');
  const square = putBlock(board, 3, 6);
  const bar = putBlock(board, 5, 4, { w: 2, lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 9).kind, 'g');
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  for (const [x, y] of [[0, 9], [1, 8], [2, 7], [4, 5], [6, 3]]) {
    assert.equal(board.at(x, y).element, 'luz');
    assert.equal(board.at(x, y).lvl, 1);
  }
  assert.equal(square.lvl, 2);
  assert.equal(bar.lvl, 3);
  assert.equal(board.at(6, 4), bar);
});

for (const [hero, element] of [['oliover', 'fuego'], ['milo', 'luz']]) test(`Exiss repite la diagonal de ${hero} conservando su elemento`, () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  side.cfg.heroes[1] = makeHeroState(hero);
  side.lastAttacks[1] = { heroId: hero, idx: 2, at: 0 };
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 7);
  assert.ok(board.blocks().every(block => block.lvl === 2 && block.element === element));
});

test('Conrad coloca dos dulces en huecos antes de reemplazar fichas y respeta bloqueos', () => {
  for (const holes of [0, 1, 2]) {
    const battle = battleFor('conrad'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
    const elements = ['agua', 'luz', 'oscuridad', 'naturaleza', 'fuego'];
    for (let y = 0; y < H; y++) for (let x = 0; x < 7; x++) {
      board.grid[board.idx(x, y)] = board.newGem(elements[(x + 2 * y) % elements.length]);
    }
    const block = putBlock(board, 6, 11, { lvl: 2 });
    for (let x = 0; x < holes; x++) board.grid[board.idx(x, 11)] = null;
    const before = board.grid.slice();
    assert.equal(battle.cast(side, 0), true);
    assert.equal(target.pendingPowers.length, 1);
    battle.time = target.pendingPowers[0].at;
    battle.update(0);
    const candies = board.blocks(true).filter(cell => cell.candyT > 0);
    assert.equal(candies.length, 2);
    assert.ok(candies.every(candy => candy.candyT === 5 && candy.w === 1));
    assert.equal(new Set(candies.map(candy => candy.id)).size, 2);
    assert.equal(board.at(6, 11), block);
    for (let x = 0; x < holes; x++) assert.equal(board.at(x, 11).candyT, 5);
    assert.equal(candies.filter(candy => before[board.idx(candy.x, candy.y)]?.kind === 'g').length, 2 - holes);
  }
});

test('los dulces caen y detienen el movimiento y la gravedad de las ocho fichas vecinas', () => {
  const board = battleFor('conrad').sides[1].board;
  board.grid.fill(null);
  const falling = putBlock(board, 0, 0, { candyT: 5 });
  board.update(0.055);
  assert.equal(falling.y, 1);
  board.grid.fill(null);
  const candy = putBlock(board, 3, 5, { candyT: 5 });
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const x = 3 + dx, y = 5 + dy;
    board.grid[board.idx(x, y)] = board.newGem(['agua', 'fuego', 'luz'][(x + 2 * y) % 3]);
    assert.equal(board.canSwap(x, y, dx < 0 ? -1 : 1, 0), false);
  }
  const free = board.newGem('naturaleza');
  board.grid[board.idx(0, 4)] = free;
  assert.equal(board.canSwap(0, 4, 1, 0), true);
  const upperLeft = board.at(2, 4), upperRight = board.at(4, 4);
  board.update(0.055);
  assert.equal(board.at(2, 4), upperLeft);
  assert.equal(board.at(4, 4), upperRight);
  assert.equal(board.at(0, 5), free);
  assert.equal(board.at(3, 5), candy);
});

test('los dulces resisten poderes y combos, se pausan y pasan a ser cuadros al vencer', () => {
  const battle = battleFor('conrad'), board = battle.sides[1].board;
  board.grid.fill(null);
  const candy = putBlock(board, 3, 11, { candyT: 5 });
  assert.equal(board.unlock(candy, 10, undefined, true), false);
  board.removeBlock(candy);
  assert.equal(board.at(3, 11), candy);
  assert.equal(board.blocks().length, 0);
  for (let x = 0; x < 3; x++) board.grid[board.idx(x, 11)] = board.newGem('agua');
  board.update(0);
  assert.equal(board.at(3, 11), candy);
  assert.equal(candy.candyT, 5);
  battle.paused = true;
  battle.update(10);
  assert.equal(candy.candyT, 5);
  board.update(4.99);
  assert.ok(candy.candyT > 0);
  assert.equal(board.unlock(candy), false);
  board.update(0.01);
  assert.equal(candy.candyT, undefined);
  assert.ok(board.blocks().includes(candy));
  assert.equal(board.unlock(candy), true);
});

test('Zephyr libera todos los cuadros normales sin afectar barras ni propiedades especiales', () => {
  const battle = battleFor('zephyr'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const simple = putBlock(board, 0, 9);
  const layered = putBlock(board, 1, 9, { lvl: 3, element: 'agua' });
  const expired = putBlock(board, 2, 9, { protectT: 0, freezeAfter: 0 });
  const special = [
    putBlock(board, 3, 9, { cover: 'agua' }),
    putBlock(board, 4, 9, { only: 'agua' }),
    putBlock(board, 5, 9, { immune: 'luz' }),
    putBlock(board, 6, 9, { breakBelow: 'agua' }),
    putBlock(board, 0, 10, { convertOnBreak: 'oscuridad' }),
    putBlock(board, 1, 10, { manaOwner: 1, manaTickIn: 4 }),
    putBlock(board, 2, 10, { protectT: 1 }),
    putBlock(board, 3, 10, { freezeAfter: 1 }),
    putBlock(board, 4, 10, { candyT: 5 }),
    putBlock(board, 5, 10, { w: 2 }),
    putBlock(board, 0, 11, { burnDark: true }),
  ];
  assert.equal(battle.cast(side, 0), true);
  for (const block of [simple, layered, expired]) assert.equal(board.at(block.x, block.y).kind, 'g');
  for (const block of special) assert.equal(board.at(block.x, block.y), block);
  assert.equal(board.at(6, 10), special.find(block => block.w === 2));
});

test('Katyin limpia los dulces activos y evita los nuevos durante su protección', () => {
  const battle = battleFor('katyin'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  putBlock(board, 3, 11, { candyT: 4 });
  const ordinary = putBlock(board, 4, 11);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(3, 11), null);
  assert.equal(board.at(4, 11), ordinary);
  side.pendingPowers.push({ at: 1, from: 1, fx: { o: 'candies' }, multiplier: 1, power: { heroId: 'conrad', idx: 1 } });
  battle.time = 1;
  battle.update(0);
  assert.equal(board.blocks(true).filter(block => block.candyT > 0).length, 0);
  assert.ok(battle.events.some(event => event.t === 'denied' && event.why === 'protección'));
});

test('la ayuda de equipo no traslada ni elimina dulces activos', () => {
  const config = name => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState('conrad'), makeHeroState('eira')] });
  const battle = new Battle(config('Uno'), config('Dos'), 0, 1, [config('Tres'), config('Cuatro')]);
  battle.state = 'play';
  const ally = battle.sides[2].board, helper = battle.sides[0];
  ally.grid.fill(null);
  const candy = putBlock(ally, 3, 5, { candyT: 5 });
  ally.grid[ally.idx(4, 5)] = ally.newGem('agua');
  assert.equal(battle.helpAlly(helper), true);
  assert.equal(ally.at(3, 5), candy);
  assert.equal(ally.at(4, 5), null);
  assert.equal(helper.board.pending[0].spec.row[3], null);
  assert.equal(helper.board.pending[0].spec.row[4].kind, 'g');
});

test('Rawraq crea una barra vertical de dos niveles en el primer tramo válido', () => {
  const battle = battleFor('rawraq'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null);
  const existing = putBlock(board, 0, 0, { id: 100000 });
  board.grid[board.idx(0, 2)] = board.newGem('agua');
  board.at(0, 2).pop = 1;
  for (const [x, y, element] of [[0, 3, 'agua'], [0, 4, 'luz'], [0, 7, 'fuego'], [0, 8, 'agua'], [1, 1, 'agua'], [1, 2, 'fuego']]) {
    board.grid[board.idx(x, y)] = board.newGem(element);
  }
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 3).kind, 'g');
  assert.deepEqual(battle.sides[1].pendingPowers[0].power, { heroId: 'rawraq', idx: 2 });
  battle.rng.int = () => 0;
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  const bar = board.at(0, 3);
  assert.equal(board.at(0, 4), bar);
  assert.deepEqual([bar.kind, bar.w, bar.h, bar.lvl, bar.cover, bar.element, bar.only], ['b', 1, 2, 2, 'fuego', 'fuego', 'agua']);
  assert.notEqual(bar.id, existing.id);
  assert.equal(board.at(0, 7).kind, 'g');
  assert.equal(board.at(1, 1).kind, 'g');
  assert.equal(board.unlock(bar, 1, 'fuego'), false);
  assert.equal(board.unlock(bar, 1, 'agua'), true);
  assert.equal(bar.lvl, 1);
  assert.equal(bar.cover, 'fuego');
  assert.equal(board.unlock(bar, 1, 'agua'), true);
  assert.equal(board.at(0, 3).kind, 'g');
  assert.equal(board.at(0, 4).kind, 'g');
});

test('Rawraq no gasta recursos sin fichas verticales válidas', () => {
  const battle = battleFor('rawraq'), side = prepareCast(battle, 3), board = battle.sides[1].board;
  board.grid.fill(null);
  board.grid[board.idx(0, 0)] = board.newGem('agua');
  board.grid[board.idx(0, 1)] = board.newGem('fuego');
  board.at(0, 1).pop = 1;
  board.grid[board.idx(1, 0)] = board.newGem('agua');
  putBlock(board, 1, 1);
  board.grid[board.idx(2, 0)] = board.newGem('fuego');
  assert.equal(battle.canCast(side, 0), 'sin fichas verticales');
  assert.equal(battle.cast(side, 0), false);
  assert.equal(side.board.mana, 10);
  assert.deepEqual(side.staff[0], [3]);
  assert.equal(battle.sides[1].pendingPowers.length, 0);
});

test('solo las combinaciones de agua debilitan la barra vertical de Rawraq', () => {
  const battle = battleFor('rawraq'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null); board.noRiseT = 20;
  for (const y of [10, 11]) board.grid[board.idx(3, y)] = board.newGem('luz');
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const bar = board.at(3, 10);
  for (let x = 0; x < 3; x++) putBlock(board, x, 11);
  for (const [element, level] of [['fuego', 2], ['agua', 1], ['agua', 0]]) {
    for (let x = 0; x < 3; x++) board.grid[board.idx(x, 10)] = board.newGem(element);
    board.update(0.01);
    assert.equal(bar.lvl, level);
    if (level > 0) assert.equal(board.at(3, 11), bar);
    else for (const y of [10, 11]) assert.equal(board.at(3, y).kind, 'g');
    board.update(0.3);
  }
});

test('Rawraq comprueba y ataca al rival seleccionado en equipos', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'rawraq'), config('Dos', 'aodh'), 0, 7,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  battle.state = 'play';
  const side = prepareCast(battle, 3), defaultTarget = battle.sides[1], selected = battle.sides[3];
  defaultTarget.board.grid.fill(null); selected.board.grid.fill(null);
  for (const y of [8, 9]) defaultTarget.board.grid[defaultTarget.board.idx(1, y)] = defaultTarget.board.newGem('agua');
  assert.equal(battle.selectAlternate(side), true);
  assert.equal(battle.cast(side, 0), false);
  assert.equal(side.board.mana, 10);
  for (const y of [8, 9]) selected.board.grid[selected.board.idx(3, y)] = selected.board.newGem('luz');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(defaultTarget.pendingPowers.length, 0);
  battle.time = selected.pendingPowers[0].at;
  battle.update(0);
  assert.equal(selected.board.at(3, 8).kind, 'b');
  assert.equal(defaultTarget.board.at(1, 8).kind, 'g');
});

test('la barra vertical de Rawraq busca el tramo al llegar y respeta invisibilidad', () => {
  for (const mode of ['moved', 'removed', 'evaded']) {
    const battle = battleFor('rawraq'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
    board.grid.fill(null);
    for (const y of [5, 6]) board.grid[board.idx(2, y)] = board.newGem('agua');
    assert.equal(battle.cast(side, 0), true);
    if (mode !== 'evaded') {
      board.grid[board.idx(2, 5)] = null;
      if (mode === 'moved') for (const y of [8, 9]) board.grid[board.idx(4, y)] = board.newGem('fuego');
    } else board.evasionT = 5;
    battle.time = target.pendingPowers[0].at;
    battle.update(0);
    assert.equal(board.blocks().length, mode === 'moved' ? 1 : 0);
    if (mode === 'moved') assert.equal(board.at(4, 8), board.at(4, 9));
    if (mode === 'evaded') assert.ok(battle.events.some(event => event.t === 'denied' && event.why === 'invisibilidad'));
  }
});

test('Exiss copia la barra vertical de Rawraq y comprueba que haya un tramo válido', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  side.cfg.heroes[1] = makeHeroState('rawraq');
  side.lastAttacks[1] = { heroId: 'rawraq', idx: 2, at: 0 };
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), false);
  assert.equal(side.board.mana, 10);
  for (const x of [1, 3]) for (const y of [8, 9]) board.grid[board.idx(x, y)] = board.newGem('luz');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const bars = board.blocks();
  assert.equal(bars.length, 2);
  for (const bar of bars) {
    assert.deepEqual([bar.h, bar.lvl, bar.cover, bar.element, bar.only], [2, 2, 'fuego', 'fuego', 'agua']);
    assert.equal(board.at(bar.x, bar.y + 1), bar);
  }
});

test('Rawraq convierte solo la primera fila completa en una barra indivisible', () => {
  const battle = battleFor('rawraq'), side = prepareCast(battle, 2), board = battle.sides[1].board;
  board.grid.fill(null);
  const elements = ['agua', 'luz', 'oscuridad', 'naturaleza', 'fuego'];
  for (const y of [2, 4, 7]) for (let x = 0; x < 7; x++) {
    board.grid[board.idx(x, y)] = board.newGem(elements[(x + y) % elements.length]);
  }
  board.at(0, 2).pop = 0.1;
  board.at(0, 4).frozen = 2;
  const existing = putBlock(board, 6, 1, { id: 100000 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 4).kind, 'g');
  assert.deepEqual(battle.sides[1].pendingPowers[0].power, { heroId: 'rawraq', idx: 1 });
  battle.rng.int = () => 0;
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  const bar = board.at(0, 4);
  assert.equal(bar.kind, 'b');
  assert.equal(bar.w, 7);
  assert.equal(bar.lvl, 1);
  assert.equal(bar.element, 'fuego');
  assert.notEqual(bar.id, existing.id);
  for (let x = 0; x < 7; x++) {
    assert.equal(board.at(x, 4), bar);
    assert.equal(board.at(x, 7).kind, 'g');
  }
  board.unlock(bar);
  for (let x = 0; x < 7; x++) assert.equal(board.at(x, 4).kind, 'g');
});

test('Rawraq no transforma filas incompletas ni ataques perdidos por invisibilidad', () => {
  const battle = battleFor('rawraq'), side = prepareCast(battle, 2), board = battle.sides[1].board;
  board.grid.fill(null);
  for (let x = 0; x < 6; x++) board.grid[board.idx(x, 8)] = board.newGem('agua');
  assert.equal(battle.cast(side, 0), true);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 0);
  side.cooldowns[0][1] = 0; side.board.mana = 10;
  board.grid[board.idx(6, 8)] = board.newGem('fuego');
  board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 0);
});

test('Exiss repite la barra horizontal de Rawraq y conserva el elemento del acompañante', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), board = battle.sides[1].board;
  side.cfg.heroes[1] = makeHeroState('rawraq');
  side.lastAttacks[1] = { heroId: 'rawraq', idx: 1, at: 0 };
  board.grid.fill(null);
  for (const y of [4, 7]) for (let x = 0; x < 7; x++) {
    board.grid[board.idx(x, y)] = board.newGem(['agua', 'fuego', 'luz', 'oscuridad', 'naturaleza'][x % 5]);
  }
  assert.equal(battle.cast(side, 0), true);
  assert.equal(battle.sides[1].pendingPowers.length, 2);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  assert.deepEqual(board.blocks().map(block => [block.y, block.w, block.element]), [[4, 7, 'fuego'], [7, 7, 'fuego']]);
});

test('Exiss repite un cuadro devuelto sin consumir otros bloqueos propios', () => {
  for (const tier of [1, 2, 3]) {
    const battle = battleFor('exiss'), side = prepareCast(battle, tier), board = side.board;
    side.cfg.heroes[1] = makeHeroState('narie');
    if (tier > 1) side.lastAttacks[1] = { heroId: 'narie', idx: 0, at: 0 };
    board.grid.fill(null);
    putBlock(board, 2, 11, { element: 'agua', lvl: 2 });
    const other = putBlock(board, 3, 11, { element: 'fuego' });
    assert.equal(battle.targetKind(side, 0), 'ownSquare');
    assert.equal(battle.cast(side, 0, { x: 2, y: 11 }), true);
    assert.equal(board.at(2, 11), null);
    assert.equal(board.at(3, 11), other);
    const pending = battle.sides[1].board.pending;
    assert.equal(pending.length, tier);
    assert.ok(pending.every(p => p.spec.lvl === 2 && p.spec.element === 'agua' && p.power.heroId === 'exiss'));
  }
});

test('la IA selecciona un bloqueo válido y no consume recursos si no hay objetivo', () => {
  const battle = battleFor('halyare'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.ai = 1;
  board.grid.fill(null);
  putBlock(board, 0, 11, { element: 'fuego' });
  assert.equal(battle.cast(side, 0), false);
  assert.equal(board.mana, 10);
  const block = putBlock(board, 1, 11, { lvl: 2, element: 'agua' });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(block.lvl, 1);
});

test('la IA de Katyin selecciona una ficha propia', () => {
  const battle = battleFor('katyin'), side = prepareCast(battle, 2), board = side.board;
  side.cfg.ai = 1; board.grid.fill(null);
  assert.equal(battle.cast(side, 0), false);
  assert.equal(board.mana, 10);
  const gem = board.newGem('fuego');
  board.grid[board.idx(1, 11)] = gem;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(gem.e, 'agua');
});

test('Lúa elimina las dos filas con más fichas sin afectar bloques', () => {
  const battle = battleFor('lua'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const block = putBlock(board, 2, 9, { lvl: 2 });
  for (const [x, y] of [[0, 9], [1, 9], [0, 10], [1, 10], [2, 10], [0, 11]]) {
    board.grid[board.idx(x, y)] = board.newGem('agua');
  }
  assert.equal(battle.cast(side, 0), true);
  for (const [x, y] of [[0, 9], [1, 9], [0, 10], [1, 10], [2, 10]]) assert.equal(board.at(x, y), null);
  assert.equal(board.at(2, 9), block);
  assert.equal(board.at(0, 11).kind, 'g');
});

test('Fulvio impide liberar el primer nivel mediante combos, pero permite poderes y segundos niveles', () => {
  const battle = battleFor('fulvio', 1), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  const first = putBlock(board, 3, 11);
  const second = putBlock(board, 5, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.comboLockT, 1);
  assert.equal(board.unlock(first, 1, 'agua'), false);
  assert.equal(board.unlock(second, 1, 'agua'), true);
  assert.equal(second.lvl, 1);
  assert.equal(board.unlock(second, 1, 'agua'), false);
  assert.equal(board.unlock(first, 1), true);
  board.update(1);
  assert.equal(board.comboLockT, 0);
  assert.equal(board.unlock(second, 1, 'agua'), true);
});

test('Muralla convierte solo las fichas centrales en cuadros separados inmunes a oscuridad', () => {
  const battle = battleFor('brenton'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  const existing = putBlock(board, 3, 5, { id: 100000, lvl: 2 });
  const disappearing = board.newGem('luz'); disappearing.pop = 1;
  board.grid[board.idx(2, 6)] = disappearing;
  for (const [x, y, element] of [[2, 4, 'agua'], [3, 8, 'oscuridad'], [4, 10, 'fuego'], [1, 4, 'luz'], [5, 10, 'agua']]) {
    board.grid[board.idx(x, y)] = board.newGem(element);
  }
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(2, 4).kind, 'g');
  battle.rng.int = () => 0;
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const created = [[2, 4], [3, 8], [4, 10]].map(([x, y]) => board.at(x, y));
  assert.ok(created.every(block => block.kind === 'b' && block.w === 1 && block.lvl === 1 &&
    block.immune === 'oscuridad' && block.element === 'fuego'));
  assert.equal(new Set([existing, ...created].map(block => block.id)).size, 4);
  assert.equal(board.at(3, 5), existing);
  assert.equal(board.at(2, 6), disappearing);
  assert.equal(board.at(3, 6), null);
  assert.equal(board.at(1, 4).kind, 'g');
  assert.equal(board.at(5, 10).kind, 'g');
});

test('Muralla no gasta recursos sin fichas centrales y recalcula al llegar', () => {
  const battle = battleFor('brenton'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  board.grid[board.idx(1, 8)] = board.newGem('agua');
  board.grid[board.idx(2, 8)] = board.newGem('fuego');
  board.at(2, 8).pop = 1;
  putBlock(board, 3, 8);
  assert.equal(battle.canCast(side, 0), 'sin fichas centrales');
  assert.equal(battle.cast(side, 0), false);
  assert.equal(side.board.mana, 10);
  assert.deepEqual(side.staff[0], [3]);
  board.grid[board.idx(4, 9)] = board.newGem('agua');
  assert.equal(battle.cast(side, 0), true);
  board.grid[board.idx(4, 9)] = null;
  board.grid[board.idx(3, 10)] = board.newGem('luz');
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.at(3, 10).kind, 'b');
  assert.equal(board.at(4, 9), null);

  const vanished = battleFor('brenton'), caster = prepareCast(vanished, 3), defender = vanished.sides[1];
  defender.board.grid.fill(null);
  defender.board.grid[defender.board.idx(2, 8)] = defender.board.newGem('agua');
  assert.equal(vanished.cast(caster, 0), true);
  defender.board.grid[defender.board.idx(2, 8)] = null;
  vanished.time = defender.pendingPowers[0].at;
  vanished.update(0);
  assert.equal(defender.board.blocks().length, 0);
});

test('Muralla es inmune a combinaciones de oscuridad pero no a agua', () => {
  const battle = battleFor('brenton'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null); board.noRiseT = 20;
  board.grid[board.idx(3, 10)] = board.newGem('agua');
  putBlock(board, 3, 11);
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const block = board.at(3, 10);
  for (let x = 0; x < 3; x++) putBlock(board, x, 11);
  for (const element of ['oscuridad', 'agua']) {
    for (let x = 0; x < 3; x++) board.grid[board.idx(x, 10)] = board.newGem(element);
    board.update(0.01);
    assert.equal(board.at(3, 10).kind, element === 'oscuridad' ? 'b' : 'g');
    if (element === 'oscuridad') assert.equal(board.at(3, 10), block);
    board.update(0.3);
  }
});

test('Muralla respeta invisibilidad, el rival seleccionado y la copia de Exiss', () => {
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('eira')] });
  const battle = new Battle(config('Uno', 'brenton'), config('Dos', 'aodh'), 0, 7,
    [config('Tres', 'aodh'), config('Cuatro', 'aodh')]);
  battle.state = 'play';
  const side = prepareCast(battle, 3), defaultTarget = battle.sides[1], target = battle.sides[3];
  defaultTarget.board.grid.fill(null); target.board.grid.fill(null);
  defaultTarget.board.grid[defaultTarget.board.idx(2, 8)] = defaultTarget.board.newGem('agua');
  assert.equal(battle.selectAlternate(side), true);
  assert.equal(battle.cast(side, 0), false);
  target.board.grid[target.board.idx(4, 8)] = target.board.newGem('luz');
  target.board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(target.board.at(4, 8).kind, 'g');
  assert.equal(defaultTarget.board.at(2, 8).kind, 'g');
  assert.ok(battle.events.some(event => event.t === 'denied' && event.why === 'invisibilidad'));
  target.board.evasionT = 0;
  side.cooldowns[0][2] = 0;
  battle.time = side.alternateCooldownUntil;
  prepareCast(battle, 3);
  assert.equal(battle.selectAlternate(side), true);
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(target.board.at(4, 8).kind, 'b');
  assert.equal(defaultTarget.board.at(2, 8).kind, 'g');

  const copy = battleFor('exiss'), caster = prepareCast(copy, 2), rival = copy.sides[1], board = rival.board;
  caster.cfg.heroes[1] = makeHeroState('brenton');
  caster.lastAttacks[1] = { heroId: 'brenton', idx: 2, at: 0 };
  board.grid.fill(null);
  assert.equal(copy.cast(caster, 0), false);
  assert.equal(caster.board.mana, 10);
  board.grid[board.idx(2, 9)] = board.newGem('agua');
  board.grid[board.idx(4, 10)] = board.newGem('luz');
  assert.equal(copy.cast(caster, 0), true);
  assert.equal(rival.pendingPowers.length, 2);
  copy.time = rival.pendingPowers[0].at;
  copy.update(0);
  assert.equal(board.blocks().length, 2);
  assert.ok(board.blocks().every(block => block.immune === 'oscuridad' && block.element === 'fuego'));
});

test('Brenton coloca un cuadro inmune por fila inferior sobre fichas o huecos sin sustituir bloqueos', () => {
  const battle = battleFor('brenton'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  const existing = [];
  for (const [y, allowed] of [[11, 2], [10, 4], [9, 0]]) {
    for (let x = 0; x < 7; x++) if (x !== allowed) existing.push(putBlock(board, x, y, { lvl: 2 }));
  }
  board.grid[board.idx(2, 11)] = board.newGem('agua');
  board.grid[board.idx(0, 9)] = board.newGem('luz');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(2, 11).kind, 'g');
  battle.rng.int = () => 0;
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const created = [[2, 11], [4, 10], [0, 9]].map(([x, y]) => board.at(x, y));
  assert.ok(created.every(block => block.kind === 'b' && block.w === 1 && block.lvl === 1 &&
    block.immune === 'oscuridad' && block.element === 'fuego'));
  assert.equal(new Set([...existing, ...created].map(block => block.id)).size, existing.length + 3);
  assert.ok(existing.every(block => board.at(block.x, block.y) === block && block.lvl === 2));
  assert.equal(board.unlock(created[0], 1, 'oscuridad'), false);
  assert.equal(board.unlock(created[0], 1, 'agua'), true);
});

test('Brenton omite filas ocupadas y la invisibilidad evita sus cuadros', () => {
  const battle = battleFor('brenton'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  const existing = Array.from({ length: 7 }, (_, x) => putBlock(board, x, 10));
  const disappearing = board.newGem('agua');
  disappearing.pop = 1;
  board.grid[board.idx(0, 11)] = disappearing;
  battle.rng.int = () => 0;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.ok(existing.every(block => board.at(block.x, 10) === block));
  assert.equal(board.at(0, 11), disappearing);
  assert.equal(board.at(1, 11).kind, 'b');
  assert.equal(board.at(0, 9).kind, 'b');
  side.cooldowns[0][1] = 0; side.board.mana = 10;
  board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 9);
});

test('Exiss repite los tres aceros de Brenton con sus inmunidades y elemento', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  side.cfg.heroes[1] = makeHeroState('brenton');
  side.lastAttacks[1] = { heroId: 'brenton', idx: 1, at: 0 };
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 6);
  assert.ok(board.blocks().every(block => block.immune === 'oscuridad' && block.element === 'fuego'));
  assert.deepEqual([9, 10, 11].map(y => board.blocks().filter(block => block.y === y).length), [2, 2, 2]);
});

test('la daga de Calai convierte una ficha aleatoria y sus vecinas sin alterar bloqueos ni huecos', () => {
  const battle = battleFor('calai'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  for (const [x, y] of [[3, 8], [2, 7], [3, 7], [4, 7], [2, 8], [4, 9], [6, 8]]) {
    board.grid[board.idx(x, y)] = board.newGem(['agua', 'luz', 'fuego', 'oscuridad', 'naturaleza'][(x + y) % 5]);
  }
  const existing = putBlock(board, 4, 8, { id: 100000, lvl: 2 });
  const disappearing = board.newGem('agua');
  disappearing.pop = 1;
  board.grid[board.idx(2, 9)] = disappearing;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(3, 8).kind, 'g');
  assert.deepEqual(target.pendingPowers[0].power, { heroId: 'calai', idx: 2 });
  battle.rng.pick = choices => choices.find(choice => choice.x === 3 && choice.y === 8);
  battle.rng.int = () => 0;
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  const center = board.at(3, 8);
  assert.equal(center.kind, 'b');
  assert.equal(center.lvl, 2);
  assert.equal(center.element, 'fuego');
  const neighbors = [[2, 7], [3, 7], [4, 7], [2, 8], [4, 9]].map(([x, y]) => board.at(x, y));
  assert.ok(neighbors.every(block => block.kind === 'b' && block.w === 1 && block.lvl === 1 && block.element === 'fuego'));
  assert.equal(new Set([existing.id, center.id, ...neighbors.map(block => block.id)]).size, 7);
  assert.equal(board.at(4, 8), existing);
  assert.equal(board.at(3, 9), null);
  assert.equal(board.at(2, 9), disappearing);
  assert.equal(board.at(6, 8).kind, 'g');
});

test('la explosión de Calai respeta los bordes, la invisibilidad y los tableros sin fichas', () => {
  const battle = battleFor('calai'), side = prepareCast(battle, 3), target = battle.sides[1], board = target.board;
  board.grid.fill(null);
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) board.grid[board.idx(x, y)] = board.newGem('agua');
  battle.rng.int = () => 0;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.at(0, 0).lvl, 2);
  assert.ok([[1, 0], [0, 1], [1, 1]].every(([x, y]) => board.at(x, y).lvl === 1));
  side.cooldowns[0][2] = 0; side.board.mana = 10;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.blocks().length, 4);
  side.cooldowns[0][2] = 0; side.board.mana = 10;
  board.grid[board.idx(5, 11)] = board.newGem('agua');
  board.evasionT = 5;
  assert.equal(battle.cast(side, 0), true);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.at(5, 11).kind, 'g');
});

test('Exiss repite la daga de Calai con el elemento del acompañante', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), target = battle.sides[1], board = target.board;
  side.cfg.heroes[1] = makeHeroState('calai');
  side.lastAttacks[1] = { heroId: 'calai', idx: 2, at: 0 };
  board.grid.fill(null);
  board.grid[board.idx(0, 11)] = board.newGem('agua');
  assert.equal(battle.cast(side, 0), true);
  assert.equal(target.pendingPowers.length, 2);
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  assert.equal(board.at(0, 11).lvl, 2);
  assert.equal(board.at(0, 11).element, 'fuego');
});

test('Calai recibe maná solo al liberar bloques durante el tiempo activo', () => {
  const battle = battleFor('calai', 1), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const block = putBlock(board, 0, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.blockManaT, 3);
  const before = board.mana;
  board.unlock(block, 1);
  assert.equal(board.mana, before);
  board.unlock(block, 1);
  assert.equal(board.mana, before + 1);
  const later = putBlock(board, 1, 11);
  board.update(3);
  assert.equal(board.blockManaT, 0);
  const expiredMana = board.mana;
  board.unlock(later, 1);
  assert.equal(board.mana, expiredMana);
});

test('la cúpula de Kirië detiene combos en tránsito sin bloquear poderes enemigos', () => {
  const battle = battleFor('kirie'), side = prepareCast(battle, 1), board = side.board;
  const enemy = battle.sides[1];
  board.grid.fill(null);
  enemy.board.onCombo(4, 1, 'agua', { agua: 4 });
  assert.equal(board.pending[0].common, true);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.comboShieldT, 5);
  enemy.staff[0] = [1]; enemy.board.mana = 10;
  assert.equal(battle.cast(enemy, 0), true);
  assert.equal(board.pending.length, 2);
  board.update(1.2);
  assert.equal(board.pending.length, 0);
  assert.equal(board.blocks().length, 1);
  assert.equal(board.blocks()[0].lvl, 2);
  assert.equal(board.lastIn.length, 1);
  assert.equal(board.lastIn[0].lvl, 2);
});

test('la cúpula protege hasta su vencimiento y no bloquea la ayuda del equipo', () => {
  for (const [at, beneficial, expected] of [[4.9, false, 0], [5, false, 1], [4.9, true, 1]]) {
    const battle = battleFor('kirie'), side = prepareCast(battle, 1), board = side.board;
    board.grid.fill(null);
    assert.equal(battle.cast(side, 0), true);
    board.pending.push({ at, spec: { w: 1 }, common: true, beneficial });
    board.update(5);
    assert.equal(board.blocks().length, expected);
  }
});

test('Kirië quita un nivel de una barra y regenera maná solo por combos que atacan durante cinco segundos', () => {
  const battle = battleFor('kirie', 1), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  const protectedBar = putBlock(board, 0, 9, { w: 2, lvl: 2, protectT: 3 });
  const bar = putBlock(board, 2, 10, { w: 3, lvl: 2 });
  const other = putBlock(board, 0, 11, { w: 2, lvl: 2 });
  const square = putBlock(board, 6, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(protectedBar.lvl, 2);
  assert.equal(bar.lvl, 1);
  assert.equal(other.lvl, 2);
  assert.equal(square.lvl, 2);
  assert.equal(board.comboManaT, 5);
  board.grid.fill(null);
  const starting = board.mana;
  board.mana = 0;
  battle.gainMana(side, 1);
  const bonus = board.mana;
  board.mana = starting;
  const combo = (size) => {
    board.comboAcc = size; board.chain = 1; board.comboElems = { agua: size }; board.quiet = 0.6;
    board.update(0);
  };
  combo(3);
  assert.equal(board.mana, starting);
  combo(4);
  assert.ok(Math.abs(board.mana - starting - bonus) < 1e-9);
  board.update(5);
  assert.equal(board.comboManaT, 0);
  const expiredMana = board.mana;
  combo(4);
  assert.equal(board.mana, expiredMana);
});

test('Kirië mantiene su regeneración aunque no haya barras y respeta el máximo de maná', () => {
  const battle = battleFor('kirie'), side = prepareCast(battle, 3), board = side.board;
  board.grid.fill(null);
  assert.equal(battle.cast(side, 0), true);
  board.mana = 9.9;
  board.comboAcc = 4; board.chain = 1; board.comboElems = { fuego: 4 }; board.quiet = 0.6;
  board.update(0);
  assert.equal(board.mana, 10);
});

test('Dharani protege frente a combos y lanza un cuadro de naturaleza por segundo durante cinco segundos', () => {
  const battle = battleFor('dharani'), side = prepareCast(battle, 3), target = battle.sides[1].board;
  for (const member of battle.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  assert.equal(battle.cast(side, 0), true);
  assert.equal(side.board.comboShieldT, 5);
  battle.setActive(side, 1);
  const attacks = () => battle.events.filter(event => event.t === 'attack' && event.side === 0);
  for (let second = 1; second <= 5; second++) {
    for (let i = 0; i < 19; i++) battle.update(0.05);
    assert.equal(attacks().length, second - 1);
    battle.update(0.05);
    assert.equal(attacks().length, second);
    const sent = target.pending.filter(item => item.power?.heroId === 'dharani');
    assert.ok(sent.every(item => item.spec.w === 1 && item.spec.cover === 'naturaleza'));
  }
  assert.equal(side.board.comboShieldT, 0);
  assert.equal(side.natureWards.length, 0);
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(attacks().length, 5);
});

test('el talismán de Dharani convierte un solo cuadro completo y respeta barras y protección', () => {
  const battle = battleFor('dharani'), side = prepareCast(battle, 1), board = side.board;
  side.hero.lvl = 30; side.hero.sk[0] = 5;
  board.grid.fill(null);
  const protectedSquare = putBlock(board, 0, 8, { lvl: 2, protectT: 3 });
  const bar = putBlock(board, 1, 9, { w: 2, lvl: 2 });
  const square = putBlock(board, 3, 10, { lvl: 2 });
  const other = putBlock(board, 4, 11, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 8), protectedSquare);
  assert.equal(board.at(1, 9), bar);
  assert.equal(board.at(3, 10).kind, 'g');
  assert.equal(square.lvl, 0);
  assert.equal(board.at(4, 11), other);
});

test('el talismán mayor de Dharani quita un nivel a la barra válida más alta', () => {
  const battle = battleFor('dharani'), side = prepareCast(battle, 2), board = side.board;
  side.hero.lvl = 30; side.hero.sk[1] = 5;
  board.grid.fill(null);
  const protectedSquare = putBlock(board, 0, 7, { lvl: 2, protectT: 3 });
  const bar = putBlock(board, 1, 8, { w: 2, lvl: 2 });
  const square = putBlock(board, 4, 9, { lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(protectedSquare.lvl, 2);
  assert.equal(bar.lvl, 1);
  assert.equal(board.at(1, 8), bar);
  assert.equal(board.at(2, 8), bar);
  assert.equal(square.lvl, 2);
});

test('el talismán mayor de Dharani también quita un nivel a un cuadro', () => {
  const battle = battleFor('dharani'), side = prepareCast(battle, 2), board = side.board;
  board.grid.fill(null);
  const square = putBlock(board, 0, 9, { lvl: 2 });
  const bar = putBlock(board, 2, 10, { w: 2, lvl: 2 });
  assert.equal(battle.cast(side, 0), true);
  assert.equal(board.at(0, 9), square);
  assert.equal(square.lvl, 1);
  assert.equal(bar.lvl, 2);
});

test('la protección natural se pausa y Exiss puede duplicar sus disparos', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2);
  side.cfg.heroes[1] = makeHeroState('dharani');
  side.lastAttacks[1] = { heroId: 'dharani', idx: 2, at: 0 };
  for (const member of battle.sides) { member.board.grid.fill(null); member.board.noRiseT = 20; }
  assert.equal(battle.cast(side, 0), true);
  battle.paused = true;
  for (let i = 0; i < 20; i++) battle.update(0.05);
  assert.equal(side.board.comboShieldT, 5);
  assert.equal(battle.sides[1].board.pending.length, 0);
  battle.paused = false;
  for (let i = 0; i < 20; i++) battle.update(0.05);
  const pending = battle.sides[1].board.pending;
  assert.equal(pending.length, 2);
  assert.ok(pending.every(item => item.power.heroId === 'exiss' && item.spec.cover === 'naturaleza'));
});

test('Exiss copia el primer poder del acompañante conservando su elemento', () => {
  for (const [ally, element, level] of [['eira', 'agua', 2], ['aodh', 'fuego', 1]]) {
    const battle = battleFor('exiss'), side = prepareCast(battle, 1);
    side.cfg.heroes[1] = makeHeroState(ally);
    assert.equal(battle.cast(side, 0), true);
    const attack = battle.sides[1].board.pending[0];
    assert.equal(attack.spec.element, element);
    assert.equal(attack.spec.lvl, level);
    assert.deepEqual(attack.power, { heroId: 'exiss', idx: 0 });
  }
});

test('Exiss copia defensas y no consume recursos si el poder del acompañante está pendiente', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 1);
  side.cfg.heroes[1] = makeHeroState('everard');
  assert.equal(battle.cast(side, 0), true);
  assert.ok(side.board.reflectT >= 5);
  const skill = HEROES.find(hero => hero.id === 'brenton').skills[2], effects = skill.fx;
  skill.fx = [];
  try {
    side.cfg.heroes[1] = makeHeroState('brenton');
    side.lastAttacks[1] = { heroId: 'brenton', idx: 2, at: 0 };
    side.staff[0] = [2]; side.board.mana = 10;
    assert.equal(battle.canCast(side, 0), 'pendiente');
    assert.equal(battle.cast(side, 0), false);
    assert.equal(side.board.mana, 10);
    assert.deepEqual(side.staff[0], [2]);
  } finally { skill.fx = effects; }
});

test('Exiss repite el último poder ofensivo del acompañante y exige un ataque previo', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2), rival = battle.sides[1];
  assert.equal(battle.canCast(side, 0), 'sin ataque previo');
  assert.equal(battle.cast(side, 0), false);
  assert.equal(side.board.mana, 10);
  battle.setActive(side, 1);
  side.staff[1] = [2];
  assert.equal(battle.cast(side, 0), true);
  assert.deepEqual(side.lastAttacks[1], { heroId: 'eira', idx: 1, at: 0 });
  battle.setActive(side, 0);
  side.board.mana = 10;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(rival.pendingPowers.length, 3);
  assert.deepEqual(rival.pendingPowers.slice(1).map(item => item.power), [
    { heroId: 'exiss', idx: 1 }, { heroId: 'exiss', idx: 1 },
  ]);
});

test('Exiss repite el último ataque de combo del acompañante conservando su forma y elemento', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 3), rival = battle.sides[1];
  battle.setActive(side, 1);
  side.board.onCombo(10, 1, 'agua', { agua: 10 });
  assert.deepEqual(side.lastAttacks[1], { heroId: 'eira', at: 0, combo: { w: 7, lvl: 1, element: 'agua' } });
  rival.board.pending.length = 0;
  battle.setActive(side, 0);
  assert.equal(battle.cast(side, 0), true);
  assert.equal(rival.board.pending.length, 3);
  assert.ok(rival.board.pending.every(item => item.spec.w === 7 && item.spec.element === 'agua' &&
    item.power.heroId === 'exiss' && item.power.idx === 2));
});

test('Exiss limita el nivel copiado al menor nivel de ambos poderes', () => {
  for (const [allyLevel, expected] of [[1, 3], [4, 6]]) {
    const battle = battleFor('exiss'), side = battle.sides[0];
    side.cfg.heroes[1] = makeHeroState('alasse');
    side.heroes[0].sk[2] = 4;
    side.heroes[1].sk[1] = allyLevel;
    battle.setActive(side, 1);
    side.staff[1] = [2]; side.board.mana = 10;
    assert.equal(battle.cast(side, 0), true);
    battle.sides[1].board.pending.length = 0;
    battle.setActive(side, 0);
    side.staff[0] = [3]; side.board.mana = 10;
    assert.equal(battle.cast(side, 0), true);
    assert.equal(battle.sides[1].board.pending.length, expected);
    assert.ok(battle.sides[1].board.pending.every(item => item.spec.element === 'luz'));
  }
});

test('los efectos de ataque diferidos copiados por Exiss conservan el elemento del acompañante', () => {
  const battle = battleFor('exiss'), side = prepareCast(battle, 2);
  side.cfg.heroes[1] = makeHeroState('levana');
  side.lastAttacks[1] = { heroId: 'levana', idx: 2, at: 0 };
  assert.equal(battle.cast(side, 0), true);
  side.board.onEchoCombo();
  const attack = battle.sides[1].board.pending[0];
  assert.equal(attack.spec.element, 'oscuridad');
  assert.deepEqual(attack.power, { heroId: 'exiss', idx: 1 });
});

test('un cuadrado 2x2 cuenta cuatro fichas y propaga la rotura como una línea normal', () => {
  const battle = battleFor('eira');
  const board = battle.sides[0].board;
  board.grid.fill(null);
  for (const [x, y] of [[0, 10], [1, 10], [0, 11], [1, 11]]) board.grid[board.idx(x, y)] = board.newGem('agua');
  putBlock(board, 2, 11);
  const resistant = putBlock(board, 3, 11, { lvl: 2 });
  board.update(0);
  assert.deepEqual(battle.events.filter(event => event.t === 'match').map(event => event.n), [4]);
  assert.equal(board.at(2, 11).kind, 'g');
  assert.equal(resistant.lvl, 1);
  assert.equal(battle.events.filter(event => event.t === 'blockFree').length, 1);
});

test('una combinación propaga la rotura por los lados y se detiene en un bloque de dos niveles', () => {
  const battle = battleFor('eira');
  const board = battle.sides[0].board;
  board.grid.fill(null);
  for (let x = 0; x < 3; x++) board.grid[board.idx(x, 11)] = board.newGem('agua');
  const bar = putBlock(board, 3, 11, { w: 2 });
  const next = putBlock(board, 5, 11);
  const resistant = putBlock(board, 6, 11, { lvl: 2 });
  const behind = putBlock(board, 6, 10);
  const branch = putBlock(board, 4, 10);
  const branchEnd = putBlock(board, 4, 9);
  const diagonal = putBlock(board, 2, 9);
  board.update(0);
  for (const block of [bar, next, branch, branchEnd]) assert.equal(board.at(block.x, block.y).kind, 'g');
  assert.equal(board.at(6, 11), resistant);
  assert.equal(resistant.lvl, 1);
  assert.equal(board.at(6, 10), behind);
  assert.equal(board.at(2, 9), diagonal);
  assert.equal(battle.events.filter(event => event.t === 'blockFree').length, 4);
});

test('la cadena respeta el elemento permitido o inmune y no atraviesa un bloqueo incompatible', () => {
  for (const [restriction, breaks] of [
    [{ only: 'agua' }, true], [{ only: 'fuego' }, false],
    [{ immune: 'fuego' }, true], [{ immune: 'agua' }, false],
  ]) {
    const board = battleFor('eira').sides[0].board;
    board.grid.fill(null);
    for (let x = 0; x < 3; x++) board.grid[board.idx(x, 11)] = board.newGem('agua');
    putBlock(board, 3, 11);
    const restricted = putBlock(board, 4, 11, restriction);
    const behind = putBlock(board, 5, 11);
    board.update(0);
    assert.equal(board.at(3, 11).kind, 'g');
    assert.equal(board.at(4, 11).kind, breaks ? 'g' : 'b');
    assert.equal(board.at(5, 11).kind, breaks ? 'g' : 'b');
    if (!breaks) { assert.equal(board.at(4, 11), restricted); assert.equal(board.at(5, 11), behind); }
  }
});

test('las combinaciones simultáneas conservan sus elementos sin golpear dos veces el mismo bloque', () => {
  const battle = battleFor('eira');
  const board = battle.sides[0].board;
  board.grid.fill(null);
  for (let x = 0; x < 3; x++) {
    board.grid[board.idx(x, 11)] = board.newGem('agua');
    board.grid[board.idx(x, 10)] = board.newGem(['luz', 'agua', 'naturaleza'][x]);
    board.grid[board.idx(x, 9)] = board.newGem('fuego');
  }
  putBlock(board, 3, 11);
  putBlock(board, 3, 10);
  putBlock(board, 3, 9);
  putBlock(board, 4, 11, { only: 'fuego' });
  putBlock(board, 5, 11);
  const resistant = putBlock(board, 4, 10, { lvl: 2 });
  board.update(0);
  assert.equal(board.at(4, 11).kind, 'g');
  assert.equal(board.at(5, 11).kind, 'g');
  assert.equal(board.at(4, 10), resistant);
  assert.equal(resistant.lvl, 1);
  assert.equal(battle.events.filter(event => event.t === 'blockFree').length, 5);
});

test('al liberar un bloque se transmite su aspecto anterior sin alterar las restricciones', () => {
  const battle = battleFor('eira');
  const board = battle.sides[0].board;
  board.grid.fill(null);
  assert.equal(board.spawn({ w: 2, lvl: 2, element: 'fuego', only: 'agua', x: 0 }), true);
  const block = board.blocks()[0];
  assert.equal(board.unlock(block, 1, 'fuego'), false);
  assert.equal(block.lvl, 2);
  assert.equal(board.unlock(block, 1, 'agua'), true);
  assert.equal(block.lvl, 1);
  assert.equal(board.unlock(block, 1, 'agua'), true);
  const event = battle.events.find(event => event.t === 'blockFree');
  assert.equal(event.block.lvl, 1);
  assert.equal(event.block.only, 'agua');
  assert.equal(event.block.element, 'fuego');
  assert.equal(event.block.w, 2);
  assert.equal(board.at(0, 0).kind, 'g');
  assert.equal(board.at(1, 0).kind, 'g');
});

test('el nivel del personaje potencia ataques y defensa con el mismo bono del cliente', () => {
  const results = [1, 10].map(level => {
    const attack = battleFor('azariel'), attacker = prepareCast(attack, 1);
    attacker.hero.lvl = level;
    assert.equal(attack.powerMul(attacker, attacker.hero, 0), (1 + 0.05 * (level - 1)) * 1.1);
    assert.equal(attack.cast(attacker, 0), true);
    attacker.hero.sk[0] = 4;
    assert.equal(attack.powerMul(attacker, attacker.hero, 0), (1 + 0.05 * (level - 1)) * 1.6 * 1.1);
    const defense = battleFor('everard'), defender = prepareCast(defense, 1);
    defender.hero.lvl = level;
    assert.equal(defense.cast(defender, 0), true);
    return { blocks: attack.sides[1].board.pending.length, reflect: defender.board.reflectT };
  });
  assert.equal(results[0].blocks, 1);
  assert.equal(results[1].blocks, 2);
  assert.ok(results[1].reflect > results[0].reflect);
});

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

test('los personajes tienen tres poderes y los implementados se pueden ejecutar', () => {
  let seed = 1;
  let count = 0;
  for (const hero of HEROES) {
    assert.equal(hero.skills.length, 3, `${hero.name} debe tener tres poderes`);
    for (let tier = 1; tier <= 3; tier++) {
      const skill = hero.skills[tier - 1];
      if (!skill.fx.length) {
        const battle = battleFor(hero.id, 0, seed++);
        const side = prepareCast(battle, tier);
        assert.equal(battle.canCast(side, 0), 'pendiente', `${hero.name}: ${skill.name} debe quedar deshabilitado`);
        continue;
      }
      for (const fx of skill.fx) {
        assert.ok(EFFECTS.has(fx.o), `${hero.name}: ${skill.name} usa efecto desconocido ${fx.o}`);
      }

      const battle = battleFor(hero.id, 0, seed++);
      const side = prepareCast(battle, tier);
      if (hero.id === 'halyare' && tier === 3) side.board.lastCommonIn = [{ w: 3, lvl: 1, element: 'agua' }];
      if (hero.id === 'candance' && tier === 2) putBlock(side.board, 0, 0);
      if (hero.id === 'helliva' && tier === 3) putBlock(battle.sides[1].board, 0, 0, { element: 'agua' });
      if (hero.id === 'exiss' && tier > 1) side.lastAttacks[1] = { heroId: 'eira', idx: 0, at: 0 };
      const kind = battle.targetKind(side, 0);
      let target;
      if (kind === 'rivalGem') target = battle.sides[1].board.gems()[0];
      else if (kind === 'ownGem') target = side.board.gems()[0];
      else if (kind === 'element') target = { element: 'agua' };
      else if (kind === 'ownVerticalBlock') { assert.equal(side.board.spawn({ w: 1, h: 3, x: 0 }), true); target = { x: 0, y: 1 }; }
      else if (kind) { putBlock(side.board, 0, 0); target = { x: 0, y: 0 }; }
      assert.equal(battle.cast(side, 0, target), true, `${hero.name}: ${skill.name} no se pudo lanzar`);
      assert.equal(battle.events.at(-1).name, skill.name);
      count++;
    }
  }
  assert.equal(count, HEROES.reduce((sum, hero) => sum + hero.skills.filter(skill => skill.fx.length).length, 0));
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

test('Nerea devuelve el último ataque recibido con una capa de hielo de dos desbloqueos', () => {
  const battle = battleFor('nerea'), side = prepareCast(battle, 2), foe = battle.sides[1];
  side.board.grid.fill(null);
  battle.send(foe, [{ w: 3, lvl: 1, element: 'fuego', immune: 'oscuridad' }]);
  side.board.update(1.2);
  assert.equal(side.board.lastIn.length, 1);
  assert.equal(battle.cast(side, 0), true);
  const spec = foe.board.pending[0].spec;
  assert.deepEqual([spec.w, spec.lvl, spec.cover, spec.element, spec.immune], [3, 2, 'agua', 'fuego', 'oscuridad']);
  assert.equal(side.board.lastIn[0].lvl, 1);
  foe.board.grid.fill(null);
  foe.board.pending.length = 0;
  assert.equal(foe.board.spawn(spec), true);
  const returned = foe.board.blocks()[0];
  assert.equal(foe.board.unlock(returned), true);
  assert.equal(returned.lvl, 1);
  assert.equal(foe.board.unlock(returned), true);
  assert.equal(foe.board.at(returned.x, returned.y).kind, 'g');
});

test('el espejo de Nerea conserva hileras independientes y no inventa ataques', () => {
  const battle = battleFor('nerea'), side = prepareCast(battle, 2), foe = battle.sides[1].board;
  assert.equal(battle.cast(side, 0), true);
  assert.equal(foe.pending.length, 0);
  side.cooldowns[0][1] = 0; side.board.mana = 10;
  const row = Array.from({ length: 7 }, (_, x) => ({
    kind: 'b', id: x + 1, x, y: 0, w: 1, lvl: 1, element: 'luz', ay: 0, flash: 0,
  }));
  side.board.lastIn = [{ w: 7, attackRow: true, row }, { w: 7, bottomRow: true }];
  assert.equal(battle.cast(side, 0), true);
  assert.equal(foe.pending.length, 2);
  assert.ok(foe.pending[0].spec.row.every(block => block.lvl === 2 && block.cover === 'agua' && block.element === 'luz'));
  assert.ok(row.every(block => block.lvl === 1 && block.cover === undefined));
  assert.equal(foe.pending[1].spec.bottomRow, true);
  assert.equal(foe.pending[1].spec.lvl, 2);
  assert.equal(foe.pending[1].spec.cover, 'agua');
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
