{
// ───────────── Configuración ─────────────
const REPO = 'martac05/puntojunto'; // usuario/repositorio de GitHub, para el botón «Avisar de un error»
const CARRIERS = [
  { k: 'inpost', n: 'InPost', on: '#121212' },
  { k: 'gls', n: 'GLS' },
  { k: 'vintedgo', n: 'Vinted Go' },
  { k: 'correos', n: 'Correos' },
  { k: 'seur', n: 'SEUR' },
];
const C = Object.fromEntries(CARRIERS.map((c) => [c.k, c]));
const KIND = { shop: 'Tienda', locker: 'Taquilla', agency: 'Agencia', office: 'Oficina' };
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAYN = { mon: 'Lunes', tue: 'Martes', wed: 'Miércoles', thu: 'Jueves', fri: 'Viernes', sat: 'Sábado', sun: 'Domingo' };
const START = [41.3874, 2.1686, 13];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssC = (k) => `--c:var(--${k});${C[k]?.on ? `--on:${C[k].on};` : ''}`;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// ───────────── Estado ─────────────
const qs = new URLSearchParams(location.search);
const S = {
  sel: new Set((qs.get('c') || '').split(',').filter((k) => C[k] && !C[k].soon)),
  op: qs.get('op') === 'r' ? 'r' : 's',
  open: false, sat: false, mode: 'all', favMode: false,
  favs: new Set(store.get('pj-favs', [])),
  me: null, places: [], byKey: new Map(), meta: null, shown: 30, current: null,
};

// ───────────── Horarios (hora de Madrid) ─────────────
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function now() {
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { d: p.weekday.toLowerCase().slice(0, 3), m: +p.hour * 60 + +p.minute };
}
const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function status(h) {
  if (!h) return { s: 'u', t: 'Horario sin publicar' };
  if (h === '24/7') return { s: 'o', t: 'Abierto 24 h' };
  const { d, m } = now();
  const today = h[d];
  if (!today) return { s: 'u', t: 'Consulta el horario' };
  const r = today.find(([a, b]) => m >= a && m < b);
  if (r) return { s: 'o', t: `Abierto · cierra a las ${hhmm(r[1])}` };
  const later = today.find(([a]) => a > m);
  if (later) return { s: 'c', t: `Cerrado · abre a las ${hhmm(later[0])}` };
  for (let i = 1; i <= 7; i++) {
    const dd = DAYS[(DAYS.indexOf(d) + i) % 7];
    if (h[dd]?.length) return { s: 'c', t: `Cerrado · abre ${i === 1 ? 'mañana' : DAYN[dd].toLowerCase()} a las ${hhmm(h[dd][0][0])}` };
  }
  return { s: 'c', t: 'Cerrado' };
}
const opensSat = (h) => h === '24/7' || !!h?.sat?.length;

// ───────────── Filtros ─────────────
const on = (k) => !S.sel.size || S.sel.has(k);
const rel = (pl) => pl.p.filter((x) => on(x.c) && (S.op === 's' ? x.s : x.r));
function hoursOf(pl) { const r = rel(pl); return (r.find((x) => x.t !== 'locker' && x.h) || r.find((x) => x.h) || r[0] || pl.p[0]).h; }
function matches(pl) {
  const r = rel(pl);
  const have = new Set(r.map((x) => x.c));
  if (S.mode === 'all' && S.sel.size ? [...S.sel].some((k) => !have.has(k)) : !have.size) return false;
  if (S.open && status(hoursOf(pl)).s !== 'o') return false;
  if (S.sat && !r.some((x) => opensSat(x.h))) return false;
  return true;
}
const R = 6371000, rad = Math.PI / 180;
function dist(a, b) {
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad), y = (b[0] - a[0]) * rad;
  return Math.sqrt(x * x + y * y) * R;
}
const km = (m) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 9500 ? 1 : 0).replace('.', ',')} km`);
const names = (ks) => { const a = ks.map((k) => C[k].n); return a.length < 2 ? a[0] : `${a.slice(0, -1).join(', ')} y ${a.at(-1)}`; };

// ───────────── Mapa ─────────────
const STYLES = {
  voyager: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
  positron: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  bright: 'https://tiles.openfreemap.org/styles/bright',
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
};
const map = new maplibregl.Map({
  container: 'map', style: STYLES[qs.get('mapa')] || STYLES.voyager,
  center: [START[1], START[0]], zoom: START[2], minZoom: 6, maxBounds: [[-1.5, 39.6], [4.9, 43.6]],
  attributionControl: false, fadeDuration: 0, renderWorldCopies: false, pixelRatio: Math.min(devicePixelRatio || 1, 2),
  maxTileCacheSize: 400,
});
map.scrollZoom.setWheelZoomRate(1 / 180);
map.scrollZoom.setZoomRate(1 / 40);
map.touchZoomRotate.disableRotation();
map.dragRotate.disable();
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

function pin(keys, big) {
  const s = big ? 46 : 34, r = s / 2 - 3, cv = document.createElement('canvas'), dpr = 2;
  cv.width = cv.height = s * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  g.beginPath(); g.arc(s / 2, s / 2, r + 2.5, 0, 7); g.fillStyle = '#fff'; g.fill();
  keys.forEach((k, i) => {
    g.beginPath(); g.moveTo(s / 2, s / 2);
    g.arc(s / 2, s / 2, r, -Math.PI / 2 + (i * 2 * Math.PI) / keys.length, -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / keys.length);
    g.fillStyle = css.getPropertyValue(`--${k}`).trim(); g.fill();
  });
  if (keys.length > 1) {
    g.beginPath(); g.arc(s / 2, s / 2, r * 0.42, 0, 7); g.fillStyle = '#fff'; g.fill();
    g.fillStyle = '#121212'; g.font = `800 ${big ? 15 : 11}px Archivo, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(keys.length, s / 2, s / 2 + 0.5);
  }
  return { width: s * dpr, height: s * dpr, data: g.getImageData(0, 0, s * dpr, s * dpr).data };
}
function ensureIcon(keys, big) {
  const id = (big ? 'B-' : 'i-') + keys.join('+');
  if (!map.hasImage(id)) map.addImage(id, pin(keys, big), { pixelRatio: 2 });
  return id;
}
const featureKeys = (pl) => { const k = [...new Set(rel(pl).map((x) => x.c))]; return CARRIERS.map((c) => c.k).filter((x) => k.includes(x)); };

