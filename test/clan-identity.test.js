import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Social } from '../src/social.js';

test('identidad de clan registra errores y conserva afiliación desconocida', t => {
  const failure = new Error('fallo de lectura');
  const log = t.mock.method(console, 'error', () => {});
  const warning = t.mock.method(console, 'warn', () => {});
  const db = { clanOf() { throw failure; } };
  const social = new Social({ db });
  assert.deepEqual(social.clanIdentity('usuario'), { clan: 'Sin clan' });
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments[0], /afiliación de clan/);
  assert.equal(log.mock.calls[0].arguments[1], failure);
  assert.equal(warning.mock.callCount(), 0);
  delete db.clanOf;
  assert.deepEqual(social.clanIdentity('usuario'), { clan: 'Sin clan' });
  assert.equal(log.mock.callCount(), 1);
  assert.equal(warning.mock.callCount(), 1);
  assert.match(warning.mock.calls[0].arguments[0], /afiliación de clan.*clanOf/);
  db.clanOf = () => null;
  assert.deepEqual(social.clanIdentity('usuario'), { clan: 'Sin clan', hasClan: false });
  db.clanOf = () => ({ name: 'Sin clan' });
  assert.deepEqual(social.clanIdentity('usuario'), { clan: 'Sin clan', hasClan: true });
  assert.equal(warning.mock.callCount(), 1);
});
