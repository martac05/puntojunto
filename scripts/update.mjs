// PuntoJunto · descarga diaria de puntos de los transportistas de Vinted en Cataluña.
// Uso: node scripts/update.mjs   (Node 20+, sin dependencias)
// Si una fuente falla, se conservan sus últimos datos válidos.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const OUT = new URL('../data/', import.meta.url);
const SRC = new URL('../data/sources/', import.meta.url);
const CP = ['08', '17', '25', '43']; // Barcelona, Girona, Lleida, Tarragona
const BOX = { s: 40.5, w: 0.15, n: 42.9, e: 3.35 };
const UA = 'PuntoJunto/1.0 (buscador sin ánimo de lucro de puntos de paquetería; actualización diaria)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inCat = (cp) => typeof cp === 'string' && CP.includes(cp.trim().slice(0, 2));
const today = new Date().toISOString().slice(0, 10);

async function get(url, opts = {}, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return opts.text ? await r.text() : await r.json();
    } catch (e) {
      if (i >= tries) throw new Error(`${url.slice(0, 90)} → ${e.message}`);
      await sleep(1500 * i);
    }
  }
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0); };
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const SMALL = new Set(['de', 'del', 'la', 'las', 'les', 'el', 'els', 'los', 'i', 'y', 'en', 'al', 'dels']);
const title = (s) => clean(s).toLowerCase().replace(/(^|[\s\-'(/·.])(\p{L}[\p{L}]*)/gu, (m, a, w) => (a && SMALL.has(w) ? a + w : a + w[0].toUpperCase() + w.slice(1))).replace(/\b(D|L)'(\p{L})/gu, (m, x, y) => x.toLowerCase() + "'" + y.toUpperCase());

// ---------- InPost (Punto Pack y Lockers; antes Mondial Relay) ----------
async function inpost() {
  const fields = 'name,type,status,location,location_description_1,address_details,functions,operating_hours_extended,location_247,print_in_store';
  const out = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const j = await get(`https://api-global-points.easypack24.net/v1/points?country=ES&per_page=500&page=${page}&status=Operating&fields=${fields}`);
    pages = j.total_pages;
    for (const p of j.items) {
      const a = p.address_details || {};
      if (!inCat(a.post_code)) continue;
      const f = p.functions || [];
      const locker = p.type.includes('parcel_locker');
      let hours = null;
      if (p.location_247) hours = '24/7';
      else if (p.operating_hours_extended?.customer) {
        hours = {};
        for (const d of DAYS) {
          const map = { mon: 'monday', tue: 'tuesday', wed: 'wednesday', thu: 'thursday', fri: 'friday', sat: 'saturday', sun: 'sunday' };
          hours[d] = (p.operating_hours_extended.customer[map[d]] || []).map((x) => [x.start, x.end]);
        }
      }
      out.push({
        c: 'inpost', id: p.name, kind: locker ? 'locker' : 'shop',
        name: locker ? (title(p.location_description_1?.replace(/^LOCKER 24\/7\s*-?\s*/i, '')) || 'Locker InPost') : title(p.location_description_1) || 'Punto Pack InPost',
        street: title(a.street), cp: a.post_code, city: title(a.city),
        lat: p.location.latitude, lon: p.location.longitude,
        send: f.includes('parcel_send'), collect: f.includes('parcel_collect'),
        print: !!p.print_in_store, hours,
      });
    }
    await sleep(400);
  }
  return out;
}

// ---------- GLS (ParcelShop, Parcel Locker y agencias) ----------
async function gls() {
  const seen = new Map();
  const queue = [];
  const step = 0.25;
  for (let la = BOX.s + step / 2; la < BOX.n; la += step) for (let lo = BOX.w + step / 2; lo < BOX.e; lo += step) queue.push([la, lo, step]);
  let calls = 0;
  while (queue.length) {
    const [la, lo, st] = queue.shift();
    const j = await get(`https://api.shop.gls-spain.es/parcelShop/?limit=100&lat=${la.toFixed(5)}&lon=${lo.toFixed(5)}`, {
      headers: { Origin: 'https://www.gls-spain.es', Referer: 'https://www.gls-spain.es/' },
    });
    calls++;
    const shops = Array.isArray(j?.shops) ? j.shops : Array.isArray(j) ? j : null;
    if (!shops) throw new Error(`respuesta inesperada: ${JSON.stringify(j).slice(0, 200)}`);
    const maxd = Math.max(0, ...shops.map((s) => s.distance || 0));
    const halfDiag = (st / 2) * 111000 * 0.9; // metros aprox.
    if (shops.length >= 100 && maxd < halfDiag && st > 0.004) {
      const h = st / 4;
      for (const [dy, dx] of [[-h, -h], [-h, h], [h, -h], [h, h]]) queue.push([la + dy, lo + dx, st / 2]);
    }
    for (const s of shops) {
      const a = s.address || {};
      if (!inCat(a.postalCode) || seen.has(s.id)) continue;
      let { latitude: y, longitude: x } = a.coordinates || {};
      if (y < 30 && x > 30) [y, x] = [x, y]; // la API devuelve lat/lon cruzadas
      const svc = (s.service || '').split(',');
      const cat = s.category?.name || '';
      const hours = {};
      for (const d of DAYS) hours[d] = [];
      for (const o of Array.isArray(s.openingHours) ? s.openingHours : []) {
        const d = o.weekday?.toLowerCase();
        if (hours[d] && Array.isArray(o.hours)) hours[d] = o.hours.map((h) => [hm(h.openingTime), hm(h.closingTime)]);
      }
      seen.set(s.id, {
        c: 'gls', id: s.id, kind: cat === 'Locker' ? 'locker' : cat === 'Agency' ? 'agency' : 'shop',
        name: title(s.name.replace(/^(PS|PL|AG)\s+/i, '').replace(/^GLS\s+DIS\s+/i, '').replace(/^GLS\s+(Locker|Parcel\s*Locker)\s*/i, '').replace(/\s+PL:.*$/i, '')) || (cat === 'Locker' ? 'GLS Locker' : 'Punto GLS'),
        street: title([a.street, a.houseNumber].filter(Boolean).join(', ')), cp: a.postalCode, city: title(a.city),
        lat: y, lon: x, send: svc.includes('sell'), collect: svc.includes('deliver'), print: null,
        hours: cat === 'Locker' && !(s.openingHours || []).length ? '24/7' : hours,
      });
    }
    await sleep(250);
  }
  console.log(`  GLS: ${calls} consultas`);
  return [...seen.values()];
}

// ---------- Vinted Go (tiendas y taquillas) ----------
function extractArray(text, key) {
  const i = text.indexOf(`"${key}":[`);
  if (i < 0) return [];
  let k = text.indexOf('[', i), depth = 0, inStr = false;
  for (let j = k; j < text.length; j++) {
    const ch = text[j];
    if (inStr) { if (ch === '\\') j++; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') { depth--; if (depth === 0) return JSON.parse(text.slice(k, j + 1)); }
  }
  return [];
}
async function vintedgo() {
  const seen = new Map();
  const step = 0.2;
  for (let la = BOX.s; la < BOX.n; la += step) {
    for (let lo = BOX.w; lo < BOX.e; lo += step) {
      const b = JSON.stringify({ south: la, west: lo, north: la + step, east: lo + step });
      const t = await get(`https://vintedgo.com/es/carrier-locations?country=es&region=europe&lat=${la + step / 2}&lng=${lo + step / 2}&bounds=${encodeURIComponent(b)}`, { text: true, headers: { RSC: '1' } });
      for (const p of extractArray(t, 'points')) {
        if (!p.active || !inCat(p.postal_code) || seen.has(p.id)) continue;
        // Solo publican los próximos días: se guardan por día de la semana.
        const hours = {};
        for (const per of p.open_periods || []) {
          const d = DAYS[(new Date(per.opens_at.slice(0, 10) + 'T12:00:00Z').getUTCDay() + 6) % 7];
          (hours[d] ||= []).push([hm(per.opens_at.slice(11, 16)), hm(per.closes_at.slice(11, 16)) || 1440]);
        }
        seen.set(p.id, {
          c: 'vintedgo', id: String(p.id), kind: p.point_type === 'locker' ? 'locker' : 'shop',
          name: clean(p.name) || 'Vinted Go', street: clean(p.address), cp: p.postal_code, city: title(p.city),
          lat: p.lat, lon: p.lng, send: true, collect: true, print: p.point_type === 'locker' ? false : null,
          hours: Object.keys(hours).length ? { partial: true, ...hours } : null,
        });
      }
      await sleep(350);
    }
  }
  return [...seen.values()];
}

// ---------- Correos (oficinas y Citypaq, vía OpenStreetMap) ----------
function osmHours(s) {
  if (!s) return null;
  if (/24\/7/.test(s)) return '24/7';
  const map = { Mo: 'mon', Tu: 'tue', We: 'wed', Th: 'thu', Fr: 'fri', Sa: 'sat', Su: 'sun' };
  const keys = Object.keys(map);
  const hours = Object.fromEntries(DAYS.map((d) => [d, []]));
  let ok = false;
  for (const part of s.split(';').map((x) => x.trim())) {
    const m = part.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*-\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*-\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\s+([\d:,\-\s]+)$/);
    if (!m) continue;
    const ranges = m[2].split(',').map((r) => r.trim().split('-')).filter((r) => r.length === 2).map(([a, b]) => [hm(a), hm(b)]);
    for (const seg of m[1].split(',')) {
      const [a, b] = seg.split('-').map((x) => x.trim());
      const i = keys.indexOf(a), j = b ? keys.indexOf(b) : i;
      for (let k = i; k <= j; k++) { hours[map[keys[k]]] = ranges; ok = true; }
    }
  }
  return ok ? hours : null;
}
async function correos() {
  const q = `[out:json][timeout:120];area["ISO3166-2"="ES-CT"]->.a;(nwr["amenity"="post_office"]["operator"~"^Corre(o|u)s",i](area.a);nwr["amenity"="post_office"]["brand"~"^Corre(o|u)s",i](area.a);nwr["amenity"="post_office"]["name"~"^Corre(o|u)s",i](area.a);nwr["amenity"="parcel_locker"]["brand"~"citypaq",i](area.a);nwr["amenity"="parcel_locker"]["operator"~"correos|citypaq",i](area.a););out center tags;`;
  let j, err;
  for (const host of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
    try { j = await get(host, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); break; }
    catch (e) { err = e; }
  }
  if (!j) throw err;
  return j.elements.map((e) => {
    const t = e.tags || {};
    const locker = t.amenity === 'parcel_locker';
    return {
      c: 'correos', id: `osm-${e.type}-${e.id}`, kind: locker ? 'locker' : 'office',
      name: locker ? clean(t.name) || 'Citypaq' : clean(t.name) || 'Oficina de Correos',
      street: clean([t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', ')),
      cp: t['addr:postcode'] || '', city: clean(t['addr:city']),
      lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon,
      send: true, collect: true, print: null, hours: osmHours(t.opening_hours),
    };
  }).filter((p) => p.lat);
}

// ---------- SEUR (Pickup, lockers y tiendas SEUR) ----------
async function seur() {
  const H = { 'Content-Type': 'application/json', Origin: 'https://www.seur.com', Referer: 'https://www.seur.com/miseur/buscador-tiendas' };
  const post = (u, b) => get(`https://www.seur.com/miseur/backend/${u}`, { method: 'POST', headers: H, body: JSON.stringify(b) });
  const DIA = { lunes: 'mon', martes: 'tue', miercoles: 'wed', jueves: 'thu', viernes: 'fri', sabado: 'sat', domingo: 'sun' };
  const pairs = [];
  for (const pre of CP) pairs.push(...((await post('consultaPoblaciones', { poblacion_cp: pre, cod_pais_iso: 'ES' })).poblaciones || []));
  const covered = new Set(), seen = new Map();
  let calls = 0;
  for (const p of pairs) {
    if (!inCat(p.codigo_postal) || covered.has(p.codigo_postal)) continue;
    const j = await post('consultaPuntosVenta', { cod_pais: 'ES', codigo_postal: p.codigo_postal, nom_poblacion: p.nom_poblacion, tipo_tiendas: '', idioma: 'es', tipo_pickup: '' });
    calls++;
    const pts = Array.isArray(j?.puntos_venta) ? j.puntos_venta : [];
    pts.forEach((x, i) => { if (i < 60 || pts.length < 100) covered.add(x.codigo_postal); });
    covered.add(p.codigo_postal);
    for (const x of pts) {
      if (!inCat(x.codigo_postal) || seen.has(x.pudoid) || !x.latitud) continue;
      const hours = Object.fromEntries(DAYS.map((d) => [d, []]));
      for (const d of x.horario?.dia_semana || []) {
        const k = DIA[(d.dia || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()];
        if (k) hours[k] = (d.franja || '').split(',').map((r) => r.trim().split('-')).filter((r) => r.length === 2 && r[0]).map(([a, b]) => [hm(a), hm(b) || 1440]);
      }
      const locker = x.cod_tipo_centro === 'K';
      const h247 = DAYS.every((d) => hours[d].length && hours[d][0][0] === 0 && hours[d].at(-1)[1] >= 1439);
      seen.set(x.pudoid, {
        c: 'seur', id: x.pudoid, kind: locker ? 'locker' : x.cod_tipo_centro === 'T' ? 'agency' : 'shop',
        name: locker ? title(x.nom_centro_seur.replace(/^SEUR\s+LOCKER\s*/i, '')) || 'SEUR Locker' : title(x.nom_centro_seur) || 'Punto SEUR',
        street: title(x.nom_corto), cp: x.codigo_postal, city: title(x.nom_poblacion),
        lat: x.latitud, lon: x.longitud, send: true, collect: true, print: x.etiqueta === true ? true : null,
        hours: h247 ? '24/7' : hours,
      });
    }
    await sleep(150);
  }
  console.log(`  SEUR: ${calls} consultas`);
  return [...seen.values()];
}

// ---------- Unir puntos del mismo local ----------
const R = 6371000, rad = Math.PI / 180;
const dist = (a, b) => {
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * R;
};
const fold = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['punto', 'pack', 'locker', 'lockers', 'tienda', 'shop', 'the', 'del', 'les', 'los', 'las', 'els', 'dels', 'de', 'la', 'el', 'y', 'i', 'and',
  'gls', 'dis', 'seur', 'inpost', 'pki', 'ps', 'pl', 'vinted', 'parking', 'saba', 'bamsa', 'interparking', 'empark', 'indigo', 'sl', 'scp', 'sa', 'cb',
  'carrer', 'calle', 'cl', 'avinguda', 'avenida', 'av', 'avda', 'plaza', 'placa', 'passeig', 'paseo', 'pg', 'ronda', 'rambla', 'cr', 'local', 'bajos', 'bj', 'baixos']);
const GENERIC = new Set(['estanc', 'estanco', 'tabacs', 'tabacos', 'expendeduria', 'bazar', 'alimentacion', 'alimentacio', 'supermercat', 'supermercado', 'super', 'mobils', 'moviles', 'movil', 'mobil', 'phone', 'telefonia', 'papeleria', 'papereria', 'locutorio', 'drogueria', 'ferreteria', 'fruteria', 'kiosco', 'quiosc', 'llibreria', 'libreria', 'copisteria', 'reparacion', 'informatica', 'store', 'center', 'centre']);
// Palabras del nombre que identifican al local: sin genéricas ni palabras de su propia calle o ciudad
function nameKey(p) {
  const place = new Set(fold(`${p.street} ${p.city}`).split(' '));
  const all = fold(p.name).split(' ').filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));
  const own = all.filter((w) => !place.has(w));
  return { words: own.filter((w) => !GENERIC.has(w) && w.length > 2), compact: own.join('') };
}
const bigrams = (s) => { const b = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); b.set(g, (b.get(g) || 0) + 1); } return b; };
function dice(a, b) {
  if (a.length < 4 || b.length < 4) return 0;
  const A = bigrams(a), B = bigrams(b); let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  return (2 * inter) / (a.length + b.length - 2);
}
function similarName(p, q, d) {
  const a = p.key ||= nameKey(p), b = q.key ||= nameKey(q);
  const lk = (x) => x.kind === 'locker' || /parking|24\/7|locker|citypaq|taquilla/i.test(x.name);
  const strict = lk(p) !== lk(q); // taquilla frente a tienda: exige más parecido
  const shared = a.words.filter((w) => b.words.includes(w));
  if (!strict && (shared.some((w) => w.length >= 4) || shared.length >= 2)) return true;
  if (!strict && a.compact.length >= 5 && b.compact.length >= 5 && (a.compact.includes(b.compact) || b.compact.includes(a.compact))) return true;
  return dice(a.compact, b.compact) >= (strict ? 0.8 : d < 30 ? 0.6 : 0.75);
}
function sameSite(p, q) {
  const d = dist(p, q);
  if (d > 90) return false;
  return similarName(p, q, d);
}
function merge(points) {
  const cell = (p) => `${Math.round(p.lat * 1500)}:${Math.round(p.lon * 1500)}`;
  const grid = new Map(), places = [];
  for (const p of points.sort((a, b) => (a.kind === 'locker') - (b.kind === 'locker'))) {
    const [cy, cx] = cell(p).split(':').map(Number);
    let hit = null;
    for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) {
      for (const pl of grid.get(`${cy + dy}:${cx + dx}`) || []) {
        if (!pl.points.some((q) => q.c === p.c) && pl.points.some((q) => sameSite(p, q))) { hit = pl; break; }
      }
    }
    if (hit) hit.points.push(p);
    else {
      const pl = { points: [p] };
      places.push(pl);
      const k = cell(p);
      grid.set(k, [...(grid.get(k) || []), pl]);
    }
  }
  return places.map((pl, i) => {
    const main = pl.points.find((p) => p.kind === 'shop') || pl.points[0];
    const lat = pl.points.reduce((s, p) => s + p.lat, 0) / pl.points.length;
    const lon = pl.points.reduce((s, p) => s + p.lon, 0) / pl.points.length;
    return {
      k: `${main.c}-${main.id}`, n: main.name, a: main.street, cp: main.cp, ci: main.city,
      y: +lat.toFixed(6), x: +lon.toFixed(6),
      p: pl.points.map(({ c, id, kind, name, send, collect, print, hours }) => ({ c, id, t: kind, n: name, s: send, r: collect, i: print, h: hours })),
    };
  });
}

