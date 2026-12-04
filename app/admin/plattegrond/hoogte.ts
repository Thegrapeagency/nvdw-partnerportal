// Hoogte van het terrein uit het Actueel Hoogtebestand Nederland (AHN, open
// data via PDOK). Twee modellen, allebei met een punt per halve meter:
// - dtm: het maaiveld, zonder gebouwen en bomen (waar loopt het af, waar staat het vlak)
// - dsm: alles wat de laser raakte, dus met gebouwen en bomen (voor het 3D-beeld)
// Hoogtes zijn in meters ten opzichte van NAP. De dienst levert een GeoTIFF;
// die pakken we hier zelf uit (float32, deflate, met of zonder predictor).
import type { Pt } from './types'

export type Bron = 'dtm' | 'dsm'
export type Gebied = { x1: number; y1: number; x2: number; y2: number } // tekencoördinaten in meters, y naar beneden
export type Hoogte = Gebied & { n: number; m: number; z: Float32Array; min: number; max: number; bron: Bron }

const inflate = async (b: Uint8Array) => new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())

export async function leesTiff(buf: ArrayBuffer): Promise<{ n: number; m: number; z: Float32Array }> {
  const dv = new DataView(buf), le = dv.getUint16(0) === 0x4949
  if (dv.getUint16(2, le) !== 42) throw new Error('Geen TIFF')
  const ifd = dv.getUint32(4, le), aantal = dv.getUint16(ifd, le)
  const tag: Record<number, number[]> = {}
  for (let i = 0; i < aantal; i++) {
    const p = ifd + 2 + i * 12, t = dv.getUint16(p, le), ty = dv.getUint16(p + 2, le), c = dv.getUint32(p + 4, le)
    const gr = ty === 3 ? 2 : ty === 4 ? 4 : 0; if (!gr) continue
    const van = c * gr <= 4 ? p + 8 : dv.getUint32(p + 8, le)
    tag[t] = Array.from({ length: c }, (_, k) => gr === 2 ? dv.getUint16(van + k * 2, le) : dv.getUint32(van + k * 4, le))
  }
  const n = tag[256]?.[0], m = tag[257]?.[0], comp = tag[259]?.[0] ?? 1, pred = tag[317]?.[0] ?? 1, rps = tag[278]?.[0] ?? m
  if (!n || !m || !tag[273] || tag[258]?.[0] !== 32 || tag[339]?.[0] !== 3 || (comp !== 1 && comp !== 8 && comp !== 32946) || pred === 2) throw new Error('Onbekend hoogtebestand')
  const z = new Float32Array(n * m), uit = new DataView(z.buffer)
  for (let s = 0; s < tag[273].length; s++) {
    const ruw = new Uint8Array(buf, tag[273][s], tag[279][s]), b = comp === 1 ? ruw : await inflate(ruw)
    const rijen = Math.min(rps, m - s * rps)
    for (let r = 0; r < rijen; r++) {
      const o = r * n * 4, rij = (s * rps + r) * n
      if (pred === 3) {
        // verschillen per byte terugrekenen, daarna de bytes per getal weer bij elkaar leggen (hoogste byte staat vooraan)
        const t = b.slice(o, o + n * 4); for (let i = 1; i < t.length; i++) t[i] = (t[i] + t[i - 1]) & 255
        for (let x = 0; x < n; x++) uit.setUint32((rij + x) * 4, (t[x] << 24 | t[n + x] << 16 | t[2 * n + x] << 8 | t[3 * n + x]) >>> 0, true)
      } else {
        const bron = new DataView(b.buffer, b.byteOffset + o, n * 4)
        for (let x = 0; x < n; x++) z[rij + x] = bron.getFloat32(x * 4, le)
      }
    }
  }
  return { n, m, z }
}

// Haalt de hoogtes van een gebied op. rd = RD-coördinaat van het nulpunt van de tekening.
export async function haalHoogte(rd: Pt, g: Gebied, bron: Bron, maxPunten = 320): Promise<Hoogte> {
  const b = g.x2 - g.x1, h = g.y2 - g.y1, stap = Math.max(0.5, Math.max(b, h) / maxPunten)
  const n = Math.max(2, Math.round(b / stap)), m = Math.max(2, Math.round(h / stap))
  const url = `https://service.pdok.nl/rws/ahn/wcs/v1_0?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=${bron}_05m&FORMAT=image/tiff`
    + `&SUBSET=x(${rd[0] + g.x1},${rd[0] + g.x2})&SUBSET=y(${rd[1] - g.y2},${rd[1] - g.y1})&SCALESIZE=x(${n}),y(${m})`
  const res = await fetch(url)
  if (!res.ok || !(res.headers.get('content-type') || '').includes('tiff')) throw new Error('De hoogtekaart is nu niet bereikbaar')
  const t = await leesTiff(await res.arrayBuffer())
  let min = Infinity, max = -Infinity
  for (let i = 0; i < t.z.length; i++) { const v = t.z[i]; if (!(v > -100 && v < 1000)) t.z[i] = NaN; else { if (v < min) min = v; if (v > max) max = v } }
  if (!isFinite(min)) throw new Error('Voor deze plek is geen hoogte bekend')
  return { ...g, ...t, min, max, bron }
}