let ready = false;
map.on('load', () => {
  const fonts = map.getStyle().layers.map((l) => l.layout?.['text-font']).filter((f) => Array.isArray(f) && typeof f[0] === 'string');
  const bold = fonts.find((f) => /bold|semibold/i.test(f[0])) || fonts[0] || ['Noto Sans Bold'];
  map.addSource('pts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 36, clusterMaxZoom: 13 });
  map.addSource('sel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'cl', type: 'circle', source: 'pts', filter: ['has', 'point_count'],
    paint: { 'circle-color': '#121212', 'circle-radius': ['step', ['get', 'point_count'], 17, 20, 21, 100, 26], 'circle-stroke-width': 3, 'circle-stroke-color': '#FF5B1F' } });
  map.addLayer({ id: 'cln', type: 'symbol', source: 'pts', filter: ['has', 'point_count'],
    layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': bold, 'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#fff' } });
  map.addLayer({ id: 'pt', type: 'symbol', source: 'pts', filter: ['!', ['has', 'point_count']],
    layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': true } });
  map.addLayer({ id: 'selpt', type: 'symbol', source: 'sel', layout: { 'icon-image': ['get', 'ic'], 'icon-allow-overlap': true } });
  map.on('click', 'cl', async (e) => {
    const f = e.features[0];
    const z = await map.getSource('pts').getClusterExpansionZoom(f.properties.cluster_id);
    map.easeTo({ center: f.geometry.coordinates, zoom: z + 0.3 });
  });
  map.on('click', 'pt', (e) => open(e.features[0].properties.k));
  for (const l of ['cl', 'pt']) {
    map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
  }
  ready = true;
  if (S.places.length) draw();
});
let mv;
map.on('movestart', () => clearTimeout(mv));
map.on('moveend', () => { clearTimeout(mv); mv = setTimeout(() => { if (map.isMoving()) return; if (!S.current) list(); saveUrl(); }, 250); });

// ───────────── Pintar ─────────────
function chips() {
  $('#chips').innerHTML = `<button class="chip all" style="--c:var(--ink);--on:var(--bg)" data-k="" aria-pressed="${!S.sel.size}">Todas</button>` + CARRIERS.map((c) => `<button class="chip" style="${cssC(c.k)}" data-k="${c.k}" aria-pressed="${S.sel.has(c.k)}" ${c.soon ? 'disabled title="Aún no publica un directorio que podamos leer"' : ''}><span class="dot"></span>${esc(c.n)}${c.soon ? ' <small>pronto</small>' : ''}</button>`).join('');
}
function draw() {
  if (!ready) return;
  const feats = [];
  for (const pl of S.places) {
    if (!matches(pl)) continue;
    const keys = featureKeys(pl);
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [pl.x, pl.y] }, properties: { k: pl.k, ic: ensureIcon(keys), n: keys.length } });
  }
  S.match = feats.length;
  map.getSource('pts').setData({ type: 'FeatureCollection', features: feats });
  mark();
  list();
}
function mark() {
  if (!ready) return;
  const pl = S.current && S.byKey.get(S.current);
  map.getSource('sel').setData({ type: 'FeatureCollection', features: pl ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [pl.x, pl.y] }, properties: { ic: ensureIcon(featureKeys(pl).length ? featureKeys(pl) : [pl.p[0].c], true) } }] : [] });
}
const ref = () => { const c = map.getCenter(); return S.me && dist(S.me, [c.lat, c.lng]) < 3000 ? S.me : [c.lat, c.lng]; };
function badges(pl, only) {
  const ks = CARRIERS.map((c) => c.k).filter((k) => pl.p.some((x) => x.c === k) && (!only || on(k)));
  return ks.map((k) => `<span class="badge" style="${cssC(k)}">${esc(C[k]?.n || k)}</span>`).join('');
}
const isNew = (pl) => pl.p.some((x) => S.meta?.sources?.[x.c]?.newIds?.includes(x.id));

