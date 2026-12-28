/** Profundidad → color: amarillo en superficie, violeta en el manto. La luminosidad baja siempre. */
export const STOPS: [number, [number, number, number]][] = [
  [0, [255, 226, 110]], [70, [255, 158, 82]], [300, [240, 88, 112]], [700, [178, 92, 226]],
];
export function depthColor(km: number): string {
  let i = 1;
  while (i < STOPS.length - 1 && km > STOPS[i][0]) i++;
  const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i];
  const k = Math.max(0, Math.min(1, (km - a) / (b - a)));
  return `rgb(${ca.map((v, j) => Math.round(v + (cb[j] - v) * k)).join(' ')})`;
}
