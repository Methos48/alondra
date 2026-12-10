// Datos del juego: elementos, razas, héroes, campos de combate.
// Fuente: "Historia de Alondra", "Alondra" (documento de diseño) y "Pantallas del Juego".
// Todo el contenido está en datos para poder ampliarlo sin tocar el motor.

export type Elem = 'luz' | 'fuego' | 'agua' | 'naturaleza' | 'oscuridad';
export type Race = 'humano' | 'enano' | 'elfoBlanco' | 'elfoOscuro' | 'orco';

export const ELEMS: Elem[] = ['luz', 'fuego', 'agua', 'naturaleza', 'oscuridad'];

export const EL: Record<Elem, { name: string; color: string; dark: string; light: string; race: Race }> = {
  luz: { name: 'Luz', color: '#f4d03f', dark: '#b8860b', light: '#fff6b0', race: 'elfoBlanco' },
  fuego: { name: 'Fuego', color: '#e74c3c', dark: '#922b21', light: '#ffb199', race: 'enano' },
  agua: { name: 'Agua', color: '#3498db', dark: '#1b4f8a', light: '#a9d6ff', race: 'humano' },
  naturaleza: { name: 'Naturaleza', color: '#2ecc71', dark: '#1b7a43', light: '#b5f0c8', race: 'orco' },
  oscuridad: { name: 'Oscuridad', color: '#5d6d7e', dark: '#1c2833', light: '#aeb6bf', race: 'elfoOscuro' },
};

// Quién domina a quién. El diagrama de fortalezas del documento no venía en el texto,
// así que se dedujo de los poderes (p. ej. "bloque de fuego solo se libera con agua",
// "bloques de fuego inmunes a la oscuridad", "bloques de luz no se rompen con hojas").
// Ciclo: agua > fuego > oscuridad > luz > naturaleza > agua.   <-- AJUSTAR si el diseño original es otro
export const BEATS: Record<Elem, Elem> = {
  agua: 'fuego', fuego: 'oscuridad', oscuridad: 'luz', luz: 'naturaleza', naturaleza: 'agua',
};

export const RACES: Record<Race, { name: string; elem: Elem; kingdom: string; color: string }> = {
  humano: { name: 'Humanos', elem: 'agua', kingdom: 'Reino de Aden', color: '#2f80c9' },
  enano: { name: 'Enanos', elem: 'fuego', kingdom: 'Reino del Cráter Averno', color: '#c0392b' },
  elfoBlanco: { name: 'Elfos blancos', elem: 'luz', kingdom: 'Reino de Avneet', color: '#d4ac0d' },
  elfoOscuro: { name: 'Elfos oscuros', elem: 'oscuridad', kingdom: 'Reino de Kalinove', color: '#566573' },
  orco: { name: 'Orcos', elem: 'naturaleza', kingdom: 'Reino de Ancok', color: '#239b56' },
};
export const RACE_ORDER: Race[] = ['humano', 'orco', 'elfoOscuro', 'elfoBlanco', 'enano'];

// ---------- Poderes ----------
// Cada poder es una lista de efectos primitivos ("fx") que interpreta battle.ts.
export interface Fx { o: string; [k: string]: any }
export interface Skill { name: string; desc: string; fx: Fx[] }
export interface HeroDef {
  id: string; name: string; race: Race; king?: boolean; role: 'ataque' | 'defensa' | 'mixto';
  weapon: string; bio: string; skills: [Skill, Skill, Skill];
  cost: number;          // oro para comprarlo
  field: number;         // campo de combate (0-4) donde se desbloquea la compra
  start?: boolean;       // lo tiene el jugador al terminar el tutorial
  kingLevel?: number;    // nivel de jugador que lo desbloquea (stand-in de la habilidad "Gran Rey" del clan)
}
const S = (name: string, desc: string, ...fx: Fx[]): Skill => ({ name, desc, fx });
const blk = (n: number, extra: Partial<Fx> = {}): Fx => ({ o: 'blk', n, ...extra });