function list() {
  $('#detail').hidden = true; $('#answer').hidden = false; $('#list').hidden = false; $('#panel').classList.remove('det');
  const r = ref(), b = map.getBounds();
  let items = S.favMode ? S.places.filter((p) => S.favs.has(p.k)) : S.places.filter(matches);
  items = items.map((p) => ({ p, d: dist(r, [p.y, p.x]) })).sort((a, b) => a.d - b.d);
  const inView = items.filter(({ p }) => b.contains([p.x, p.y])).length;
  const sel = [...S.sel], combo = names(sel);
  let h;
  if (S.favMode) {
    h = `<h1>Tus locales guardados</h1><p>${items.length ? `${items.length} guardado${items.length > 1 ? 's' : ''} en este navegador.` : 'Aún no has guardado ninguno: abre un local y pulsa «Guardar».'}</p><div class="modes"><button id="exitFav">Volver al buscador</button></div>`;
  } else {
    const near = items[0];
    const verb = S.op === 's' ? 'para enviar' : 'para recoger';
    if (!sel.length) {
      h = `<h1><em>${inView.toLocaleString('es')}</em> ${inView === 1 ? 'punto' : 'puntos'} de paquetería en esta zona</h1><p>${near ? `El más cercano está a ${km(near.d)}. ` : ''}Toca las empresas de tus etiquetas para ver dónde dejarlas juntas.</p>`;
    } else if (sel.length > 1 && S.mode === 'all') {
      h = near && near.d < 8000
        ? `<h1>${inView ? `<em>${inView.toLocaleString('es')}</em> ${inView > 1 ? 'locales aceptan' : 'local acepta'}` : 'Hay locales que aceptan'} ${esc(combo)}</h1><p>${inView ? 'En esta zona del mapa' : 'Fuera de esta zona'} · el más cercano a ${km(near.d)} ${verb}.</p>`
        : `<h1>No hay ningún local con ${esc(combo)} cerca</h1><p>Te proponemos la ruta con menos paradas.</p>`;
      h += `<div class="modes"><button data-m="all" aria-pressed="true">En el mismo local</button><button data-m="any" aria-pressed="false">Cualquiera</button></div>`;
      if (!near || near.d >= 8000 || (near.d > 1500 && !inView)) h += plan(r);
    } else {
      h = `<h1><em>${inView.toLocaleString('es')}</em> ${inView === 1 ? 'punto' : 'puntos'} de ${esc(combo)} en esta zona</h1><p>${near ? `El más cercano está a ${km(near.d)} · ${verb}.` : 'Mueve el mapa o cambia los filtros.'}</p>`;
      if (sel.length > 1) h += `<div class="modes"><button data-m="all" aria-pressed="false">En el mismo local</button><button data-m="any" aria-pressed="true">Cualquiera</button></div>`;
    }
  }
  $('#answer').innerHTML = h;
  const shown = items.slice(0, S.shown);
  $('#list').innerHTML = shown.map(({ p, d }) => {
    const st = status(hoursOf(p));
    return `<li data-k="${esc(p.k)}"><h3>${esc(p.n)}</h3><span class="d">${km(d)}</span><span class="a">${esc([p.a, p.ci].filter(Boolean).join(' · '))}</span><span class="b">${badges(p, !S.favMode)}<span class="st ${st.s}">${esc(st.t)}</span>${isNew(p) ? '<span class="new">Nuevo</span>' : ''}</span></li>`;
  }).join('') + (items.length > S.shown ? `<li class="more-li" style="display:block;border:0;padding:0"><button class="more">Ver ${Math.min(30, items.length - S.shown)} más</button></li>` : '') +
    (!items.length && !S.favMode ? '<li class="empty" style="display:block;cursor:default">Ningún local cumple todos los filtros. Prueba a quitar «Abierto ahora» o «Sábados».</li>' : '');
}
function plan(r) {
  const stops = [...S.sel].map((k) => {
    let best = null;
    for (const p of S.places) {
      if (!p.p.some((x) => x.c === k && (S.op === 's' ? x.s : x.r))) continue;
      if (S.open && status(hoursOf(p)).s !== 'o') continue;
      const d = dist(r, [p.y, p.x]);
      if (!best || d < best.d) best = { p, d, k };
    }
    return best;
  }).filter(Boolean);
  const uniq = [...new Map(stops.map((s) => [s.p.k, s])).values()];
  if (!uniq.length) return '';
  return `<div class="plan"><b>Plan B: ${uniq.length} ${uniq.length > 1 ? 'paradas' : 'parada'}</b><ol>${uniq.map((s) => `<li data-k="${esc(s.p.k)}"><span class="badge" style="${cssC(s.k)}">${esc(C[s.k].n)}</span> ${esc(s.p.n)} · ${km(s.d)}</li>`).join('')}</ol></div>`;
}