// ---------- Programa principal ----------
const sources = { inpost, gls, vintedgo, correos, seur };
await mkdir(SRC, { recursive: true });
let prevMeta = {};
try { prevMeta = JSON.parse(await readFile(new URL('meta.json', OUT))); } catch {}
const meta = { updated: new Date().toISOString(), region: 'Cataluña', sources: {} };
const all = [];
for (const [key, fn] of Object.entries(sources)) {
  const file = new URL(`${key}.json`, SRC);
  let prev = [];
  try { prev = JSON.parse(await readFile(file)); } catch {}
  try {
    console.log(`→ ${key}`);
    const pts = await fn();
    if (pts.length < prev.length * 0.6) throw new Error(`solo ${pts.length} puntos (antes ${prev.length}); se conservan los anteriores`);
    const before = new Set(prev.map((p) => p.id)), now = new Set(pts.map((p) => p.id));
    const added = pts.filter((p) => !before.has(p.id));
    const removed = prev.filter((p) => !now.has(p.id)).length;
    await writeFile(file, JSON.stringify(pts));
    meta.sources[key] = { ok: true, count: pts.length, checked: today, added: prev.length ? added.length : 0, removed, newIds: prev.length ? added.map((p) => p.id).slice(0, 300) : [] };
    all.push(...pts);
    console.log(`  ${pts.length} puntos (+${meta.sources[key].added} / -${removed})`);
  } catch (e) {
    console.error(`  ✗ ${key}: ${e.message}`);
    meta.sources[key] = { ...(prevMeta.sources?.[key] || {}), ok: false, error: e.message.slice(0, 200), count: prev.length, newIds: [], added: 0, removed: 0 };
    all.push(...prev);
  }
}
const places = merge(all);
meta.places = places.length;
meta.shared = places.filter((p) => p.p.length > 1).length;
await writeFile(new URL('places.json', OUT), JSON.stringify(places));
await writeFile(new URL('meta.json', OUT), JSON.stringify(meta, null, 1));
console.log(`✓ ${places.length} locales (${meta.shared} con varias empresas)`);
if (!Object.values(meta.sources).some((s) => s.ok)) process.exit(1);
