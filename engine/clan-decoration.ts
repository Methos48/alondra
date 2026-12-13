import { piezas, pixies, type PiezaClan } from './catalogo-tienda.js';
import { crearEstadoComprasPrueba, estadoComprasPruebaValido, type DecoracionPrueba, type ObjetoPerfilPrueba } from './compras-prueba.js';

export const piezasClan: PiezaClan[] = [
  ...Array.from({ length: 6 }, (_, i): PiezaClan => ({
    nombre: `Escudo ${i + 1}`, categoria: 'Escudos', imagen: `clan/coleccion 1/escudos/${i + 1}.png`,
    descripcion: 'Un escudo para decorar el espacio del clan.', coleccion: 'Colección 1', precioOro: 500,
  })),
  ...Array.from({ length: 8 }, (_, i): PiezaClan => ({
    nombre: `Paisaje de Clan ${i + 1}`, categoria: 'Paisajes', imagen: `clan/coleccion 1/paisajes/${i + 1}.png`,
    descripcion: 'Un paisaje para el espacio compartido del clan.', coleccion: 'Colección 1', precioOro: 2000,
  })),
  ...piezas.filter(pieza => pieza.coleccion === 'Colección 1' && pieza.categoria === 'Muebles')
    .map((pieza): PiezaClan => ({
      ...pieza, categoria: 'Muebles', imagen: pieza.imagen.replace(pixies, 'clan/coleccion 1/'),
      archivoImagen: undefined,
      coleccion: 'Colección 1', precioOro: 1300,
    })),
  {
    nombre: 'Personaje de Clan 1', categoria: 'Personajes', imagen: 'clan/coleccion 1/personajes/1.png',
    descripcion: 'Un personaje para acompañar las historias del clan.', coleccion: 'Colección 1', precioOro: 2000,
  },
];

export interface ClanDecoration {
  revision: number;
  piezas: string[];
  decoracion: DecoracionPrueba;
}

export type ClanAction =
  | { type: 'buy'; piece: string }
  | { type: 'use'; piece: string; unit: number }
  | { type: 'update'; object: ObjetoPerfilPrueba }
  | { type: 'remove'; piece: string; unit: number }
  | { type: 'clear_background' };

export function emptyClanDecoration(): ClanDecoration {
  return { revision: 0, piezas: [], decoracion: { objetos: [] } };
}

export function normalizarEscudosClan(state: ClanDecoration): boolean {
  const shields = state.decoracion.objetos.filter(object =>
    piezasClan.some(piece => piece.imagen === object.piezaId && piece.categoria === 'Escudos'));
  if (!shields.length) return false;
  state.decoracion.escudo ??= shields[shields.length - 1].piezaId;
  state.decoracion.objetos = state.decoracion.objetos.filter(object => !shields.includes(object));
  return true;
}

export function validClanDecoration(value: unknown): value is ClanDecoration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  return typeof state.revision === 'number' && Number.isSafeInteger(state.revision) && state.revision >= 0 &&
    estadoComprasPruebaValido({ ...state, saldos: crearEstadoComprasPrueba().saldos }, piezasClan) &&
    (state.decoracion as DecoracionPrueba).aro === undefined;
}