export const HEROES: HeroDef[] = [
  // ---------------- HUMANOS (agua) ----------------
  { id: 'eira', name: 'Eira', race: 'humano', role: 'mixto', weapon: 'Báculo Anani', start: true, cost: 0, field: 0,
    bio: 'Princesa del Reino de Aden. Al tocar el cristal helado despertó al dios dragón de hielo y absorbió parte de su poder.',
    skills: [
      S('Cristal helado', 'Lanza 1 cuadro de hielo.', blk(1, { cover: 'agua', lvl: 2 })),
      S('Congelar el fuego', 'Congela las fichas de fuego del rival.', { o: 'frzG', e: 'fuego', n: 99, t: 4 }),
      S('Bloque de hielo', 'Bloque de hielo de 3 casillas que no se dispersa fácil.', blk(1, { w: 3, lvl: 2, cover: 'agua' })),
    ] },
  { id: 'guthrie', name: 'Guthrie', race: 'humano', role: 'mixto', weapon: 'Espada Okon', cost: 450, field: 0,
    bio: 'Soldado reacio de 18 años que encontró la espada de los elfos oscuros en las cavernas de los enanos.',
    skills: [
      S('Cuadro sólido', 'Lanza 1 bloque sólido.', blk(1)),
      S('Noche cerrada', 'Tus fichas de luz pasan a oscuridad.', { o: 'conv', from: 'luz', to: 'oscuridad', n: 99 }),
      S('Neblina', 'Oscurece la pantalla del rival.', { o: 'blind', t: 2.5, f: 1 }),
    ] },
  { id: 'azariel', name: 'Azariel', race: 'humano', role: 'defensa', weapon: 'Dos espadas', cost: 700, field: 1,
    bio: 'Soldado de 20 años, mejor amigo de Guthrie. Su rostro quedó marcado por las bombas enanas.',
    skills: [
      S('Cuadro sólido', 'Lanza 1 bloque sólido.', blk(1)),
      S('Viento helado', 'Al cruzar sus espadas congela 2 fichas del rival.', { o: 'frzG', n: 2, t: 5 }),
      S('Mil filos', 'Destruye todos los bloques sólidos de tu pantalla.', { o: 'unlAll' }),
    ] },
  { id: 'everard', name: 'Everard', race: 'humano', role: 'defensa', weapon: 'Escudo del ojo mágico', cost: 1100, field: 2,
    bio: 'Jefe del ejército humano. Su escudo con un ojo mágico predice el futuro cercano.',
    skills: [
      S('Escudo reflectante', 'Devuelve los ataques que lleguen durante unos segundos.', { o: 'reflect', t: 5 }),
      S('Contraataque', 'Copia y devuelve el último ataque recibido.', { o: 'cpy' }),
      S('Predicción', 'Predice y elimina los ataques durante unos segundos.', { o: 'shield', t: 4 }),
    ] },
  { id: 'sagar', name: 'Rey Sagar', race: 'humano', king: true, role: 'mixto', weapon: 'Tridente', cost: 0, field: 0, kingLevel: 10,
    bio: 'Rey humano. Inició la guerra para forjar una espada curativa que salvara a su esposa Nerea.',
    skills: [
      S('Lanza del rey', 'Lanza 1 bloque.', blk(1)),
      S('Tridente', 'Elimina 3 bloques y cada uno suma maná.', { o: 'unl', n: 3, full: true, mana: 0.4 }),
      S('Marea', 'Libera 2 bloques completos y recupera maná.', { o: 'unl', n: 2, full: true }, { o: 'mana', n: 2 }),
    ] },
  // ---------------- ENANOS (fuego) ----------------
  { id: 'aodh', name: 'Aodh', race: 'enano', role: 'defensa', weapon: 'Pico y bombas', start: true, cost: 0, field: 0,
    bio: 'Joven minero de 70 años, mano derecha del jefe de minería y hermano mayor de Dhananjay.',
    skills: [
      S('Bomba de mina', 'Lanza 1 bloque.', blk(1)),
      S('Excavación', 'Cava una columna y puede hallar maná extra.', { o: 'col' }, { o: 'mana', n: 1 }),
      S('Cráter', 'Una explosión debilita bloques de dos filas.', { o: 'crater' }),
    ] },
  { id: 'dhananjay', name: 'Dhananjay', race: 'enano', role: 'ataque', weapon: 'Bolso de mini bombas', cost: 450, field: 0,
    bio: 'Princesa enana de "10" años (20 en el juego). Ama ver el mundo arder.',
    skills: [
      S('Mini bomba', 'Quita un nivel de bloqueo de un bloque.', { o: 'unl', n: 1 }),
      S('Tres bombas', 'Lanza 3 cuadros de bloque.', blk(3, { spread: true })),
      S('Detonación', 'Quita un nivel a varios bloques.', { o: 'unl', n: 3 }),
    ] },
  { id: 'mishal', name: 'Mishal', race: 'enano', role: 'mixto', weapon: 'Explosivos de alto alcance', cost: 1100, field: 2,
    bio: 'Anciano de 300 años, jefe de minería de Averno.',
    skills: [
      S('Barrenar', 'Elimina 1 bloque sólido.', { o: 'unl', n: 1, full: true }),
      S('Explosión sísmica', 'Revuelve las fichas del tablero rival.', { o: 'shuf' }),
      S('Autovoladura', 'Quita un nivel a 2 de tus bloques.', { o: 'unl', n: 2 }),
    ] },
  { id: 'ashbil', name: 'Ashbil', race: 'enano', role: 'mixto', weapon: 'Yunque y martillo', cost: 1500, field: 3,
    bio: 'Gran herrero, criado como hermano del rey Ember.',
    skills: [
      S('Doble temple', 'Tu próximo poder se ejecuta dos veces.', { o: 'dbl' }),
      S('Martillazo', 'Lanza 1 bloque.', blk(1)),
      S('Desarmar', 'El rival no puede usar poderes por unos segundos.', { o: 'silence', t: 3 }),
    ] },
  { id: 'ember', name: 'Rey Ember', race: 'enano', king: true, role: 'ataque', weapon: 'Martillo Ignus', cost: 0, field: 0, kingLevel: 30,
    bio: 'Rey pacifista y gran herrero. Porta el Martillo Ignus, arma sagrada heredada de rey en rey.',
    skills: [
      S('Martillo', 'Lanza 1 bloque.', blk(1)),
      S('Bolas de fuego', 'Lanza 3 cuadros de fuego de 2 niveles.', blk(3, { lvl: 2, cover: 'fuego', spread: true })),
      S('Brasa pura', 'Bloque de fuego que solo se libera con agua.', blk(1, { w: 3, cover: 'fuego', only: 'agua' })),
    ] },
  // ---------------- ELFOS BLANCOS (luz) ----------------
  { id: 'halia', name: 'Halia', race: 'elfoBlanco', role: 'ataque', weapon: 'Arco Kira', cost: 450, field: 0,
    bio: 'Aprendiz preferida de Círdan. Recibe el arco legendario para cumplir una misión entre los orcos.',
    skills: [
      S('Flecha de luz', 'Lanza 1 bloque de luz.', blk(1, { cover: 'luz' })),
      S('Triple flecha', 'Lanza 3 bloques de luz.', blk(3, { cover: 'luz', spread: true })),
      S('Lluvia radiante', '5 bloques que solo se liberan con fichas de oscuridad.', blk(5, { cover: 'luz', only: 'oscuridad', spread: true })),
    ] },
  { id: 'alasse', name: 'Alasse', race: 'elfoBlanco', role: 'ataque', weapon: 'Espada', cost: 700, field: 1,
    bio: 'Generala del ejército, tiene 400 años. Fue enviada a negociar con todas las razas.',
    skills: [
      S('Estocada', 'Lanza 1 bloque.', blk(1)),
      S('Barra de luz', 'Lanza 1 barra de 3 bloques.', blk(1, { w: 3 })),
      S('Cinco estocadas', '5 cuadros de luz dispersos.', blk(5, { cover: 'luz', spread: true })),
    ] },
  { id: 'calimey', name: 'Calimey', race: 'elfoBlanco', role: 'defensa', weapon: 'Libro del ojo', cost: 1500, field: 3,
    bio: 'Aprendiz de Círdan con un libro de hechizos que le da premoniciones.',
    skills: [
      S('Conjuro', 'Conjura un cuadro de bloque.', blk(1)),
      S('Ojo espía', 'Lanza 2 cuadros de bloque.', blk(2, { spread: true })),
      S('Premonición', 'Devuelve los ataques durante unos segundos.', { o: 'reflect', t: 5 }),
    ] },
  { id: 'artaher', name: 'Artaher', race: 'elfoBlanco', role: 'mixto', weapon: 'Nunchaku', cost: 1900, field: 4,
    bio: 'Consejero del rey, 2000 años de edad. Estratega muy inteligente.',
    skills: [
      S('Golpe corto', 'Lanza 1 bloque.', blk(1)),
      S('Ataque y defensa', 'Destruye un bloque tuyo y lanza uno al rival.', { o: 'unl', n: 1, full: true }, blk(1)),
      S('Defensa perfecta', 'Destruye una barra tuya y lanza una barra al rival.', { o: 'unl', n: 1, full: true, minWidth: 2 }, blk(1, { w: 3 })),
    ] },
  { id: 'arothir', name: 'Rey Arothir', race: 'elfoBlanco', king: true, role: 'ataque', weapon: 'Espada', cost: 0, field: 0, kingLevel: 25,
    bio: 'Rey de los elfos blancos, devoto de los dioses.',
    skills: [
      S('Estocada real', 'Lanza 1 bloque.', blk(1)),
      S('Luz purificadora', 'Bloque que solo destruyen fichas oscuras.', blk(1, { w: 2, cover: 'luz', only: 'oscuridad' })),
      S('Rayo cegador', 'Enceguece la pantalla del rival.', { o: 'blind', t: 3.5, f: 1 }),
    ] },
  // ---------------- ELFOS OSCUROS (oscuridad) ----------------
  { id: 'ayla', name: 'Ayla', race: 'elfoOscuro', role: 'mixto', weapon: 'Mazo de vientos', cost: 450, field: 0,
    bio: 'Generala de 200 años, la mujer más joven en ocupar el cargo.',
    skills: [
      S('Ráfaga', 'Lanza 1 bloque.', blk(1)),
      S('Huracán', 'Revuelve el tablero rival.', { o: 'shuf' }),
      S('Vendaval', 'El rival no puede mover la mitad izquierda del tablero.', { o: 'frzCols', t: 3.5 }),
    ] },
  { id: 'levana', name: 'Levana', race: 'elfoOscuro', role: 'ataque', weapon: 'Arpa siniestra', cost: 700, field: 1,
    bio: 'Mercenaria de 300 años. Su arpa despierta espectros.',
    skills: [
      S('Espectro', 'Petrifica el tablero rival con 1 cuadro de oscuridad.', blk(1, { lvl: 2, cover: 'oscuridad' })),
      S('Melodía siniestra', 'Devuelve hasta 2 bloques de tu tablero al rival.', { o: 'returnBlocks', n: 2 }),
      S('Réquiem', 'Durante 6 s tus combos resucitan como bloques en el tablero enemigo.', { o: 'echo', t: 6 }),
    ] },
  { id: 'mahina', name: 'Mahina', race: 'elfoOscuro', role: 'ataque', weapon: 'Báculo', cost: 1100, field: 2,
    bio: 'Hechicera clériga de 600 años.',
    skills: [
      S('Corrupción', 'Convierte 2 fichas del rival en bloques de oscuridad.', { o: 'cvB', n: 2, cover: 'oscuridad' }),
      S('Barra oscura', 'Lanza una barra de 3 de oscuridad.', blk(1, { w: 3, cover: 'oscuridad' })),
      S('Ritual oscuro', '3 barras verticales de 2 cuadros de oscuridad.', blk(3, { h: 2, spread: true, cover: 'oscuridad' })),
    ] },
  { id: 'nahiara', name: 'Nahiara', race: 'elfoOscuro', role: 'ataque', weapon: 'Daga de oscuridad', cost: 1900, field: 4,
    bio: 'Asesina asalariada de 200 años.',
    skills: [
      S('Puñalada', 'Lanza 1 bloque.', blk(1)),
      S('Lluvia de dagas', 'Lanza 3 cuadros desde arriba.', blk(3, { spread: true })),
      S('Daga oscura', 'Transforma fichas de luz del rival en bloques.', { o: 'cvB', from: 'luz', n: 4 }),
    ] },
  { id: 'amaris', name: 'Reina Amaris', race: 'elfoOscuro', king: true, role: 'ataque', weapon: 'Báculo de oscuridad', cost: 0, field: 0, kingLevel: 20,
    bio: 'Reina de los elfos oscuros. Hace las paces con sus rivales cuando los dioses regresan.',
    skills: [
      S('Sombra', 'Bloque que no se destruye con luz.', blk(1, { immune: 'luz' })),
      S('Tinieblas', 'Oscurece la mitad del tablero rival.', { o: 'blind', t: 4, f: 0.5 }),
      S('Eclipse', '3 cuadros oscuros inmunes a la luz.', blk(3, { immune: 'luz', cover: 'oscuridad', spread: true })),
    ] },
  // ---------------- ORCOS (naturaleza) ----------------
  { id: 'garland', name: 'Garland', race: 'orco', role: 'defensa', weapon: 'Semillas', start: true, cost: 0, field: 0,
    bio: 'Investigador de botánica de 60 años. Combina plantas para descubrir nuevas propiedades.',
    skills: [
      S('Semilla', 'Una enredadera atrapa fichas del rival.', { o: 'frzG', n: 3, t: 5 }),
      S('Enredadera', 'Una enredadera tapa parte de la pantalla rival.', { o: 'blind', t: 3, f: 0.6 }),
      S('Matorral', 'Frena el ascenso de fichas nuevas un rato.', { o: 'norise', t: 5 }),
    ] },
  { id: 'harland', name: 'Harland', race: 'orco', role: 'defensa', weapon: 'Espada y guante mágico', cost: 450, field: 0,
    bio: 'Príncipe orco de 50 años, aún más pacifista que su padre.',
    skills: [
      S('Tajo', 'Lanza 1 bloque.', blk(1)),
      S('Hoja invasora', 'Convierte fichas de agua del rival en naturaleza.', { o: 'cvE', from: 'agua', to: 'naturaleza', n: 4 }),
      S('Guante mágico', 'Evita los ataques del rival durante unos segundos.', { o: 'shield', t: 5 }),
    ] },
  { id: 'tenchi', name: 'Tenchi', race: 'orco', role: 'ataque', weapon: 'Guadaña', cost: 1500, field: 3,
    bio: 'Jardinero y principal seguidor de la princesa Nyére.',
    skills: [
      S('Corte', 'Lanza 1 bloque.', blk(1)),
      S('Doble corte', 'Lanza 2 bloques.', blk(2, { spread: true })),
      S('Maleza', 'Raíces atrapan 4 fichas del rival.', { o: 'frzG', n: 4, t: 6 }),
    ] },
  { id: 'haslet', name: 'Haslet', race: 'orco', role: 'mixto', weapon: 'Hacha con gema', cost: 1900, field: 4,
    bio: 'Prometido de la princesa. Su hacha lleva una gema que brilla.',
    skills: [
      S('Hachazo', 'Lanza 1 bloque.', blk(1)),
      S('Doble hachazo', 'Lanza 2 bloques.', blk(2, { spread: true })),
      S('Gema brillante', 'Durante 6 s los bloques que te lleguen pierden un nivel.', { o: 'autoUnl', t: 6 }),
    ] },
  { id: 'froilan', name: 'Rey Froilán', race: 'orco', king: true, role: 'mixto', weapon: 'Hacha de Aiyana', cost: 0, field: 0, kingLevel: 15,
    bio: 'Rey guerrero de los orcos. Odia la oscuridad, aunque admite que hay elfos oscuros bondadosos.',
    skills: [
      S('Hachazo devolutivo', 'Devuelve el último ataque recibido, duplicado.', { o: 'cpy', mul: 2 }),
      S('Tajo vertical', 'Libera todos los bloques de una columna.', { o: 'colUnl' }),
      S('Furia verde', 'Maná x2 durante 5 s y tus fichas de agua pasan a naturaleza.', { o: 'manaX', t: 5 }, { o: 'conv', from: 'agua', to: 'naturaleza', n: 99 }),
    ] },
];

