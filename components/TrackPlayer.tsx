'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { at, demoGpx, fmtPace, fmtT, hav, kmMarks, lerpAngle, parseGpx, speedColor, trackFromCoords, type Cur, type Km, type Track } from '@/lib/gpx';

const DUR = 30000; // ms animasi pada 1×
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const ROUTE_URL = process.env.NEXT_PUBLIC_ROUTING_URL || 'https://valhalla1.openstreetmap.de/route';
const PACES = [240, 270, 300, 330, 360, 390, 420, 480, 540, 600]; // detik/km
type LL = [number, number];
type DNode = { ll: LL; mk: maplibregl.Marker };

/** Decode polyline Valhalla (presisi 6) -> [lon, lat][]. */
function decodePoly(str: string): LL[] {
  const out: LL[] = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let sh = 0, r = 0, b: number;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32 && i < str.length);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) lat += d; else lon += d;
    }
    out.push([lon / 1e6, lat / 1e6]);
  }
  return out;
}

/** Rute jalan kaki (Valhalla costing pedestrian: abaikan satu arah) antar 2 titik; null bila tidak ada jalan / gagal. */
async function routeFoot(a: LL, b: LL): Promise<LL[] | null> {
  try {
    const q = { locations: [{ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }], costing: 'pedestrian', directions_options: { units: 'km' } };
    const r = await fetch(`${ROUTE_URL}?json=${encodeURIComponent(JSON.stringify(q))}`, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) return null;
    const j = await r.json();
    const legs: { shape?: string }[] = j?.trip?.legs ?? [];
    const c = legs.flatMap((l) => (l.shape ? decodePoly(l.shape) : []));
    return c.length > 1 ? c : null;
  } catch { return null; }
}
const draftGeo = (c: number[][]): GeoJSON.GeoJSON => (c.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } } : EMPTY);

const ICON_KEY = 'jejak.icon';
const OPT_KEY = 'jejak.opts';
const MK_KEY = 'jejak.marker';
const INFO_KEY = 'jejak.info';
type Info = 'dot' | 'tr' | 'off';
const INFOS: { id: Info; n: string }[] = [{ id: 'dot', n: 'di penanda' }, { id: 'tr', n: 'pojok kanan atas' }, { id: 'off', n: 'sembunyi' }];
const FLOW_SRC = '/markers/flow.png';
const dotCss = (k: number) => `width:${22 * k}px;height:${22 * k}px;border-radius:50%;background:#2563eb;border:${3 * k}px solid #fff;box-shadow:0 0 0 ${6 * k}px rgba(37,99,235,.25),0 2px 6px rgba(0,0,0,.4)`;
const iconCss = (u: string, k: number) => `width:${64 * k}px;height:${64 * k}px;background:url("${u}") center/contain no-repeat;filter:drop-shadow(0 2px 4px rgba(0,0,0,.45))`;
const ZOOMS = [{ n: 'Jauh', z: 16.3 }, { n: 'Sedang', z: 17.3 }, { n: 'Dekat', z: 18.5 }, { n: 'Sangat dekat', z: 19.6 }];
const MSIZES = [{ n: 'Kecil', k: 0.75 }, { n: 'Sedang', k: 1 }, { n: 'Besar', k: 1.6 }, { n: 'Jumbo', k: 2.2 }];

type Mode = 'follow' | 'bird' | 'all';
type KmMk = Km & { el: HTMLDivElement; mk: maplibregl.Marker };
type Cam = { lng: number; lat: number; zoom: number; bearing: number; pitch: number; pad: number };
type Hud = { d: number; t: number; v: number; g: number };
type St = {
  P: number; playing: boolean; mult: number; mode: Mode; last: number; idx: number;
  cam: Cam | null; ov: Cam | null; hud: Hud; exp: { hold: number; finish: () => void } | null; pos: [number, number]; zoom: number; msz: number; zadj: number; fx: number; warm: boolean; kmDone: number; cap: string; capT: number; txt: string; sty: StyleId; vs: string | null; street: string; sc: string; sq: number; styling: boolean; lc: string; lh: string; lock: boolean; draft: number[][]; cm: Info;
};