// ───────────── Ficha de un local ─────────────
function open(k, fly = true) {
  const pl = S.byKey.get(k);
  if (!pl) return;
  S.current = k; mark(); saveUrl();
  $('#answer').hidden = true; $('#list').hidden = true; $('#panel').classList.add('det');
  const d = $('#detail'); d.hidden = false;
  const fav = S.favs.has(k);
  const { d: today } = now();
  const issue = REPO ? `https://github.com/${REPO}/issues/new?title=${encodeURIComponent('Error en ' + pl.n)}&body=${encodeURIComponent(`Local: ${pl.n}\nDirección: ${pl.a}, ${pl.cp} ${pl.ci}\nId: ${pl.k}\n\n¿Qué está mal? (cerrado, ya no acepta una empresa, horario…)\n`)}` : '';
  d.innerHTML = `<button class="back" id="back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>Resultados</button>
    <h2>${esc(pl.n)}</h2><p class="addr">${esc([pl.a, [pl.cp, pl.ci].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</p>
    <div class="acts">
      <a class="btn pri" href="https://www.google.com/maps/dir/?api=1&destination=${pl.y},${pl.x}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24"><path d="M3 11 21 3l-8 18-2-8z"/></svg>Cómo llegar</a>
      <button class="btn" id="fav" aria-pressed="${fav}"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>${fav ? 'Guardado' : 'Guardar'}</button>
      <button class="btn" id="share"><svg viewBox="0 0 24 24"><path d="M4 12v8h16v-8M12 3v12M7 8l5-5 5 5"/></svg>Compartir</button>
    </div>
    ${CARRIERS.filter((c) => pl.p.some((x) => x.c === c.k)).map((c) => pl.p.filter((x) => x.c === c.k).map((x) => {
      const st = status(x.h);
      const rows = x.h === '24/7' ? '<tr><td>Todos los días</td><td>24 h</td></tr>' : x.h ? DAYS.map((dd) => `<tr class="${dd === today ? 'now' : ''}"><td>${DAYN[dd]}</td><td>${x.h[dd] ? (x.h[dd].length ? x.h[dd].map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(' · ') : 'Cerrado') : '—'}</td></tr>`).join('') : '';
      return `<article class="car" style="${cssC(c.k)}"><header>${esc(c.n)}<small>${esc(KIND[x.t] || '')}${x.n && x.n !== pl.n ? ' · ' + esc(x.n) : ''}</small></header><div class="bd">
        <p class="svc"><span class="${x.s ? '' : 'no'}">Enviar</span><span class="${x.r ? '' : 'no'}">Recoger</span>${x.i === true ? '<span>Imprimen la etiqueta</span>' : x.i === false ? '<span class="no">Sin impresora</span>' : ''}</p>
        <p class="st ${st.s}" style="margin:0 0 6px">${esc(st.t)}</p>
        ${rows ? `<table class="hrs">${rows}</table>` : ''}${x.h?.partial ? '<p class="src" style="margin-top:6px">Vinted Go solo publica los próximos días.</p>' : ''}
      </div></article>`;
    }).join('')).join('')}
    ${(() => {
      const mine = new Set(pl.p.map((x) => x.c));
      const nb = S.places.filter((q) => q !== pl && Math.abs(q.y - pl.y) < 0.001 && q.p.some((x) => !mine.has(x.c))).map((q) => ({ q, d: dist([pl.y, pl.x], [q.y, q.x]) })).filter((o) => o.d <= 60).sort((a, b) => a.d - b.d).slice(0, 4);
      return nb.length ? `<div class="plan nb"><b>Justo al lado</b><ol>${nb.map(({ q, d }) => `<li data-k="${esc(q.k)}">${badges(q)} ${esc(q.n)} · a ${km(d)}</li>`).join('')}</ol></div>` : '';
    })()}
    <p class="src">Fuente: directorio público de ${esc(names([...new Set(pl.p.map((x) => x.c))]).replace('Correos', 'Correos (OpenStreetMap)'))} · revisado el ${esc(fdate(S.meta?.updated))}.${issue ? ` <a href="${issue}" target="_blank" rel="noopener">Avisar de un error</a>` : ''}</p>`;
  d.scrollIntoView?.({ block: 'start' });
  $('#panel').scrollTop = 0;
  if (fly) map.flyTo({ center: [pl.x, pl.y], zoom: Math.max(map.getZoom(), 16), offset: innerWidth < 900 ? [0, -innerHeight * 0.2] : [0, 0], essential: true });
  sheet(innerWidth < 900 ? 'peek' : null);
}
function back() { S.current = null; mark(); list(); saveUrl(); }
const fdate = (iso) => iso ? new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

