# Litosfera

Más de 290,000 terremotos de magnitud 4.5 o más, desde 1973 hasta hace unos minutos, en un globo que se gira, se filtra y se corta para ver las placas hundirse.

**[Abrir la demostración](https://juliocondor.vercel.app/litosfera)**

![Japón: los sismos se hunden hacia el oeste siguiendo la placa del Pacífico](docs/japon.jpg)

> **In English.** Litosfera puts the whole USGS catalogue of M ≥ 4.5 earthquakes since 1973 on a WebGL2 globe written without a map or 3D library. New earthquakes are fetched live from the USGS. Linked filters over time, depth, magnitude and place update all charts in about 5 ms. You can draw a vertical section anywhere and watch a slab descend. It also fits the Gutenberg–Richter and Omori–Utsu laws to whatever you select. The interface is available in English.

## Qué hay dentro

- **Globo en WebGL2 sin bibliotecas.** Cada sismo se dibuja a su profundidad real.
- **Filtros cruzados.** Cada sismo lleva una máscara de bits con los filtros que no cumple. Un histograma cuenta los que solo fallan el suyo, así que una sola pasada actualiza todo: unos 5 ms para el catálogo entero.
- **Cortes verticales.** Traza una línea en el globo y se proyectan los sismos cercanos a ella.
- **Estadística.** Valor *b* por máxima verosimilitud (Aki–Utsu) con el error de Shi y Bolt, y réplicas ajustadas a la ley de Omori–Utsu.
- **Datos ligeros.** 4.3 MB en columnas de enteros, en lugar de los cientos de CSV originales.
- **Al día.** Lo posterior a los datos guardados se pide a la API pública del USGS al abrir la página y cada cinco minutos. Si no responde, el resto sigue funcionando.

![La ley de Gutenberg–Richter para la zona elegida](docs/magnitud.jpg)

## Cómo ejecutarlo

```bash
npm install
npm run dev
npm test
npm run data     # opcional: vuelve a descargar y procesar el catálogo
```

La descarga llega hasta el último trimestre terminado. No es obligatorio repetirla, pero la página pide menos datos si se hace de vez en cuando. Va por trimestres y continúa donde se quedó si se interrumpe.

## Cómo sé que funciona

- El ajuste recupera valores conocidos de *b* y de Omori a partir de catálogos sintéticos.
- Los filtros se comparan con un recuento por fuerza bruta.
- Con los datos reales, el corte de Tonga debe hundirse hacia el oeste.

## Límites

- El catálogo es más completo ahora que en los años setenta. El aumento de sismos pequeños viene sobre todo de tener más estaciones, no de que tiemble más.
- Los sismos recientes son preliminares: el USGS corrige a menudo su magnitud y profundidad.
- La magnitud de cada sismo es la preferida por el USGS y mezcla escalas distintas.
- Las réplicas se eligen por distancia y tiempo, así que pueden colarse sismos sin relación.
- Los filtros usan cajones: trimestres, décimas de magnitud y 10 km de profundidad.
- No sirve para predecir terremotos.

## Datos y referencias

- Sismos: [USGS, ANSS Comprehensive Catalog](https://earthquake.usgs.gov/data/comcat/), dominio público. De los 293,174 registros guardados se descartaron 2 incompletos.
- Placas: Bird (2003), modelo PB2002, en la versión de [fraxen/tectonicplates](https://github.com/fraxen/tectonicplates) (ODC-By).
- Costas: Natural Earth, a través de `world-atlas`.

Licencia MIT para el código.
