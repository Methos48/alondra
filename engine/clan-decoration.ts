import { piezas, pixies, type PiezaClan } from './catalogo-tienda.js';
import { crearEstadoComprasPrueba, DecoracionError, estadoComprasPruebaValido, type DecoracionPrueba, type ObjetoPerfilPrueba } from './compras-prueba.js';

export const CLAN_ROLES = [
  { id: 'accept_requests', label: 'Aceptar solicitudes' },
  { id: 'reject_requests', label: 'Rechazar solicitudes' },
  { id: 'kick_members', label: 'Expulsar miembros' },
  { id: 'use_background', label: 'Usar o quitar fondos' },
  { id: 'use_shield', label: 'Usar escudos' },
  { id: 'place_decoration', label: 'Colocar decoraciones' },
  { id: 'move_decoration', label: 'Mover decoraciones' },
  { id: 'resize_decoration', label: 'Redimensionar decoraciones' },
  { id: 'lock_decoration', label: 'Fijar o soltar decoraciones' },
  { id: 'remove_decoration', label: 'Quitar decoraciones' },
] as const;
export type ClanRole = typeof CLAN_ROLES[number]['id'];

export function validClanRole(value: unknown): value is ClanRole {
  return CLAN_ROLES.some(role => role.id === value);
}

export function clanCan(member: { leader: boolean; subleader?: boolean; roles?: readonly ClanRole[] } | undefined, role: ClanRole): boolean {
  return !!member && (member.leader || !!member.subleader && !!member.roles?.includes(role));
}

export const CLAN_GUARDS = [
  { id: 'real', label: 'Real' },
  { id: 'primera', label: 'Primera' },
  { id: 'segunda', label: 'Segunda' },
  { id: 'tercera', label: 'Tercera' },
  { id: 'cuarta', label: 'Cuarta' },
  { id: 'quinta', label: 'Quinta' },
] as const;
export type ClanGuard = typeof CLAN_GUARDS[number]['id'];
export const CLAN_GUARD_MAX = 10;

export interface ClanRosterMember {
  username: string;
  leader: boolean;
  subleader?: boolean;
  roles?: readonly ClanRole[];
  guard?: ClanGuard | null;
}

export function validClanGuard(value: unknown): value is ClanGuard {
  return CLAN_GUARDS.some(guard => guard.id === value);
}

export function clanCanKick(actor: ClanRosterMember | undefined, target: ClanRosterMember): boolean {
  return !!actor && actor.username !== target.username && !target.leader &&
    clanCan(actor, 'kick_members') && (actor.leader || !target.subleader);
}

export function clanCanAssignGuard(actor: ClanRosterMember | undefined, target: ClanRosterMember, guard: ClanGuard | null): boolean {
  return !!actor && !target.leader && (actor.leader || !!actor.subleader && !!actor.guard && !target.subleader &&
    (guard === actor.guard || guard === null && target.guard === actor.guard));
}

export const CLAN_GUARD_ERRORS = {
  'server.error.clan.guardLeader': 'El líder encabeza Guardia Real y no puede cambiar de guardia.',
  'server.error.clan.guardRoyal': 'Guardia Real está dirigida por el líder del clan.',
  'server.error.clan.guardSubleader': 'Esta guardia ya tiene un sublíder.',
  'server.error.clan.guardFull': 'Esta guardia ya tiene nueve miembros. El décimo puesto está reservado al encargado.',
} as const;
function guardError(errorCode: keyof typeof CLAN_GUARD_ERRORS): { error: string; errorCode: string } {
  return { error: CLAN_GUARD_ERRORS[errorCode], errorCode };
}

export function clanGuardError(members: readonly ClanRosterMember[], target: ClanRosterMember, guard: ClanGuard | null): { error: string; errorCode: string } | null {
  if (target.leader) return guardError('server.error.clan.guardLeader');
  if (guard === null) return null;
  if (target.subleader && guard === 'real') return guardError('server.error.clan.guardRoyal');
  const others = members.filter(member => member.username !== target.username && member.guard === guard);
  if (target.subleader) {
    return others.some(member => member.subleader || member.leader) ? guardError('server.error.clan.guardSubleader') : null;
  }
  return others.filter(member => !member.subleader && !member.leader).length >= CLAN_GUARD_MAX - 1
    ? guardError('server.error.clan.guardFull') : null;
}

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

export function clanActionRoles(state: ClanDecoration, action: ClanAction): ClanRole[] {
  switch (action.type) {
    case 'buy': return [];
    case 'use': {
      const piece = piezasClan.find(piece => piece.imagen === action.piece);
      return [piece?.categoria === 'Paisajes' ? 'use_background' : piece?.categoria === 'Escudos' ? 'use_shield' : 'place_decoration'];
    }
    case 'remove': return ['remove_decoration'];
    case 'clear_background': return ['use_background'];
    case 'update': {
      const object = action.object;
      if (!object || typeof object !== 'object') throw new DecoracionError('server.error.clan.action.objectInvalid');
      const current = state.decoracion.objetos.find(item => item.piezaId === object.piezaId && item.unidad === object.unidad);
      if (!current) throw new DecoracionError('server.error.clan.action.objectMissing');
      const roles: ClanRole[] = [];
      if (current.x !== object.x || current.y !== object.y) roles.push('move_decoration');
      if (current.ancho !== object.ancho) roles.push('resize_decoration');
      if (current.bloqueado !== object.bloqueado) roles.push('lock_decoration');
      if (!roles.length) throw new DecoracionError('server.error.clan.action.noChanges');
      return roles;
    }
    default: throw new DecoracionError('server.error.clan.actionInvalid');
  }
}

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