// ───────────── Hoja deslizable en el móvil ─────────────
function sheet(s) { const p = $('#panel'); if (s === 'peek') p.classList.add('peek'); else if (s === 'full') p.classList.remove('peek'); else if (s === null) {} else p.classList.toggle('peek'); }
$('#grip').onclick = () => sheet();
let ty = null;
$('#grip').addEventListener('touchstart', (e) => (ty = e.touches[0].clientY), { passive: true });
$('#grip').addEventListener('touchend', (e) => { if (ty == null) return; const dy = e.changedTouches[0].clientY - ty; if (Math.abs(dy) > 30) sheet(dy > 0 ? 'peek' : 'full'); ty = null; });

// ───────────── Eventos ─────────────
$('#chips').onclick = (e) => {
  const b = e.target.closest('.chip'); if (!b || b.disabled) return;
  const k = b.dataset.k;
  if (!k) S.sel.clear(); else if (S.sel.has(k)) S.sel.delete(k); else S.sel.add(k);
  if (S.sel.size < 2) S.mode = 'all';
  S.shown = 30; S.favMode = false;
  chips(); S.current ? back() : null; draw(); saveUrl();
};
$('#op').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.op = b.dataset.v; [...$('#op').children].forEach((x) => x.setAttribute('aria-checked', x === b)); draw(); saveUrl(); };
for (const [id, key] of [['#fOpen', 'open'], ['#fSat', 'sat']]) $(id).onclick = (e) => { S[key] = !S[key]; e.currentTarget.setAttribute('aria-pressed', S[key]); draw(); };
$('#answer').onclick = (e) => {
  const m = e.target.closest('[data-m]'); if (m) { S.mode = m.dataset.m; draw(); return; }
  const li = e.target.closest('[data-k]'); if (li) open(li.dataset.k);
  if (e.target.id === 'exitFav') { S.favMode = false; list(); }
};
$('#list').onclick = (e) => {
  if (e.target.closest('.more')) { S.shown += 30; list(); return; }
  const li = e.target.closest('li[data-k]'); if (li) open(li.dataset.k);
};
$('#detail').onclick = async (e) => {
  if (e.target.closest('#back')) back();
  const nb = e.target.closest('.nb li[data-k]'); if (nb) { open(nb.dataset.k); return; }
  const f = e.target.closest('#fav');
  if (f) { const k = S.current; S.favs.has(k) ? S.favs.delete(k) : S.favs.add(k); store.set('pj-favs', [...S.favs]); favN(); open(k, false); }
  const s = e.target.closest('#share');
  if (s) {
    const url = location.href;
    try { if (navigator.share) await navigator.share({ title: 'PuntoJunto', url }); else { await navigator.clipboard.writeText(url); s.lastChild.textContent = 'Enlace copiado'; } } catch {}
  }
};
$('#favBtn').onclick = () => { S.favMode = !S.favMode; S.current = null; mark(); list(); sheet('full'); };
const favN = () => { $('#favN').textContent = S.favs.size; $('#favN').dataset.n = S.favs.size; };
$('#infoBtn').onclick = () => $('#info').showModal();
$('#foot').onclick = (e) => { if (e.target.closest('button')) $('#info').showModal(); };