export const HERO_BY_ID: Record<string, HeroDef> = {};
for (const h of HEROES) HERO_BY_ID[h.id] = h;
export const heroElem = (h: HeroDef): Elem => RACES[h.race].elem;

// ---------- Campos de combate ----------
export interface FieldDef { name: string; race: Race; elem: Elem; minLevel: number; goldMul: number; bg: [string, string] }
export const FIELDS: FieldDef[] = [
  { name: 'Costa de Aden', race: 'humano', elem: 'agua', minLevel: 1, goldMul: 1, bg: ['#1b4f8a', '#0b2a4a'] },
  { name: 'Bosque de Ancok', race: 'orco', elem: 'naturaleza', minLevel: 4, goldMul: 1.3, bg: ['#1b7a43', '#0b3a20'] },
  { name: 'Torres de Kalinove', race: 'elfoOscuro', elem: 'oscuridad', minLevel: 8, goldMul: 1.6, bg: ['#34495e', '#10151c'] },
  { name: 'Jardines de Avneet', race: 'elfoBlanco', elem: 'luz', minLevel: 12, goldMul: 1.9, bg: ['#b8860b', '#5a4306'] },
  { name: 'Cráter Averno', race: 'enano', elem: 'fuego', minLevel: 16, goldMul: 2.3, bg: ['#922b21', '#3b0f0b'] },
];

export const MEDALS = ['Novato', 'Aprendiz', 'Guerrero', 'Caballero', 'Gran Maestro', 'El Grande'];
export const MEDAL_WINS = [0, 5, 20, 50, 120, 300];

export const AI_NAMES = ['El Grande', 'Sahony', 'Garlo', 'Kaelen', 'Mirabel', 'Thorin', 'Lyra', 'Draven', 'Yuna', 'Bruno',
  'Nyx', 'Orik', 'Selene', 'Ragnar', 'Isolde', 'Fenrir'];
export const AI_CLANS = ['El tren del norte', 'Hijos del Cráter', 'Luz de Avneet', 'Sombra Eterna', 'Raíces', 'Marea Alta', 'Los Libres'];
