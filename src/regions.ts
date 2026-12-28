import { toVec } from './catalog';
import type { Circle } from './filter';
import type { Section } from './stats';

export interface Region { id: string; es: string; en: string; view: [lon: number, lat: number, zoom: number]; place?: Circle; section: Section }
const cut = (a: [number, number], b: [number, number], km = 100): Section => ({ a: toVec(...a), b: toVec(...b), km });
const at = (lon: number, lat: number, km: number): Circle => ({ center: toVec(lon, lat), km });

/** Cada corte cruza la fosa en perpendicular, de la placa que se hunde hacia el interior. */
export const REGIONS: Region[] = [
  { id: 'mundo', es: 'Todo el mundo', en: 'The whole world', view: [175, 2, 1], section: cut([176, -19], [-171, -21]) },
  { id: 'tonga', es: 'Tonga', en: 'Tonga', view: [-178, -21, 3.2], place: at(-177, -21, 1100), section: cut([176, -19], [-171, -21]) },
  { id: 'japon', es: 'Japón', en: 'Japan', view: [139, 39, 3.6], place: at(140, 38, 950), section: cut([130, 41.8], [146, 37.4]) },
  { id: 'andes', es: 'Andes', en: 'Andes', view: [-68, -21, 3.4], place: at(-68, -21, 1050), section: cut([-73, -21.5], [-60.5, -21.5]) },
  { id: 'java', es: 'Java y Sumatra', en: 'Java and Sumatra', view: [108, -6, 2.8], place: at(107, -5, 1350), section: cut([110.5, -12], [113, -4]) },
  { id: 'mexico', es: 'México y Guatemala', en: 'Mexico and Guatemala', view: [-95, 16.5, 4], place: at(-95, 16, 850), section: cut([-95.5, 13.2], [-91.6, 18.2]) },
  { id: 'hindukush', es: 'Hindú Kush', en: 'Hindu Kush', view: [71, 36.5, 5.5], place: at(71, 36.5, 500), section: cut([70.6, 33.8], [71.3, 39.2], 80) },
  { id: 'alaska', es: 'Alaska', en: 'Alaska', view: [-156, 57, 3.2], place: at(-158, 56, 1100), section: cut([-151, 56], [-155.5, 61.5]) },
  { id: 'atlantico', es: 'Dorsal atlántica', en: 'Mid-Atlantic Ridge', view: [-25, 0, 2.4], place: at(-23, 0, 1700), section: cut([-34, 3], [-26, -3]) },
];