type StyleId = 'osm' | 'liberty' | 'maptiler';
const KEY = process.env.NEXT_PUBLIC_MAPTILER_KEY;
const STY_KEY = 'jejak.style';
const STYLES: { id: StyleId; n: string; attr: string }[] = [
  { id: 'osm', n: 'OSM (tanpa nama jalan)', attr: '© OpenStreetMap contributors' },
  { id: 'liberty', n: 'Liberty (mirip Google)', attr: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap' },
  ...(KEY ? [{ id: 'maptiler' as const, n: 'MapTiler', attr: '© MapTiler © OpenStreetMap contributors' }] : []),
];
const DEF: StyleId = KEY ? 'maptiler' : 'liberty';

function mapStyle(id: StyleId): string | maplibregl.StyleSpecification {
  if (id === 'maptiler' && KEY) return `https://api.maptiler.com/maps/streets-v2/style.json?key=${KEY}`;
  if (id === 'liberty') return 'https://tiles.openfreemap.org/styles/liberty';
  return {
    version: 8,
    sources: {
      osm: {
        type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
  };
}

/** Sumber + layer rute; dipanggil ulang setiap ganti gaya peta (setStyle menghapusnya). */
function addRouteLayers(map: maplibregl.Map) {
  const line = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
  map.addSource('route', { type: 'geojson', data: EMPTY });
  map.addSource('trail', { type: 'geojson', data: EMPTY });
  map.addSource('head', { type: 'geojson', data: EMPTY });
  map.addSource('draft', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: line, paint: { 'line-color': '#fff', 'line-width': 10, 'line-opacity': 0.85 } });
  map.addLayer({ id: 'route', type: 'line', source: 'route', layout: line, paint: { 'line-color': '#94a3b8', 'line-width': 5 } });
  map.addLayer({ id: 'trail', type: 'line', source: 'trail', layout: line, filter: ['<=', ['get', 'i'], -1], paint: { 'line-color': ['get', 'c'], 'line-width': 6 } });
  map.addLayer({ id: 'head', type: 'line', source: 'head', layout: line, paint: { 'line-color': ['get', 'c'], 'line-width': 6 } });
  map.addLayer({ id: 'draft-casing', type: 'line', source: 'draft', layout: line, paint: { 'line-color': '#fff', 'line-width': 9, 'line-opacity': 0.9 } });
  map.addLayer({ id: 'draft', type: 'line', source: 'draft', layout: line, paint: { 'line-color': '#f97316', 'line-width': 5 } });
}

function setRouteData(map: maplibregl.Map, track: Track) {
  const coords = track.pts.map((p) => [p.lon, p.lat]);
  (map.getSource('route') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
  const segs: GeoJSON.Feature[] = [];
  for (let i = 1; i < coords.length; i++) {
    segs.push({ type: 'Feature', properties: { i, c: speedColor(track.pts[i].v, track) }, geometry: { type: 'LineString', coordinates: [coords[i - 1], coords[i]] } });
  }
  (map.getSource('trail') as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features: segs });
  (map.getSource('head') as maplibregl.GeoJSONSource).setData(EMPTY);
  map.setFilter('trail', ['<=', ['get', 'i'], -1]);
}

/** Target kamera: mode ikuti = gaya navigasi Google Maps (miring, searah gerak, titik di bawah tengah). */
function camTarget(s: St, cur: Cur): Cam | null {
  if (s.mode === 'bird') {
    return { lng: cur.lon, lat: cur.lat, zoom: s.zoom + s.zadj - 1, bearing: 0, pitch: 0, pad: 0 };
  }
  if (s.mode === 'follow') {
    return { lng: cur.lon, lat: cur.lat, zoom: s.zoom + s.zadj - Math.min(1.3, Math.max(0, cur.v - 2) * 0.2), bearing: cur.b, pitch: 62, pad: s.lock ? 0 : 0.3 };
  }
  return s.ov;
}

/** DOM marker tidak ikut tertangkap kanvas peta, jadi digambar manual ke video. */
function drawMarker(c: CanvasRenderingContext2D, x: number, y: number, img: HTMLImageElement | null, k: number) {
  if (img) {
    const s = 64 * k;
    c.save();
    c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = 8; c.shadowOffsetY = 3;
    c.drawImage(img, x - s / 2, y - s / 2, s, s);
    c.restore();
    return;
  }
  c.fillStyle = 'rgba(37,99,235,.25)'; c.beginPath(); c.arc(x, y, 20 * k, 0, 7); c.fill();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, 14 * k, 0, 7); c.fill();
  c.fillStyle = '#2563eb'; c.beginPath(); c.arc(x, y, 11 * k, 0, 7); c.fill();
}

const fmtG = (g: number) => (Number.isFinite(g) ? String(Math.round(g)) : '–');

function drawHud(c: CanvasRenderingContext2D, h: Hud, name: string, H: number, bottom: number) {
  const items: [string, string][] = [
    [(h.d / 1000).toFixed(2).replace('.', ','), 'km'],
    [fmtT(h.t), 'waktu'],
    [h.v > 0.3 ? fmtPace(1000 / h.v) : '–', 'menit/km'],
    [fmtG(h.g), 'm naik'],
  ];
  const x = 40, oy = name ? 36 : 0, y = H - bottom - (120 + oy);
  c.fillStyle = 'rgba(15,23,42,.82)';
  c.beginPath();
  c.roundRect(x, y, 780, 120 + oy, 24);
  c.fill();
  c.fillStyle = '#fff';
  if (name) { c.font = '700 30px system-ui, sans-serif'; c.fillText(name.slice(0, 42), x + 28, y + 50); }
  items.forEach((it, i) => {
    c.fillStyle = '#fff'; c.font = '700 46px system-ui, sans-serif'; c.fillText(it[0], x + 28 + i * 190, y + oy + 74);
    c.fillStyle = '#94a3b8'; c.font = '24px system-ui, sans-serif'; c.fillText(it[1], x + 28 + i * 190, y + oy + 104);
  });
}

/** Titik km (DOM marker tidak tertangkap kanvas, jadi digambar manual ke video). */
function drawKm(c: CanvasRenderingContext2D, x: number, y: number, k: number, done: boolean, f: number) {
  c.save();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, 12 * f, 0, 7); c.fill();
  c.fillStyle = done ? '#16a34a' : '#f97316'; c.beginPath(); c.arc(x, y, 10 * f, 0, 7); c.fill();
  c.fillStyle = '#fff'; c.font = `700 ${11 * f}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(String(k), x, y + 0.5 * f);
  c.restore();
}

/** Keterangan di atas penanda (pace/elevasi atau info km). */
function drawCallout(c: CanvasRenderingContext2D, x: number, yBottom: number, txt: string, f: number) {
  const lines = txt.split('\n');
  c.save();
  c.font = `700 ${13 * f}px system-ui, sans-serif`; c.textBaseline = 'middle'; c.textAlign = 'center';
  const w = Math.max(...lines.map((l) => c.measureText(l).width)) + 20 * f, h = (lines.length * 18 + 10) * f;
  c.fillStyle = 'rgba(15,23,42,.88)';
  c.beginPath(); c.roundRect(x - w / 2, yBottom - h, w, h, 10 * f); c.fill();
  c.fillStyle = '#fff';
  lines.forEach((l, i) => c.fillText(l, x, yBottom - h + (14 + i * 18) * f));
  c.restore();
}

/** Keterangan tetap di pojok kanan atas (margin & ukuran sama dengan overlay DOM, dikali f). */
function drawInfoTR(c: CanvasRenderingContext2D, W: number, txt: string, f: number) {
  const lines = txt.split('\n');
  c.save();
  c.font = `700 ${13 * f}px system-ui, sans-serif`; c.textBaseline = 'middle'; c.textAlign = 'center';
  const w = Math.max(...lines.map((l) => c.measureText(l).width)) + 20 * f, h = (lines.length * 18 + 10) * f;
  const x = W - 12 * f - w, y = 12 * f;
  c.fillStyle = 'rgba(15,23,42,.9)';
  c.beginPath(); c.roundRect(x, y, w, h, 10 * f); c.fill();
  c.fillStyle = '#fff';
  lines.forEach((l, i) => c.fillText(l, x + w / 2, y + (14 + i * 18) * f));
  c.restore();
}

/** Atribusi peta wajib tampil; kontrol DOM tidak ikut tertangkap di video. */
function drawAttribution(c: CanvasRenderingContext2D, W: number, H: number, sty: StyleId) {
  const txt = STYLES.find((x) => x.id === sty)?.attr ?? '';
  c.save();
  c.font = '22px system-ui, sans-serif'; c.textAlign = 'right';
  c.shadowColor = 'rgba(0,0,0,.7)'; c.shadowBlur = 4;
  c.fillStyle = 'rgba(255,255,255,.92)';
  c.fillText(txt, W - 24, H - 20);
  c.restore();
}

const fin = (c: Cam) => [c.lng, c.lat, c.zoom, c.bearing, c.pitch, c.pad].every(Number.isFinite);

function segDist(px: number, py: number, a: number[], b: number[], kx: number) {
  const ax = (a[0] - px) * kx, ay = a[1] - py, bx = (b[0] - px) * kx, by = b[1] - py;
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
  return Math.hypot(ax + dx * t, ay + dy * t) * 111320;
}

/** Nama jalan terdekat dari tile vektor yang sudah dimuat (skema OpenMapTiles: transportation_name). Perlu 2 hasil sama berturut-turut agar tidak berkedip di persimpangan. */
function streetAt(map: maplibregl.Map, s: St, lon: number, lat: number) {
  if (s.vs === null) {
    const src = map.getStyle()?.sources ?? {};
    s.vs = Object.keys(src).find((k) => src[k].type === 'vector') ?? '';
  }
  if (!s.vs) return;
  const fs = map.querySourceFeatures(s.vs, { sourceLayer: 'transportation_name' });
  const kx = Math.cos((lat * Math.PI) / 180);
  let best = 1e9, name = '';
  for (const f of fs) {
    const nm = f.properties?.name as string | undefined;
    if (!nm) continue;
    const g = f.geometry;
    const lines: number[][][] = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const ln of lines) {
      for (let i = 1; i < ln.length; i++) {
        const d = segDist(lon, lat, ln[i - 1], ln[i], kx);
        if (d < best) { best = d; name = nm; }
      }
    }
  }
  const nn = best < 40 ? name : '';
  if (nn && nn !== s.street) {
    if (nn === s.sc) { s.street = nn; s.sc = ''; } else s.sc = nn;
  } else s.sc = '';
}

export default function TrackPlayer() {
  const areaRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const capRef = useRef<maplibregl.Marker | null>(null);
  const styTo = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kmRef = useRef<KmMk[]>([]);
  const trackRef = useRef<Track | null>(null);
  const iconImg = useRef<HTMLImageElement | null>(null);
  const iconUrl = useRef<string | null>(null);
  const draw = useRef<{ on: boolean; busy: boolean; nodes: DNode[]; segs: LL[][] }>({ on: false, busy: false, nodes: [], segs: [] });
  const addRef = useRef<(ll: LL) => void>(() => {});
  const infoRef = useRef<HTMLDivElement>(null);
  const S = useRef<St>({
    P: 0, playing: false, mult: 1, mode: 'follow', last: 0, idx: -1,
    cam: null, ov: null, hud: { d: 0, t: 0, v: 0, g: 0 }, exp: null, pos: [0, 0], zoom: 17.3, msz: 1, zadj: 0, fx: 1, warm: false,
    kmDone: 0, cap: '', capT: 0, txt: '', sty: DEF, vs: null, street: '', sc: '', sq: 0, styling: false, lc: '', lh: '', lock: true, draft: [], cm: 'dot',
  });
  const [track, setTrack] = useState<Track | null>(null);
  const [ready, setReady] = useState(false);
  const [ui, setUi] = useState({ ...S.current.hud, P: 0 });
  const [playing, setPlaying] = useState(false);
  const [camMode, setCamMode] = useState<Mode>('follow');
  const [sty, setSty] = useState<StyleId>(DEF);
  const [lock, setLock] = useState(true);
  const [mult, setMult] = useState(1);
  const [msg, setMsg] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const [hasIcon, setHasIcon] = useState(false);
  const [mk, setMk] = useState<'dot' | 'flow' | 'custom'>('dot');
  const [zi, setZi] = useState(1);
  const [mi, setMi] = useState(1);
  const [ratio, setRatio] = useState<'16:9' | '9:16'>('16:9');
  const [fps, setFps] = useState<30 | 60>(60);
  const [prep, setPrep] = useState('');
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [dInfo, setDInfo] = useState({ n: 0, km: 0 });
  const [dBusy, setDBusy] = useState(false);
  const [loop, setLoop] = useState(false);
  const [pace, setPace] = useState(360);
  const [cm, setCm] = useState<Info>('dot');

  const calcOv = useCallback(() => {
    const map = mapRef.current, tr = trackRef.current;
    if (!map || !tr) return;
    const b = new maplibregl.LngLatBounds();
    tr.pts.forEach((p) => b.extend([p.lon, p.lat]));
    const c = map.cameraForBounds(b, { padding: { top: 70, bottom: 70, left: 40, right: 40 } });
    if (c && c.center) {
      const ll = maplibregl.LngLat.convert(c.center);
      const ov = { lng: ll.lng, lat: ll.lat, zoom: c.zoom ?? 12, bearing: 0, pitch: 0, pad: 0 };
      if (fin(ov)) S.current.ov = ov; // ukuran peta 0/terlalu kecil bisa menghasilkan NaN -> kamera macet
    }
  }, []);

  const styleMarker = useCallback(() => {
    const m = markerRef.current;
    if (!m) return;
    const el = m.getElement(), k = S.current.msz, u = iconUrl.current;
    el.style.cssText = u ? iconCss(u, k) : dotCss(k);
    el.style.display = trackRef.current ? 'block' : 'none';
    capRef.current?.setOffset([0, -((u ? 32 : 14) * k + 8)]);
  }, []);

  const applyIcon = useCallback((url: string | null) => {
    iconUrl.current = url;
    if (url) { const im = new Image(); im.onload = () => { iconImg.current = im; }; im.src = url; }
    else iconImg.current = null;
    styleMarker();
  }, [styleMarker]);

  // init peta
  useEffect(() => {
    let sty0: StyleId = DEF;
    try {
      const sv = localStorage.getItem(STY_KEY);
      if (STYLES.some((x) => x.id === sv)) sty0 = sv as StyleId;
    } catch { /* abaikan */ }
    S.current.sty = sty0; setSty(sty0);
    try {
      const iv = localStorage.getItem(INFO_KEY);
      if (INFOS.some((x) => x.id === iv)) { S.current.cm = iv as Info; setCm(iv as Info); }
    } catch { /* abaikan */ }
    const map = new maplibregl.Map({
      container: boxRef.current!, style: mapStyle(sty0), center: [110, -2], zoom: 4,
      attributionControl: { compact: true }, canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    mapRef.current = map;
    const el = document.createElement('div');
    el.style.cssText = dotCss(1) + ';display:none';
    markerRef.current = new maplibregl.Marker({ element: el, subpixelPositioning: true }).setLngLat([0, 0]).addTo(map);
    const ce = document.createElement('div');
    ce.style.cssText = 'display:none;pointer-events:none;white-space:pre;text-align:center;line-height:18px;background:rgba(15,23,42,.88);color:#fff;font:700 13px system-ui,sans-serif;padding:5px 10px;border-radius:10px;box-shadow:0 2px 8px rgba(0,0,0,.4)';
    capRef.current = new maplibregl.Marker({ element: ce, anchor: 'bottom', offset: [0, -24], subpixelPositioning: true }).setLngLat([0, 0]).addTo(map);
    try {
      const o = JSON.parse(localStorage.getItem(OPT_KEY) || 'null');
      if (Array.isArray(o) && ZOOMS[o[0]] && MSIZES[o[1]]) {
        S.current.zoom = ZOOMS[o[0]].z; S.current.msz = MSIZES[o[1]].k;
        setZi(o[0]); setMi(o[1]); styleMarker();
      }
    } catch { /* abaikan */ }
    try {
      const saved = localStorage.getItem(ICON_KEY);
      if (saved) setHasIcon(true);
      const choice = localStorage.getItem(MK_KEY);
      if (choice === 'flow') { applyIcon(FLOW_SRC); setMk('flow'); }
      else if (choice === 'custom' && saved) { applyIcon(saved); setMk('custom'); }
    } catch { /* abaikan */ }
    // listener tetap: dipakai untuk load awal DAN tiap ganti gaya (setStyle menghapus layer rute)
    map.on('style.load', () => {
      if (!map.getSource('route')) addRouteLayers(map);
      const tr = trackRef.current;
      if (tr) setRouteData(map, tr);
      (map.getSource('draft') as maplibregl.GeoJSONSource | undefined)?.setData(draftGeo(S.current.draft));
      const st = S.current;
      st.idx = -2; st.lc = ''; st.lh = ''; st.vs = null; st.street = ''; st.sc = ''; st.styling = false;
      if (styTo.current) { clearTimeout(styTo.current); styTo.current = null; }
      setReady(true);
    });
    map.on('resize', calcOv);
    map.on('click', (e) => {
      if (!draw.current.on) return;
      if ((e.originalEvent.target as HTMLElement | null)?.closest?.('[data-node]')) return; // klik pada titik sendiri
      addRef.current([e.lngLat.lng, e.lngLat.lat]);
    });
    return () => { map.remove(); mapRef.current = null; kmRef.current = []; setReady(false); };
  }, [calcOv, applyIcon, styleMarker]);

  // preview dibatasi ke rasio ekspor: yang terlihat di layar = yang masuk video
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const a = ratio === '9:16' ? 9 / 16 : 16 / 9;
    const calc = () => {
      const W = el.clientWidth, H = el.clientHeight;
      if (!W || !H) return;
      const wide = W / H > a;
      setFit({ w: Math.floor(wide ? H * a : W), h: Math.floor(wide ? H : W / a) });
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ratio]);

  // track baru
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !track) return;
    setRouteData(map, track);
    markerRef.current!.getElement().style.display = 'block';
    capRef.current!.getElement().style.display = 'block';
    kmRef.current.forEach((m) => m.mk.remove());
    kmRef.current = kmMarks(track).map((m) => {
      const el = document.createElement('div');
      el.textContent = String(m.k);
      el.style.cssText = 'pointer-events:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;background:#f97316;color:#fff;border:2px solid #fff;font:700 11px system-ui,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.5)';
      return { ...m, el, mk: new maplibregl.Marker({ element: el, subpixelPositioning: true }).setLngLat([m.lon, m.lat]).addTo(map) };
    });
    calcOv();
    const s = S.current;
    s.P = 0; s.idx = -1; s.playing = false; s.last = 0; s.exp = null; s.kmDone = 0; s.capT = 0; s.street = ''; s.sc = ''; s.lc = ''; s.lh = '';
    s.cam = s.ov ? { ...s.ov } : null; // mulai dari overview, lalu terbang masuk ke mode ikuti
    if (s.cam) map.jumpTo({ center: [s.cam.lng, s.cam.lat], zoom: s.cam.zoom, bearing: 0, pitch: 0 });
    setPlaying(false);
    const id = setTimeout(() => { s.playing = true; setPlaying(true); }, 800);
    return () => clearTimeout(id);
  }, [track, ready, calcOv]);

  // loop animasi
  useEffect(() => {
    let raf = 0, lastUi = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const map = mapRef.current, tr = trackRef.current, s = S.current;
      if (!map || !tr || s.styling || !map.getSource('head')) return;
      const dt = s.last ? Math.min((now - s.last) / 1000, 0.1) : 0;
      s.last = now;
      if (s.playing) {
        s.P = Math.min(1, s.P + (dt * 1000 / DUR) * s.mult);
        if (s.P >= 1) { s.playing = false; setPlaying(false); }
      }
      const cur = at(tr, s.P * tr.dur);
      if (cur.i !== s.idx) { s.idx = cur.i; map.setFilter('trail', ['<=', ['get', 'i'], cur.i]); }
      const a0 = tr.pts[cur.i];
      const hk = `${cur.i}|${cur.lon}|${cur.lat}`;
      if (hk !== s.lh) {
        s.lh = hk;
        (map.getSource('head') as maplibregl.GeoJSONSource).setData({
          type: 'Feature', properties: { c: speedColor(cur.v, tr) },
          geometry: { type: 'LineString', coordinates: [[a0.lon, a0.lat], [cur.lon, cur.lat]] },
        });
      }
      markerRef.current?.setLngLat([cur.lon, cur.lat]);
      s.pos = [cur.lon, cur.lat];

      // titik km: tandai yang sudah dilewati; saat tercapai, tampilkan info km 3,5 dtk
      const ks = kmRef.current, tNow = s.P * tr.dur;
      let done = 0;
      while (done < ks.length && ks[done].t <= tNow) done++;
      if (done !== s.kmDone) {
        ks.forEach((m, i) => { m.el.style.background = i < done ? '#16a34a' : '#f97316'; });
        if (done > s.kmDone && s.playing) {
          const m = ks[done - 1], prev = done > 1 ? ks[done - 2].t : 0;
          s.cap = `KM ${m.k} • ${fmtT(m.t)} • ${fmtPace(m.t - prev)}/km`; s.capT = 3.5;
        }
        s.kmDone = done;
      }
      if (s.capT > 0) s.capT -= dt;
      if (s.cm !== 'off' && now - s.sq > 500 && (s.playing || s.exp)) { s.sq = now; streetAt(map, s, cur.lon, cur.lat); }
      const stat = s.capT > 0 ? s.cap : `${cur.v > 0.3 ? fmtPace(1000 / cur.v) : '–'} /km${tr.hasEle ? ` • ${Math.round(cur.ele)} m` : ''}`;
      s.txt = s.street ? `${s.street}\n${stat}` : stat;
      capRef.current?.setLngLat([cur.lon, cur.lat]);
      // keterangan: di atas penanda (dot), tetap di pojok kanan atas (tr), atau sembunyi (off)
      const ce = capRef.current?.getElement(), ie = infoRef.current;
      const dd = s.cm === 'dot' ? 'block' : 'none', di = s.cm === 'tr' ? 'block' : 'none';
      if (ce) { if (ce.style.display !== dd) ce.style.display = dd; if (s.cm === 'dot' && ce.textContent !== s.txt) ce.textContent = s.txt; }
      if (ie) { if (ie.style.display !== di) ie.style.display = di; if (s.cm === 'tr' && ie.textContent !== s.txt) ie.textContent = s.txt; }

      const cam = s.cam, t = camTarget(s, cur);
      if (cam && t && fin(t) && !s.warm) {
        if (!fin(cam)) Object.assign(cam, t);
        const k = 1 - Math.exp(-dt * 3.2), kb = 1 - Math.exp(-dt * 2);
        // penanda dikunci di tengah layar (peta yang bergerak); hanya terbang halus saat jarak jauh (awal/ganti mode)
        if (s.mode !== 'all' && s.lock && hav({ lat: cam.lat, lon: cam.lng }, { lat: t.lat, lon: t.lng }) < 40) { cam.lng = t.lng; cam.lat = t.lat; }
        else { cam.lng += (t.lng - cam.lng) * k; cam.lat += (t.lat - cam.lat) * k; }
        cam.zoom += (t.zoom - cam.zoom) * k; cam.pitch += (t.pitch - cam.pitch) * k; cam.pad += (t.pad - cam.pad) * k;
        cam.bearing = lerpAngle(cam.bearing, t.bearing, kb);
        const chh = map.getContainer().clientHeight;
        const ck = `${cam.lng}|${cam.lat}|${cam.zoom}|${cam.bearing}|${cam.pitch}|${cam.pad}|${chh}`;
        if (ck !== s.lc) { // jangan jumpTo berulang bila kamera tidak berubah (saat jeda)
          s.lc = ck;
          map.jumpTo({
            center: [cam.lng, cam.lat], zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch,
            padding: { top: chh * cam.pad, bottom: 0, left: 0, right: 0 },
          });
        }
      }
      s.hud = { d: cur.d, t: s.P * tr.dur, v: cur.v, g: tr.hasEle ? cur.g : NaN };
      if (now - lastUi > 100) {
        lastUi = now; setUi({ ...s.hud, P: s.P });
        if (s.exp) setPct(Math.round(s.P * 100));
      }
      if (s.exp) {
        map.triggerRepaint();
        if (s.P >= 1) { s.exp.hold -= dt; if (s.exp.hold <= 0) s.exp.finish(); }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const loadTrack = (tr: Track) => {
    if (draw.current.on) endDraw();
    trackRef.current = tr; setTrack(tr); setMsg('');
  };
  const loadText = (text: string) => {
    try { loadTrack(parseGpx(text)); }
    catch (e) { setMsg((e as Error).message); }
  };

  // ---- Buat rute: klik peta = titik; antar titik dirutekan lewat jalan/jalur pejalan kaki ----
  const syncDraft = () => {
    const d = draw.current, c: number[][] = d.segs.flat();
    S.current.draft = c;
    (mapRef.current?.getSource('draft') as maplibregl.GeoJSONSource | undefined)?.setData(draftGeo(c));
    let m = 0;
    for (let i = 1; i < c.length; i++) m += hav({ lat: c[i - 1][1], lon: c[i - 1][0] }, { lat: c[i][1], lon: c[i][0] });
    setDInfo({ n: d.nodes.length, km: m / 1000 });
  };
  const lockDraw = async (fn: () => Promise<void>) => {
    const d = draw.current;
    if (d.busy) return;
    d.busy = true; setDBusy(true);
    try { await fn(); } finally { d.busy = false; setDBusy(false); }
  };
  const makeNode = (ll: LL): DNode => {
    const el = document.createElement('div');
    el.dataset.node = '1';
    el.style.cssText = `width:20px;height:20px;border-radius:50%;background:${draw.current.nodes.length ? '#f97316' : '#16a34a'};border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.6);cursor:grab`;
    const node: DNode = { ll, mk: new maplibregl.Marker({ element: el, draggable: true, subpixelPositioning: true }).setLngLat(ll).addTo(mapRef.current!) };
    node.mk.on('dragend', () => { const p = node.mk.getLngLat(); void moveNode(node, [p.lng, p.lat]); });
    return node;
  };
  const addNode = (ll: LL) => {
    const d = draw.current;
    if (d.busy || !mapRef.current) return;
    void lockDraw(async () => {
      const prev = d.nodes[d.nodes.length - 1];
      if (!prev) { d.nodes.push(makeNode(ll)); syncDraft(); return; }
      const seg = await routeFoot(prev.ll, ll);
      if (!seg) { setMsg('Tidak ada jalan yang bisa dilalui ke titik itu (atau layanan rute gagal). Klik lebih dekat ke jalan.'); return; }
      prev.ll = seg[0]; prev.mk.setLngLat(seg[0]); // titik menempel ke jalan
      d.segs.push(seg);
      d.nodes.push(makeNode(seg[seg.length - 1]));
      setMsg(''); syncDraft();
    });
  };
  const moveNode = async (node: DNode, ll: LL) => {
    const d = draw.current, i = d.nodes.indexOf(node);
    if (d.busy || i < 0) { node.mk.setLngLat(node.ll); return; }
    await lockDraw(async () => {
      const pv = i > 0 ? await routeFoot(d.nodes[i - 1].ll, ll) : undefined;
      const nx = i < d.nodes.length - 1 ? await routeFoot(ll, d.nodes[i + 1].ll) : undefined;
      if (pv === null || nx === null) { node.mk.setLngLat(node.ll); setMsg('Tidak ada jalan yang bisa dilalui ke titik itu.'); return; }
      if (pv) { d.segs[i - 1] = pv; node.ll = pv[pv.length - 1]; }
      if (nx) { d.segs[i] = nx; if (!pv) node.ll = nx[0]; }
      if (!pv && !nx) node.ll = ll;
      node.mk.setLngLat(node.ll);
      setMsg(''); syncDraft();
    });
  };
  useEffect(() => { addRef.current = addNode; });
  const undoNode = () => {
    const d = draw.current;
    if (d.busy) return;
    d.nodes.pop()?.mk.remove(); d.segs.pop(); setMsg(''); syncDraft();
  };
  const clearDraft = () => {
    const d = draw.current;
    if (d.busy) return;
    d.nodes.forEach((n) => n.mk.remove()); d.nodes = []; d.segs = []; setMsg(''); syncDraft();
  };
  const startDraw = () => {
    const map = mapRef.current, s = S.current;
    if (!map || s.styling || s.exp) return;
    s.playing = false; setPlaying(false);
    trackRef.current = null; setTrack(null);
    kmRef.current.forEach((m) => m.mk.remove()); kmRef.current = [];
    markerRef.current!.getElement().style.display = 'none';
    capRef.current!.getElement().style.display = 'none';
    for (const id of ['route', 'trail', 'head']) (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY);
    map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 400 });
    map.getCanvas().style.cursor = 'crosshair';
    draw.current.on = true; setDrawing(true); setMsg('');
  };
  const endDraw = () => {
    const d = draw.current;
    d.nodes.forEach((n) => n.mk.remove()); d.nodes = []; d.segs = []; d.on = false;
    S.current.draft = [];
    (mapRef.current?.getSource('draft') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY);
    if (mapRef.current) mapRef.current.getCanvas().style.cursor = '';
    setDrawing(false); setDInfo({ n: 0, km: 0 }); setMsg('');
  };
  const finishDraw = () => {
    const d = draw.current;
    if (d.busy) return;
    if (d.nodes.length < 2) { setMsg('Tambah minimal 2 titik.'); return; }
    void lockDraw(async () => {
      let c: number[][] = d.segs.flat();
      if (loop) {
        const back = await routeFoot(d.nodes[d.nodes.length - 1].ll, d.nodes[0].ll);
        if (!back) { setMsg('Tidak ada jalan untuk kembali ke titik awal.'); return; }
        c = c.concat(back);
      }
      try {
        const tr = trackFromCoords('', c, pace);
        tr.name = `Rute rencana • ${(tr.dist / 1000).toFixed(1).replace('.', ',')} km`;
        endDraw(); loadTrack(tr);
      } catch (e) { setMsg((e as Error).message); }
    });
  };
  const locate = () => {
    if (!navigator.geolocation) { setMsg('Geolokasi tidak didukung browser ini.'); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => mapRef.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15 }),
      () => setMsg('Lokasi tidak bisa diakses. Geser peta manual.'),
    );
  };
  const readFile = (f?: File) => { if (f) f.text().then(loadText).catch(() => setMsg('Gagal membaca file.')); };

  const togglePlay = () => {
    const s = S.current;
    if (s.P >= 1) { s.P = 0; s.idx = -1; }
    s.playing = !s.playing; setPlaying(s.playing);
  };
  const pickStyle = () => {
    const map = mapRef.current, st = S.current;
    if (!map || st.styling || st.exp) return; // abaikan klik saat gaya masih memuat / merekam
    const prev = st.sty;
    const next = STYLES[(STYLES.findIndex((x) => x.id === prev) + 1) % STYLES.length].id;
    const apply = (id: StyleId, canRevert: boolean) => {
      st.styling = true; st.sty = id; setSty(id);
      try { localStorage.setItem(STY_KEY, id); } catch { /* abaikan */ }
      map.setStyle(mapStyle(id));
      if (styTo.current) clearTimeout(styTo.current);
      styTo.current = setTimeout(() => {
        if (!st.styling) return;
        if (canRevert) { setMsg('Gaya peta gagal dimuat, kembali ke sebelumnya.'); apply(prev, false); }
        else st.styling = false; // menyerah: jangan bekukan animasi
      }, 8000);
    };
    apply(next, true);
  };
  const toggleLock = () => { S.current.lock = !S.current.lock; setLock(S.current.lock); };
  const cycleCam = () => {
    const order: Mode[] = ['follow', 'bird', 'all'];
    const m = order[(order.indexOf(S.current.mode) + 1) % order.length];
    S.current.mode = m; setCamMode(m);
  };
  const cycleInfo = () => {
    const n = INFOS[(INFOS.findIndex((x) => x.id === S.current.cm) + 1) % INFOS.length];
    S.current.cm = n.id; setCm(n.id);
    try { localStorage.setItem(INFO_KEY, n.id); } catch { /* abaikan */ }
  };
  const cycleSpeed = () => { const m = SPEEDS[(SPEEDS.indexOf(S.current.mult) + 1) % SPEEDS.length]; S.current.mult = m; setMult(m); };

  const doExport = async () => {
    const map = mapRef.current, tr = trackRef.current, wrap = wrapRef.current, s = S.current;
    if (!map || !tr || !wrap || s.exp || s.styling) return;
    const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    const mime = typeof MediaRecorder === 'undefined' ? undefined : types.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) { setMsg('Browser ini tidak mendukung perekaman video.'); return; }
    const W = ratio === '9:16' ? 1080 : 1920, H = ratio === '9:16' ? 1920 : 1080;
    // WYSIWYG: peta tetap berukuran preview, hanya pixel ratio dinaikkan ke resolusi ekspor.
    // Zoom, garis rute, label jalan/gedung, dan penanda otomatis proporsional dengan preview.
    const w0 = wrap.clientWidth || W, h0 = wrap.clientHeight || H;
    const f = W / w0, sy = H / h0;
    s.fx = f;
    s.playing = false; setPlaying(false); setPct(0); setMsg('');
    map.setPixelRatio(f); map.resize();
    const ch = map.getContainer().clientHeight;
    const idle = (ms: number) => new Promise<void>((r) => { const to = setTimeout(r, ms); map.once('idle', () => { clearTimeout(to); r(); }); });
    await idle(1500);
    // pemanasan: muat tile sepanjang rute dulu supaya tidak patah-patah saat merekam
    s.warm = true;
    const N = 14;
    for (let i = 0; i < N; i++) {
      const t = camTarget(s, at(tr, (i / (N - 1)) * tr.dur));
      if (!t) break;
      setPrep(`Menyiapkan peta… ${i + 1}/${N}`);
      map.jumpTo({ center: [t.lng, t.lat], zoom: t.zoom, bearing: t.bearing, pitch: t.pitch, padding: { top: ch * t.pad, bottom: 0, left: 0, right: 0 } });
      await idle(2500);
    }
    setPrep('');
    s.P = 0; s.idx = -1;
    const t0 = camTarget(s, at(tr, 0));
    if (t0) {
      s.cam = { ...t0 };
      map.jumpTo({ center: [t0.lng, t0.lat], zoom: t0.zoom, bearing: t0.bearing, pitch: t0.pitch, padding: { top: ch * t0.pad, bottom: 0, left: 0, right: 0 } });
    }
    s.warm = false; s.lc = ''; s.lh = '';
    await idle(2500);

    const comp = document.createElement('canvas');
    comp.width = W; comp.height = H;
    const c = comp.getContext('2d')!;
    let lastPaint = 0;
    const paint = () => {
      const now = performance.now();
      if (now - lastPaint < (1000 / fps) * 0.8) return; // buang render ganda dalam satu frame
      lastPaint = now;
      c.drawImage(map.getCanvas(), 0, 0, W, H);
      const pt = map.project(s.pos);
      kmRef.current.forEach((m, i) => { const q = map.project([m.lon, m.lat]); drawKm(c, q.x * f, q.y * sy, m.k, i < s.kmDone, f); });
      drawMarker(c, pt.x * f, pt.y * sy, iconImg.current, s.msz * f);
      if (s.cm === 'dot') drawCallout(c, pt.x * f, pt.y * sy - ((iconUrl.current ? 32 : 14) * s.msz + 8) * f, s.txt, f);
      else if (s.cm === 'tr') drawInfoTR(c, W, s.txt, f);
      drawHud(c, s.hud, tr.name, H, ratio === '9:16' ? 150 : 40);
      drawAttribution(c, W, H, s.sty);
    };
    map.on('render', paint);
    const rec = new MediaRecorder(comp.captureStream(), { mimeType: mime, videoBitsPerSecond: fps === 60 ? 20_000_000 : 12_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      map.off('render', paint);
      s.zadj = 0; s.fx = 1;
      map.setPixelRatio(window.devicePixelRatio); map.resize();
      setPct(null);
      const url = URL.createObjectURL(new Blob(chunks, { type: mime.split(';')[0] }));
      const a = document.createElement('a');
      a.href = url; a.download = `jejak.${mime.includes('mp4') ? 'mp4' : 'webm'}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    };
    s.exp = { hold: 1.5, finish: () => { s.exp = null; rec.stop(); } };
    paint(); rec.start();
    s.playing = true; setPlaying(true);
  };

  const onIcon = (f?: File) => {
    if (!f) return;
    if (!/^image\/(png|webp)$/.test(f.type)) { setMsg('Pakai file PNG (disarankan) atau WebP.'); return; }
    const url = URL.createObjectURL(f);
    const im = new Image();
    im.onload = () => {
      // normalkan ke kanvas 256×256 (proporsi dijaga, latar tetap transparan)
      const cv = document.createElement('canvas');
      cv.width = cv.height = 256;
      const x = cv.getContext('2d')!;
      const r = Math.min(256 / im.width, 256 / im.height);
      const w = im.width * r, h = im.height * r;
      x.drawImage(im, (256 - w) / 2, (256 - h) / 2, w, h);
      URL.revokeObjectURL(url);
      const data = cv.toDataURL('image/png');
      try { localStorage.setItem(ICON_KEY, data); } catch { /* abaikan */ }
      applyIcon(data); setHasIcon(true); setMk('custom'); saveMk('custom'); setMsg('');
    };
    im.onerror = () => { URL.revokeObjectURL(url); setMsg('Gagal membaca gambar.'); };
    im.src = url;
  };
  const saveOpts = (z: number, m: number) => { try { localStorage.setItem(OPT_KEY, JSON.stringify([z, m])); } catch { /* abaikan */ } };
  const pickZoom = () => { const n = (zi + 1) % ZOOMS.length; S.current.zoom = ZOOMS[n].z; setZi(n); saveOpts(n, mi); };
  const pickMsz = () => { const n = (mi + 1) % MSIZES.length; S.current.msz = MSIZES[n].k; setMi(n); styleMarker(); saveOpts(zi, n); };
  const saveMk = (id: string) => { try { localStorage.setItem(MK_KEY, id); } catch { /* abaikan */ } };
  const pickMarker = (id: 'dot' | 'flow' | 'custom') => {
    let src: string | null = null;
    if (id === 'flow') src = FLOW_SRC;
    if (id === 'custom') {
      try { src = localStorage.getItem(ICON_KEY); } catch { /* abaikan */ }
      if (!src) return;
    }
    applyIcon(src); setMk(id); saveMk(id);
  };

  const btn = 'rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40';
  const on = 'rounded-lg border border-white bg-white px-3 py-2 text-sm text-slate-900';
  const stats: [string, string][] = [
    [(ui.d / 1000).toFixed(2).replace('.', ','), 'Jarak (km)'],
    [fmtT(ui.t), 'Waktu'],
    [ui.v > 0.3 ? fmtPace(1000 / ui.v) : '–', 'Pace (menit/km)'],
    [fmtG(ui.g), 'Naik (m)'],
  ];

  return (
    <div
      className="relative flex h-dvh w-full flex-col overflow-hidden bg-slate-900 text-slate-100"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); readFile(e.dataTransfer.files[0]); }}
    >
      <div ref={areaRef} className="relative min-h-0 flex-1">
        <div
          ref={wrapRef}
          className="absolute left-1/2 top-1/2 overflow-hidden rounded-lg ring-1 ring-slate-700"
          style={fit ? { width: fit.w, height: fit.h, transform: 'translate(-50%, -50%)' } : { inset: 0 }}
        >
          <div ref={boxRef} className="h-full w-full" />
          <div ref={infoRef} className="pointer-events-none absolute right-3 top-3 z-10 whitespace-pre rounded-[10px] bg-slate-900/90 px-2.5 py-[5px] text-center text-[13px] font-bold leading-[18px] text-white" style={{ display: 'none' }} />
        </div>
        {!track && !drawing && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-900/85 p-6 text-center">
            <h1 className="text-3xl font-bold tracking-tight">Jejak</h1>
            <p className="max-w-sm text-slate-300">Tarik file .gpx ke sini. Di Strava: buka aktivitas, titik tiga, Export GPX. File diproses di browser.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <label className="cursor-pointer rounded-lg bg-white px-4 py-2 font-medium text-slate-900">
                Pilih file GPX
                <input type="file" accept=".gpx,application/gpx+xml,text/xml" className="hidden" onChange={(e) => readFile(e.target.files?.[0])} />
              </label>
              <button className={btn} disabled={!ready} onClick={() => loadText(demoGpx())}>Coba rute contoh</button>
              <button className={btn} disabled={!ready} onClick={startDraw}>Buat rute</button>
            </div>
            {msg && <p className="text-sm text-red-400">{msg}</p>}
          </div>
        )}
        {track && track.name && (
          <div className="absolute left-3 top-3 z-10 max-w-[70%] truncate rounded-xl bg-slate-900/80 px-3 py-2 text-sm backdrop-blur">{track.name}</div>
        )}
      </div>

      {track && (
        <div className="z-10 border-t border-slate-800 bg-slate-900 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mb-3 grid grid-cols-4 gap-2">
            {stats.map(([v, l]) => (
              <div key={l} className="rounded-lg bg-slate-800 px-2 py-2">
                <b className="block text-lg tabular-nums sm:text-2xl">{v}</b>
                <span className="text-xs text-slate-400">{l}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className={`${btn} bg-white text-slate-900 hover:bg-slate-200`} onClick={togglePlay}>
              {playing ? 'Jeda' : ui.P >= 1 ? 'Ulangi' : 'Putar'}
            </button>
            <input
              type="range" min={0} max={1000} value={Math.round(ui.P * 1000)} aria-label="Posisi"
              className="min-w-32 flex-1 accent-orange-500"
              onChange={(e) => { S.current.P = Number(e.target.value) / 1000; S.current.playing = false; setPlaying(false); }}
            />
            <button className={btn} onClick={cycleSpeed}>{mult}×</button>
            <button className={btn} onClick={cycleCam}>{camMode === 'follow' ? 'Kamera: ikuti' : camMode === 'bird' ? 'Kamera: bird eye' : 'Kamera: semua rute'}</button>
            <button className={btn} disabled={camMode === 'all'} onClick={pickZoom}>Zoom: {ZOOMS[zi].n}</button>
            <button className={btn} onClick={pickMsz}>Ukuran: {MSIZES[mi].n}</button>
            <button className={btn} onClick={cycleInfo}>Info: {INFOS.find((x) => x.id === cm)?.n}</button>
            <button className={btn} disabled={camMode === 'all'} onClick={toggleLock}>Posisi: {lock ? 'tengah' : 'ikuti laju'}</button>
            <button className={btn} onClick={pickStyle}>Peta: {STYLES.find((x) => x.id === sty)?.n}</button>
            <button className={btn} onClick={() => setRatio(ratio === '16:9' ? '9:16' : '16:9')}>Rasio: {ratio}</button>
            <button className={btn} onClick={() => setFps(fps === 60 ? 30 : 60)}>FPS: {fps}</button>
            <button className={btn} onClick={doExport}>Ekspor video 1080p</button>
            <button className={btn} onClick={startDraw}>Buat rute baru</button>
            <label className={`${btn} cursor-pointer`}>
              Ganti file
              <input type="file" accept=".gpx,application/gpx+xml,text/xml" className="hidden" onChange={(e) => readFile(e.target.files?.[0])} />
            </label>
            {(['dot', 'flow'] as const).map((id) => (
              <button key={id} className={mk === id ? on : btn} onClick={() => pickMarker(id)}>{id === 'dot' ? 'Penanda: Dot' : 'Flow'}</button>
            ))}
            {hasIcon && <button className={mk === 'custom' ? on : btn} onClick={() => pickMarker('custom')}>Ikonku</button>}
            <label className={`${btn} cursor-pointer`}>
              Upload ikon
              <input type="file" accept="image/png,image/webp" className="hidden" onChange={(e) => { onIcon(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </div>
          <p className="mt-2 text-xs text-slate-400">Ikon sendiri: PNG transparan 256×256 px (rasio 1:1). Titik tengah gambar = posisi di rute.</p>
          {msg && <p className="mt-2 text-sm text-red-400">{msg}</p>}
        </div>
      )}

      {drawing && (
        <div className="z-10 border-t border-slate-800 bg-slate-900 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <p className="mb-2 text-sm text-slate-300">
            Klik peta untuk tambah titik, seret titik untuk geser. Rute mengikuti jalan/jalur pejalan kaki. {dInfo.n} titik • {dInfo.km.toFixed(2).replace('.', ',')} km{dBusy ? ' • mencari rute…' : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn} onClick={locate}>Lokasiku</button>
            <button className={btn} disabled={dBusy || !dInfo.n} onClick={undoNode}>Urungkan</button>
            <button className={btn} disabled={dBusy || !dInfo.n} onClick={clearDraft}>Hapus semua</button>
            <button className={loop ? on : btn} onClick={() => setLoop(!loop)}>Balik ke awal: {loop ? 'ya' : 'tidak'}</button>
            <label className="flex items-center gap-2 text-sm">
              Pace
              <select className="rounded-lg border border-slate-600 bg-slate-900 px-2 py-2" value={pace} onChange={(e) => setPace(Number(e.target.value))}>
                {PACES.map((p) => <option key={p} value={p}>{fmtPace(p)} /km</option>)}
              </select>
            </label>
            <button className={`${btn} bg-white text-slate-900 hover:bg-slate-200`} disabled={dBusy || dInfo.n < 2} onClick={finishDraw}>Selesai, putar</button>
            <button className={btn} onClick={endDraw}>Batal</button>
          </div>
          {msg && <p className="mt-2 text-sm text-red-400">{msg}</p>}
        </div>
      )}

      {pct !== null && (
        <>
          <div className="fixed inset-0 z-50 bg-black/40" />
          <div className="fixed left-0 right-0 top-0 z-[70] flex h-[60px] items-center justify-center bg-slate-900/90 text-sm text-slate-200">
            {prep || `Merekam ${ratio === '9:16' ? '1080×1920' : '1920×1080'} @${fps}fps… ${pct}%`} — jangan pindah tab atau ubah ukuran jendela
          </div>
        </>
      )}
    </div>
  );
}
