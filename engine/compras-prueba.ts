import { piezas, type PiezaDecoracion } from './catalogo-tienda.js';

export type TipoMoneda = 'especial' | 'oro' | 'plata' | 'bronce';
type SaldosMonedas = Record<TipoMoneda, number>;
type PerfilPrueba = number | string | EstadoPrueba;

export interface PrecioPrueba {
  moneda: 'oro';
  cantidad: number;
}

export interface EstadoPrueba {
  saldos: SaldosMonedas;
  piezas: string[];
  decoracion: DecoracionPrueba;
}

export interface ObjetoPerfilPrueba {
  piezaId: string;
  unidad: number;
  x: number;
  y: number;
  ancho: number;
  bloqueado: boolean;
}

export interface DecoracionPrueba {
  paisaje?: string;
  aro?: string;
  escudo?: string;
  objetos: ObjetoPerfilPrueba[];
}

const monedas: TipoMoneda[] = ['especial', 'oro', 'plata', 'bronce'];
const estados = new Map<PerfilPrueba, EstadoPrueba>();
export const DECORATION_ERRORS = {
  'server.error.decoration.profileInvalid': 'El perfil de prueba no es válido.',
  'server.error.decoration.pieceInvalid': 'La pieza de prueba no es válida.',
  'server.error.decoration.priceInvalid': 'El precio de la pieza no es válido.',
  'server.error.decoration.priceMissing': 'La pieza no tiene un precio de prueba.',
  'server.error.decoration.balanceInvalid': 'El saldo de oro no es válido.',
  'server.error.decoration.notOwned': 'La pieza no pertenece a la biblioteca de prueba.',
  'server.error.decoration.positionInvalid': 'La posición del adorno no es válida.',
  'server.error.decoration.locked': 'Desfija el adorno antes de moverlo o cambiar su tamaño.',
  'server.error.decoration.objectMissing': 'No se encontró el adorno en el perfil.',
  'server.error.clan.action.objectInvalid': 'Adorno inválido',
  'server.error.clan.action.objectMissing': 'No se encontró el adorno en el clan.',
  'server.error.clan.action.noChanges': 'El adorno no tiene cambios.',
  'server.error.clan.actionInvalid': 'Acción de clan inválida',
} as const;
export class DecoracionError extends Error {
  constructor(readonly errorCode: keyof typeof DECORATION_ERRORS) {
    super(DECORATION_ERRORS[errorCode]);
  }
}
export function crearEstadoComprasPrueba(): EstadoPrueba {
  return {
    saldos: { bronce: 1000000, plata: 1000000, oro: 1000000, especial: 1000000 },
    piezas: [], decoracion: { objetos: [] },
  };
}