// Buscador de direcciones (Photon, datos de OpenStreetMap)
let tq, items = [], act = -1;
$('#q').addEventListener('input', () => {
  clearTimeout(tq);
  const v = $('#q').value.trim();
  if (v.length < 3) { $('#sugg').hidden = true; return; }
  tq = setTimeout(async () => {
    try {
      const j = await (await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(v)}&limit=6&bbox=0.15,40.5,3.35,42.9&lat=41.6&lon=1.9`)).json();
      items = j.features.map((f) => ({ c: f.geometry.coordinates, t: [f.properties.name, f.properties.street && f.properties.housenumber ? `${f.properties.street} ${f.properties.housenumber}` : f.properties.street].filter(Boolean)[0] || f.properties.city, s: [f.properties.postcode, f.properties.city || f.properties.county].filter(Boolean).join(' ') }));
      act = -1;
      $('#sugg').innerHTML = items.map((it, i) => `<li role="option" data-i="${i}">${esc(it.t)}<small>${esc(it.s)}</small></li>`).join('');
      $('#sugg').hidden = !items.length;
    } catch { $('#sugg').hidden = true; }
  }, 280);
});
$('#q').addEventListener('keydown', (e) => {
  if ($('#sugg').hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; [...$('#sugg').children].forEach((li, i) => li.setAttribute('aria-selected', i === act)); }
  if (e.key === 'Escape') $('#sugg').hidden = true;
});
function go(i) { const it = items[i]; if (!it) return; $('#sugg').hidden = true; $('#q').value = it.t; $('#q').blur(); S.current = null; mark(); map.flyTo({ center: it.c, zoom: 15.5 }); }
$('#sugg').onclick = (e) => { const li = e.target.closest('li'); if (li) go(+li.dataset.i); };
$('#search').onsubmit = (e) => { e.preventDefault(); go(act >= 0 ? act : 0); };
document.addEventListener('click', (e) => { if (!e.target.closest('#search')) $('#sugg').hidden = true; });
$('#locate').onclick = () => {
  navigator.geolocation?.getCurrentPosition(
    (p) => { S.me = [p.coords.latitude, p.coords.longitude]; map.flyTo({ center: [S.me[1], S.me[0]], zoom: 15.5 }); },
    () => { $('#q').placeholder = 'No hemos podido ver tu ubicación'; },
    { enableHighAccuracy: true, timeout: 8000 },
  );
};

// ───────────── URL compartible ─────────────
function saveUrl() {
  const c = map.getCenter();
  const p = new URLSearchParams({ ...(S.sel.size ? { c: [...S.sel].join(',') } : {}), op: S.op, z: `${c.lat.toFixed(5)},${c.lng.toFixed(5)},${map.getZoom().toFixed(1)}` });
  if (S.current) p.set('l', S.current);
  history.replaceState(null, '', `?${p}`);
}
if (qs.get('z')) { const [a, b, z] = qs.get('z').split(',').map(Number); if (a && b) map.jumpTo({ center: [b, a], zoom: z || 14 }); }

// ───────────── Datos ─────────────
function stamp() {
  const m = S.meta;
  const tot = S.places.length;
  $('#stamp').innerHTML = `${tot.toLocaleString('es')} locales en ${esc(m?.region || 'Cataluña')} · datos actualizados el ${esc(fdate(m?.updated))} · <button>Fuentes</button>`;
  const max = Math.max(1, ...Object.values(m?.sources || {}).map((s) => s.count || 0));
  $('#srcs').innerHTML = CARRIERS.map((c) => {
    const s = m?.sources?.[c.k];
    if (!s) return `<div class="srow" style="${cssC(c.k)}"><span class="badge" style="${cssC(c.k)}">${esc(c.n)}</span><b>Pendiente</b><span>sin directorio público legible</span></div>`;
    return `<div class="srow" style="${cssC(c.k)}"><span class="badge" style="${cssC(c.k)}">${esc(c.n)}</span><b>${(s.count || 0).toLocaleString('es')} puntos</b><span>${s.ok ? `revisado ${esc(s.checked || '')}${s.added ? ` · +${s.added} nuevos` : ''}${s.removed ? ` · −${s.removed}` : ''}` : 'última revisión falló; datos anteriores'}</span><span class="bar"><i style="width:${((s.count || 0) / max) * 100}%"></i></span></div>`;
  }).join('') + `<p class="small" style="margin-top:12px">${(m?.shared || 0).toLocaleString('es')} locales aceptan más de una empresa.</p>`;
}
chips(); favN();
Promise.all([fetch('data/places.json', { cache: 'no-cache' }).then((r) => r.json()), fetch('data/meta.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => null)])
  .then(([places, meta]) => {
    S.places = places; S.meta = meta; S.byKey = new Map(places.map((p) => [p.k, p]));
    stamp(); draw();
    if (qs.get('l') && S.byKey.has(qs.get('l'))) open(qs.get('l'), !qs.get('z'));
  })
  .catch(() => { $('#answer').innerHTML = '<h1>No se han podido cargar los puntos</h1><p>Vuelve a intentarlo en un momento.</p>'; $('#stamp').textContent = ''; });
setInterval(() => { if (!S.current && S.places.length) list(); }, 60000);
}