// Hoogte op een punt van de tekening (bilineair), of null buiten het gebied of waar niets gemeten is
export function hoogteOp(h: Hoogte, x: number, y: number): number | null {
  const fx = (x - h.x1) / (h.x2 - h.x1) * h.n - 0.5, fy = (y - h.y1) / (h.y2 - h.y1) * h.m - 0.5
  if (fx < -0.5 || fy < -0.5 || fx > h.n - 0.5 || fy > h.m - 0.5) return null
  const x0 = Math.max(0, Math.min(h.n - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(h.m - 1, Math.floor(fy))), x1 = Math.min(h.n - 1, x0 + 1), y1 = Math.min(h.m - 1, y0 + 1)
  const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0))
  const a = h.z[y0 * h.n + x0], b = h.z[y0 * h.n + x1], c = h.z[y1 * h.n + x0], d = h.z[y1 * h.n + x1]
  const ok = [a, b, c, d].filter(v => !isNaN(v)); if (!ok.length) return null
  if (ok.length < 4) return ok.reduce((s, v) => s + v, 0) / ok.length
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}

// Gaten (water, onder gebouwen in het maaiveldmodel) vullen met de waarde van de buren
export function vulGaten(h: Hoogte): Hoogte {
  const z = h.z.slice(), { n, m } = h
  for (let ronde = 0; ronde < 400; ronde++) {
    let gat = false; const vorig = z.slice()
    for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x; if (!isNaN(vorig[i])) continue
      let s = 0, k = 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= n || yy >= m) continue; const v = vorig[yy * n + xx]; if (!isNaN(v)) { s += v; k++ } }
      if (k) z[i] = s / k; else gat = true
    }
    if (!gat) break
  }
  for (let i = 0; i < z.length; i++) if (isNaN(z[i])) z[i] = h.min
  return { ...h, z }
}

// Bereik voor de kleuren: de uiterste 2% doet niet mee, anders bepaalt één boom of sloot het hele beeld
export function bereik(h: Hoogte): [number, number] {
  const v = Array.from(h.z).filter(x => !isNaN(x)).sort((a, b) => a - b)
  const lo = v[Math.floor(v.length * 0.02)], hi = v[Math.floor(v.length * 0.98)]
  return hi - lo < 0.2 ? [lo - 0.1, hi + 0.1] : [lo, hi]
}
export const KLEUREN: [number, number, number][] = [[38, 84, 160], [56, 158, 150], [140, 190, 100], [240, 220, 120], [214, 140, 70], [150, 70, 50]]
export const kleurBij = (t: number): [number, number, number] => {
  const p = Math.max(0, Math.min(1, t)) * (KLEUREN.length - 1), i = Math.min(KLEUREN.length - 2, Math.floor(p)), f = p - i
  return [0, 1, 2].map(k => Math.round(KLEUREN[i][k] + (KLEUREN[i + 1][k] - KLEUREN[i][k]) * f)) as [number, number, number]
}
// Hoogtekaart als plaatje: kleur naar hoogte, met schaduw zodat je taluds en randen ziet
export function hoogteBeeld(h: Hoogte): string {
  const c = document.createElement('canvas'); c.width = h.n; c.height = h.m
  const ctx = c.getContext('2d')!, img = ctx.createImageData(h.n, h.m), [lo, hi] = bereik(h)
  const cel = (h.x2 - h.x1) / h.n
  const op = (x: number, y: number) => { const v = h.z[Math.max(0, Math.min(h.m - 1, y)) * h.n + Math.max(0, Math.min(h.n - 1, x))]; return isNaN(v) ? null : v }
  for (let y = 0; y < h.m; y++) for (let x = 0; x < h.n; x++) {
    const v = op(x, y), i = (y * h.n + x) * 4
    if (v == null) { img.data[i + 3] = 0; continue }
    const dx = ((op(x + 1, y) ?? v) - (op(x - 1, y) ?? v)) / (2 * cel), dy = ((op(x, y + 1) ?? v) - (op(x, y - 1) ?? v)) / (2 * cel)
    // licht uit het noordwesten
    const sch = Math.max(0.55, Math.min(1.25, 1 + (dx + dy) * -1.6))
    const k = kleurBij((v - lo) / (hi - lo))
    img.data[i] = Math.min(255, k[0] * sch); img.data[i + 1] = Math.min(255, k[1] * sch); img.data[i + 2] = Math.min(255, k[2] * sch); img.data[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}
export const napTekst = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')} m NAP`
