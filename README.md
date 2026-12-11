# PuntoJunto

Mapa de Cataluña para encontrar **un mismo local donde dejar paquetes de Vinted de varias empresas** (InPost, SEUR, GLS, Vinted Go y Correos).

- Web: se publica con GitHub Pages.
- Datos: `data/places.json` (locales ya unidos) y `data/meta.json` (fecha y estado de cada fuente).
- Actualización: `.github/workflows/actualizar.yml` ejecuta `scripts/update.mjs` cada madrugada. Si una fuente falla, o devuelve muchos menos puntos de lo normal, se conservan sus últimos datos buenos.

## Fuentes
| Empresa | Fuente |
|---|---|
| InPost | API pública de puntos (`api-global-points.easypack24.net`) |
| GLS | Buscador público de GLS Spain (`api.shop.gls-spain.es`) |
| Vinted Go | Mapa público de vintedgo.com |
| Correos | OpenStreetMap (Overpass), oficinas y Citypaq |
| SEUR | Buscador público de puntos Pickup (`seur.com/miseur`) |

## Ejecutar a mano
```
node scripts/update.mjs
```
Para lanzar la actualización desde GitHub: pestaña **Actions → Actualizar puntos y publicar → Run workflow**.
