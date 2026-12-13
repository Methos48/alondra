import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Database } from './db.js';
import { createServer } from './server.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT debe ser un puerto válido.');
  process.exit(1);
}

const databasePath = process.env.DATABASE_PATH
  ? resolve(process.env.DATABASE_PATH)
  : fileURLToPath(new URL('../data/alondra-cifrada.sqlite', import.meta.url));
mkdirSync(dirname(databasePath), { recursive: true });
const db = new Database(databasePath);
db.init();
const developmentBalances = process.env.ALONDRA_DEVELOPMENT_BALANCES ?? '1';
if (developmentBalances !== '0' && developmentBalances !== '1') {
  console.error('ALONDRA_DEVELOPMENT_BALANCES debe ser 0 o 1.');
  process.exit(1);
}
const server = createServer(db, { authoritativeProfiles: true, developmentBalances: developmentBalances === '1' });
server.listen(port, '0.0.0.0', () => console.log(`Alondra escucha en el puerto ${port}`));

function shutdown() {
  server.closeAllGames();
  server.close(() => { db.close(); process.exit(0); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