export function estadoComprasPruebaValido(value: unknown, catalogo: readonly PiezaDecoracion[] = piezas): value is EstadoPrueba {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>, balances = state.saldos;
  if (!balances || typeof balances !== 'object' || Array.isArray(balances)) return false;
  const amounts = balances as Record<string, unknown>;
  if (!monedas.every(key => typeof amounts[key] === 'number' && Number.isSafeInteger(amounts[key]) && (amounts[key] as number) >= 0) ||
      !Array.isArray(state.piezas) || !state.piezas.every(id => typeof id === 'string' && catalogo.some(piece => piece.imagen === id))) return false;
  const decor = state.decoracion;
  if (!decor || typeof decor !== 'object' || Array.isArray(decor)) return false;
  const d = decor as Record<string, unknown>, owned = state.piezas;
  if ((d.paisaje !== undefined && (!owned.includes(d.paisaje) || !catalogo.some(p => p.imagen === d.paisaje && p.categoria === 'Paisajes'))) ||
      (d.aro !== undefined && (!owned.includes(d.aro) || !catalogo.some(p => p.imagen === d.aro && p.categoria === 'Aros'))) ||
      (d.escudo !== undefined && (!owned.includes(d.escudo) || !catalogo.some(p => p.imagen === d.escudo && p.categoria === 'Escudos'))) ||
      !Array.isArray(d.objetos)) return false;
  const seen = new Set<string>();
  return d.objetos.every(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const obj = value as Record<string, unknown>;
    if (typeof obj.piezaId !== 'string' || typeof obj.unidad !== 'number' || !Number.isSafeInteger(obj.unidad) || obj.unidad < 1 ||
        obj.unidad > owned.filter(id => id === obj.piezaId).length ||
        !catalogo.some(p => p.imagen === obj.piezaId && (p.categoria === 'Muebles' || p.categoria === 'Personajes' || p.categoria === 'Escudos')) ||
        typeof obj.x !== 'number' || !Number.isFinite(obj.x) || obj.x < 0 || obj.x > 1 ||
        typeof obj.y !== 'number' || !Number.isFinite(obj.y) || obj.y < 0 || obj.y > 1 ||
        typeof obj.ancho !== 'number' || !Number.isFinite(obj.ancho) || obj.ancho < 0.08 || obj.ancho > 0.8 ||
        typeof obj.bloqueado !== 'boolean') return false;
    const key = `${obj.piezaId}:${obj.unidad}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function estadoPerfil(perfilId: PerfilPrueba): EstadoPrueba {
  if (typeof perfilId === 'object' && perfilId !== null) return perfilId;
  if (!((typeof perfilId === 'number' && Number.isSafeInteger(perfilId) && perfilId > 0) ||
      (typeof perfilId === 'string' && perfilId.length > 0))) throw new DecoracionError('server.error.decoration.profileInvalid');
  let estado = estados.get(perfilId);
  if (!estado) {
    estado = crearEstadoComprasPrueba();
    estados.set(perfilId, estado);
  }
  return estado;
}

export function obtenerPrecioPrueba(piezaId: string, catalogo: readonly PiezaDecoracion[] = piezas): PrecioPrueba {
  const pieza = catalogo.find(pieza => pieza.imagen === piezaId);
  if (!pieza) throw new DecoracionError('server.error.decoration.pieceInvalid');
  if (pieza.precioOro !== undefined) {
    if (!Number.isSafeInteger(pieza.precioOro) || pieza.precioOro <= 0) throw new DecoracionError('server.error.decoration.priceInvalid');
    return { moneda: 'oro', cantidad: pieza.precioOro };
  }
  let hash = 2166136261;
  for (let i = 0; i < piezaId.length; i++) hash = Math.imul(hash ^ piezaId.charCodeAt(i), 16777619);
  const value = hash >>> 0;
  return { moneda: 'oro', cantidad: (Math.floor(value / monedas.length) % 999) + 1 };
}

export function obtenerEstadoComprasPrueba(perfilId: PerfilPrueba): { saldos: SaldosMonedas; piezas: string[] } {
  const estado = estadoPerfil(perfilId);
  return { saldos: { ...estado.saldos }, piezas: [...estado.piezas] };
}

export function comprarPiezaPrueba(perfilId: PerfilPrueba, piezaId: string, cartera: { gold: number }, catalogo: readonly PiezaDecoracion[] = piezas): 'comprada' | 'saldo-insuficiente' {
  const estado = estadoPerfil(perfilId);
  const pieza = catalogo.find(item => item.imagen === piezaId);
  if (!pieza) throw new DecoracionError('server.error.decoration.priceMissing');
  const precio = obtenerPrecioPrueba(piezaId, catalogo);
  if (!Number.isSafeInteger(cartera.gold) || cartera.gold < 0) throw new DecoracionError('server.error.decoration.balanceInvalid');
  if (cartera.gold < precio.cantidad) return 'saldo-insuficiente';
  cartera.gold -= precio.cantidad;
  estado.piezas.push(piezaId);
  return 'comprada';
}

export function obtenerDecoracionPrueba(perfilId: PerfilPrueba): DecoracionPrueba {
  const decoracion = estadoPerfil(perfilId).decoracion;
  return { ...decoracion, objetos: decoracion.objetos.map(objeto => ({ ...objeto })) };
}

export function usarPiezaPrueba(perfilId: PerfilPrueba, piezaId: string, unidad: number, catalogo: readonly PiezaDecoracion[] = piezas): void {
  const estado = estadoPerfil(perfilId);
  const pieza = catalogo.find(item => item.imagen === piezaId);
  const cantidad = estado.piezas.filter(id => id === piezaId).length;
  if (!pieza || !Number.isSafeInteger(unidad) || unidad < 1 || unidad > cantidad) {
    throw new DecoracionError('server.error.decoration.notOwned');
  }
  if (pieza.categoria === 'Paisajes') estado.decoracion.paisaje = piezaId;
  else if (pieza.categoria === 'Aros') estado.decoracion.aro = piezaId;
  else if (pieza.categoria === 'Escudos') estado.decoracion.escudo = piezaId;
  else if (!estado.decoracion.objetos.some(objeto => objeto.piezaId === piezaId && objeto.unidad === unidad)) {
    estado.decoracion.objetos.push({ piezaId, unidad, x: 0.5, y: 0.5, ancho: 0.3, bloqueado: false });
  }
}

export function actualizarObjetoPrueba(perfilId: PerfilPrueba, actualizado: ObjetoPerfilPrueba): void {
  const objeto = estadoPerfil(perfilId).decoracion.objetos.find(item =>
    item.piezaId === actualizado.piezaId && item.unidad === actualizado.unidad);
  if (!objeto || !Number.isFinite(actualizado.x) || actualizado.x < 0 || actualizado.x > 1 ||
      !Number.isFinite(actualizado.y) || actualizado.y < 0 || actualizado.y > 1 ||
      !Number.isFinite(actualizado.ancho) || actualizado.ancho < 0.08 || actualizado.ancho > 0.8 ||
      typeof actualizado.bloqueado !== 'boolean') {
    throw new DecoracionError('server.error.decoration.positionInvalid');
  }
  if (objeto.bloqueado && (objeto.x !== actualizado.x || objeto.y !== actualizado.y || objeto.ancho !== actualizado.ancho)) {
    throw new DecoracionError('server.error.decoration.locked');
  }
  objeto.x = actualizado.x; objeto.y = actualizado.y;
  objeto.ancho = actualizado.ancho; objeto.bloqueado = actualizado.bloqueado;
}

export function quitarObjetoPrueba(perfilId: PerfilPrueba, piezaId: string, unidad: number): void {
  const objetos = estadoPerfil(perfilId).decoracion.objetos;
  const indice = objetos.findIndex(objeto => objeto.piezaId === piezaId && objeto.unidad === unidad);
  if (indice < 0) throw new DecoracionError('server.error.decoration.objectMissing');
  objetos.splice(indice, 1);
}
