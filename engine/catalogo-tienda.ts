export const CATEGORIAS_PERFIL = ['Aros', 'Paisajes', 'Muebles', 'Personajes'] as const;
export const CATEGORIAS_CLAN = ['Escudos', 'Paisajes', 'Muebles', 'Personajes'] as const;
export type Categoria = typeof CATEGORIAS_PERFIL[number];
export type CategoriaClan = typeof CATEGORIAS_CLAN[number];

interface DatosPieza {
  nombre: string;
  imagen: string;
  imagenMovil?: string;
  archivoImagen?: string;
  descripcion: string;
  coleccion: string;
  precioOro?: number;
}

export interface AjusteAro {
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

export type Pieza = DatosPieza & (
  | { categoria: 'Aros'; ajusteAro: AjusteAro }
  | { categoria: Exclude<Categoria, 'Aros'> }
);
export type PiezaClan = DatosPieza & { categoria: CategoriaClan };
export type PiezaDecoracion = Pieza | PiezaClan;

export const raizImagenes = './imagenes/tienda/vista/';
export const pixies = 'coleccion/cozy/pixies/';
// Coordenadas de la abertura en el lienzo cuadrado, con margen para cubrir sus bordes.
const arosPixies: [string, string, AjusteAro][] = [
  ['Ala de pixie', 'aro ala pixie', { x: 50.1, y: 58.6, ancho: 63.8, alto: 60.8 }],
  ['Árbol', 'aro arbol', { x: 51.4, y: 47.2, ancho: 78, alto: 77.5 }],
  ['Campanilla', 'aro campanilla', { x: 50, y: 50.4, ancho: 76.5, alto: 80.8 }],
  ['Lioren', 'aro lioren', { x: 55.4, y: 57.9, ancho: 61.5, alto: 59.8 }],
  ['Lysenne', 'aro lysenne', { x: 57, y: 58.4, ancho: 62, alto: 59.8 }],
  ['Miri y su cola', 'aro miri cola', { x: 54.9, y: 54.5, ancho: 62.8, alto: 60.2 }],
  ['Miri durmiendo', 'aro miri durmiendo', { x: 50.5, y: 61.8, ancho: 69.8, alto: 63.5 }],
  ['Miri jugando', 'aro miri jugando', { x: 51.3, y: 61.4, ancho: 68.8, alto: 63.7 }],
  ['Miri', 'aro miri', { x: 51.4, y: 63.5, ancho: 65.5, alto: 60 }],
  ['Velmoria', 'aro principal', { x: 50.2, y: 49.6, ancho: 84, alto: 79.5 }],
  ['Ysel', 'aro ysel', { x: 54.8, y: 59.2, ancho: 56.8, alto: 54 }],
];
export const piezas: Pieza[] = [
  { nombre: 'La Casa del Árbol', categoria: 'Paisajes', imagen: `${pixies}paisajes/casa del arbol.webp`, imagenMovil: `${pixies}paisajes/casa del arbol movil.webp`, descripcion: 'Un refugio entre raíces antiguas, donde Lysenne escucha las historias recién nacidas.', coleccion: 'Velmoria' },
  { nombre: 'Jardín de las Pixies', categoria: 'Paisajes', imagen: `${pixies}paisajes/jardin de las pixies.webp`, imagenMovil: `${pixies}paisajes/jardin de las pixies movil.webp`, descripcion: 'Un jardín de promesas donde Ysel cuida las flores y Miri busca semillas de luz.', coleccion: 'Velmoria' },
  { nombre: 'El lago de los murmullos', categoria: 'Paisajes', imagen: `${pixies}paisajes/el lago de los murmurllos.webp`, imagenMovil: `${pixies}paisajes/el lago de los murmullos movil.webp`, descripcion: 'Un rincón de agua y luz que guarda las historias que aún esperan ser contadas.', coleccion: 'Velmoria' },
  { nombre: 'Cima Feliz', categoria: 'Paisajes', imagen: `${pixies}paisajes/paisaje cima feliz.webp`, imagenMovil: `${pixies}paisajes/paisaje cima feliz movil.webp`, descripcion: 'El mirador de los vientos, desde donde Lioren descubre nuevos caminos.', coleccion: 'Velmoria' },
  { nombre: 'Casita Campanilla', categoria: 'Paisajes', imagen: `${pixies}paisajes/casita campanilla.webp`, imagenMovil: `${pixies}paisajes/casita campanilla movil.webp`, descripcion: 'Un hogar acogedor iluminado por pequeñas luces, al final de un sendero de pétalos.', coleccion: 'Velmoria' },
  { nombre: 'Aro Fabelith', categoria: 'Aros', imagen: 'aros/aro fabelith.webp', ajusteAro: { x: 50.6, y: 50.5, ancho: 77.8, alto: 74.5 }, descripcion: 'Un marco de avatar inspirado en Fabelith.', coleccion: 'Fabelith' },
  { nombre: 'Aro Lith', categoria: 'Aros', imagen: 'aros/aro lith.webp', ajusteAro: { x: 50.4, y: 59.6, ancho: 63.2, alto: 60.8 }, descripcion: 'Un marco de avatar dedicado a Lith.', coleccion: 'Fabelith' },
  ...arosPixies.map(([nombre, archivo, ajusteAro]): Pieza => ({
    nombre: `Aro ${nombre}`, categoria: 'Aros', imagen: `${pixies}aura perfil/${archivo}.webp`,
    ajusteAro, descripcion: 'Un marco de avatar inspirado en el universo de Velmoria.', coleccion: 'Velmoria',
  })),
  ...[
    ['Estantería Árbol Antiguo', 'estanteria arbol antiguo'],
    ['Estantería Luna Llena', 'estanteria luna llena'],
    ['Estantería Luna Menguante', 'estanteria luna menguante'],
  ].map(([nombre, archivo]): Pieza => ({
    nombre, categoria: 'Muebles', imagen: `${pixies}muebles/${archivo}.webp`,
    descripcion: 'Una estantería para imaginar una biblioteca que crece con tus historias.', coleccion: 'Velmoria',
  })),
  ...[
    ['Lysenne', 'La guardiana de las historias y la memoria escrita.'],
    ['Lioren', 'El explorador de las alturas y los senderos del viento.'],
    ['Ysel', 'La cuidadora del jardín secreto y sus pequeñas maravillas.'],
    ['Miri', 'La curiosa compañera que descubre los rastros de luz.'],
  ].map(([nombre, descripcion]): Pieza => ({
    nombre, categoria: 'Personajes', imagen: `${pixies}personajes/${nombre.toLowerCase()}.webp`, descripcion, coleccion: 'Velmoria',
  })),
];

const preciosPerfil: Record<Categoria, number> = { Aros: 1000, Paisajes: 2000, Muebles: 1300, Personajes: 2000 };
for (const pieza of piezas) {
  if (pieza.coleccion !== 'Velmoria') continue;
  const original = pieza.categoria === 'Paisajes' ? pieza.imagenMovil : pieza.imagen;
  if (!original) throw new Error(`Falta la imagen móvil de ${pieza.nombre}.`);
  pieza.archivoImagen = original.replace(pixies, 'perfil/coleccion 1/').replace('aura perfil/', 'aros/');
  pieza.coleccion = 'Colección 1';
  pieza.precioOro = preciosPerfil[pieza.categoria];
}

export function rutaImagenPieza(imagen: string): string {
  const archivo = piezas.find(pieza => pieza.imagen === imagen || pieza.imagenMovil === imagen)?.archivoImagen ?? imagen;
  return archivo.startsWith('perfil/') || archivo.startsWith('clan/')
    ? './imagenes/tienda/' + archivo
    : raizImagenes + archivo;
}

export function imagenPieza(pieza: Pieza, clase: string): string {
  const fuenteMovil = pieza.imagenMovil
    ? `<source media="(max-width: 600px)" srcset="${encodeURI(rutaImagenPieza(pieza.imagenMovil))}">`
    : '';
  return `<picture>${fuenteMovil}<img class="${clase}" src="${rutaImagenPieza(pieza.imagen)}" alt="" loading="lazy" decoding="async"></picture>`;
}
