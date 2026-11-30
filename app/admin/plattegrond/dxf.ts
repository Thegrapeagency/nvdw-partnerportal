// DXF-export voor AutoCAD, SketchUp en andere CAD-programma's. De tekening
// staat al in meters, dus alles gaat 1 op 1 over: 1 eenheid = 1 meter.
// Formaat: ASCII DXF R12 (AC1009), het oudste en daardoor breedst leesbare.
// De lagen van de tekenaar worden echte CAD-lagen. De Y-as wordt omgeklapt:
// op het scherm loopt Y naar beneden, in CAD naar boven.
// Niet mee: de kaart of luchtfoto, pictogrammen (die worden een vlak met
// naam) en de legenda.
import type { Obj, Pt, Laag } from './types'
import { MATERIAAL, stijlVan } from './materialen'
import { hoeken, lengte, fmt, r2 } from './geo'
import { stroomLabel, kabelType } from './techniek'

// AutoCAD-kleurindex per vaklaag
const KLEUR: Record<string, number> = { locatie: 8, constructies: 5, afzetting: 7, stroom: 2, facilitair: 4, horeca: 30, publiek: 6, veiligheid: 1, partners: 3, teksten: 7 }

const g = (v: number) => (Math.round(v * 10000) / 10000).toString()
// Laagnamen in R12: hoofdletters, cijfers, - en _, hooguit 31 tekens
const laagNaam = (s: string) => (s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/&/g, 'EN').replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'LAAG').slice(0, 31)
// Tekst: alles buiten ASCII als \U+XXXX, zo leest elk CAD-programma het goed
const tekstVeilig = (s: string) => s.replace(/×/g, 'x').replace(/·/g, '-').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, c => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))

export function maakDxf(objs: Obj[], lagen: Laag[], naamVan: (o: Obj) => string): string {
  const uit: (string | number)[] = []
  const zet = (...paren: (string | number)[]) => { uit.push(...paren) }
  const laagVan = (o: Obj) => lagen.find(l => l.id === o.laag) || lagen[0]
  const namen = new Map<string, string>()
  for (const l of lagen) { let n = laagNaam(l.naam), i = 2; while ([...namen.values()].includes(n)) n = laagNaam(l.naam).slice(0, 28) + '_' + i++; namen.set(l.id, n) }
  const ln = (o: Obj) => namen.get(laagVan(o)?.id || '') || '0'
  const P = ([x, y]: Pt): Pt => [x, -y]

  const lijn = (laag: string, pts: Pt[], dicht: boolean) => {
    if (pts.length < 2) return
    zet(0, 'POLYLINE', 8, laag, 66, 1, 70, dicht ? 1 : 0)
    zet(10, 0, 20, 0, 30, 0)
    for (const p of pts) { const [x, y] = P(p); zet(0, 'VERTEX', 8, laag, 10, g(x), 20, g(y), 30, 0) }
    zet(0, 'SEQEND', 8, laag)
  }
  const tekst = (laag: string, s: string, p: Pt, hoogte: number, hoek = 0) => {
    if (!s.trim()) return
    const [x, y] = P(p)
    zet(0, 'TEXT', 8, laag, 10, g(x), 20, g(y), 30, 0, 40, g(hoogte), 1, tekstVeilig(s), 50, g(hoek), 72, 1, 73, 2, 11, g(x), 21, g(y), 31, 0)
  }
  // Teksthoogte die in een vlak van b x d past
  const pas = (s: string, b: number, d: number) => Math.max(0.12, Math.min(1.5, d * 0.35, (b * 0.9) / Math.max(1, s.length * 0.75)))
  const midden = (pts: Pt[]): Pt => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]
  const nlm = (v: number) => String(r2(v)).replace('.', ',')

  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  const meet = (pts: Pt[]) => { for (const p of pts) { const [x, y] = P(p); x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y) } }

  const kop = uit.length
  for (const o of objs) {
    if (o.kind === 'legenda') continue
    const laag = ln(o), m = MATERIAAL[o.mat || '']
    const nr = o.nr != null ? o.nr + ' ' : ''
    if (o.kind === 'line' || o.kind === 'hek') {
      const pts = o.pts || []; meet(pts)
      lijn(laag, pts, false)
      // Route: hartlijn plus de twee randen van de band die vrij moet blijven
      if (m?.soort === 'route' && pts.length > 1) {
        const half = (o.dik ?? m.breedte ?? 0) / 2
        if (half > 0) for (const kant of [1, -1]) lijn(laag, pts.map((p, i) => {
          const nrm = (a: Pt, b: Pt): Pt => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] }
          const n1 = i > 0 ? nrm(pts[i - 1], p) : nrm(p, pts[i + 1]), n2 = i < pts.length - 1 ? nrm(p, pts[i + 1]) : n1
          const sx = n1[0] + n2[0], sy = n1[1] + n2[1], sl = Math.hypot(sx, sy) || 1, k = Math.min(4, 1 / Math.max(0.25, (sx / sl) * n1[0] + (sy / sl) * n1[1]))
          return [p[0] + (sx / sl) * half * k * kant, p[1] + (sy / sl) * half * k * kant] as Pt
        }), false)
      }
      const naam = o.label || (o.mat === 'stroomkabel' ? `Kabel ${kabelType(o).a} A` : o.kind === 'hek' ? m?.label : '') || ''
      if (naam && pts.length > 1) {
        const i = Math.floor((pts.length - 1) / 2), a = pts[i], b = pts[i + 1]
        let hoek = -Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI; if (hoek > 90) hoek -= 180; if (hoek < -90) hoek += 180
        const rad = hoek * Math.PI / 180, af = m?.soort === 'route' ? 0 : 0.5
        tekst(laag, naam + (m?.stuk ? ` ${fmt(lengte(pts))}` : ''), [(a[0] + b[0]) / 2 + Math.sin(rad) * af, (a[1] + b[1]) / 2 + Math.cos(rad) * af], 0.3, hoek)
      }
      continue
    }
    if (o.kind === 'maat') {
      const pts = o.pts || []; if (pts.length < 2) continue
      meet(pts); lijn(laag, pts, false)
      const a = pts[0], b = pts[pts.length - 1]
      let hoek = -Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI; if (hoek > 90) hoek -= 180; if (hoek < -90) hoek += 180
      const rad = hoek * Math.PI / 180
      tekst(laag, fmt(lengte(pts)), [(a[0] + b[0]) / 2 - Math.sin(rad) * 0.35, (a[1] + b[1]) / 2 - Math.cos(rad) * 0.35], 0.3, hoek)
      continue
    }
    if (o.kind === 'poly') {
      const pts = o.pts || []; meet(pts); lijn(laag, pts, true)
      if (o.label) tekst(laag, nr + o.label, midden(pts), 0.5)
      continue
    }
    const hk = hoeken(o), c = midden(hk)
    meet(hk)
    if (o.kind === 'text') { tekst(laag, o.label || '', c, o.tekstgrootte || Math.max(0.25, Math.min(o.h * 0.6, pas(o.label || '', o.w, o.h))), -o.rot); continue }
    const rond = o.kind === 'ellipse' || !!m?.rond
    if (rond && Math.abs(o.w - o.h) < 1e-6) zet(0, 'CIRCLE', 8, laag, 10, g(P(c)[0]), 20, g(P(c)[1]), 30, 0, 40, g(o.w / 2))
    else if (rond) {
      const a = (o.rot * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a)
      lijn(laag, Array.from({ length: 48 }, (_, i) => { const t = (i / 48) * Math.PI * 2, dx = Math.cos(t) * o.w / 2, dy = Math.sin(t) * o.h / 2; return [c[0] + dx * cs - dy * sn, c[1] + dx * sn + dy * cs] as Pt }), true)
    } else lijn(laag, hk, true)

    let s = ''
    if (o.kind === 'partner') s = naamVan(o)
    else if (o.kind === 'materiaal') {
      const st = stijlVan(m)
      s = (o.label || (m?.tent ? `${m.tent.kort} ${m.rond ? 'D' + nlm(o.w) : nlm(o.w) + 'x' + nlm(o.h)}` : st.tekst) || m?.label || '') + (m?.uitgang ? ` ${fmt(Math.max(o.w, o.h))}` : '') + (o.personen && m?.tent ? ` - max ${o.personen} pers.` : '')
    } else s = o.label || ''
    if (stroomLabel(o)) s = (s ? s + ' ' : '') + stroomLabel(o)
    if (!s) continue
    // Tekst langs de lange zijde; bij kleine pictogrammen eronder
    const staand = o.h > o.w * 1.3, b = staand ? o.h : o.w, d = staand ? o.w : o.h
    let hoek = -o.rot + (staand ? 90 : 0); hoek = ((hoek % 360) + 360) % 360; if (hoek > 90 && hoek <= 270) hoek -= 180
    if (o.kind === 'materiaal' && stijlVan(m).s === 'bord') tekst(laag, nr + s, [c[0], Math.max(...hk.map(p => p[1])) + 0.3], 0.22)
    else tekst(laag, nr + s, c, pas(nr + s, b, d), hoek)
  }
  const entiteiten = uit.splice(kop)
  if (!isFinite(x1)) { x1 = y1 = 0; x2 = y2 = 1 }

  zet(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 6, 9, '$MEASUREMENT', 70, 1,
    9, '$EXTMIN', 10, g(x1), 20, g(y1), 30, 0, 9, '$EXTMAX', 10, g(x2), 20, g(y2), 30, 0, 9, '$LIMMIN', 10, g(x1), 20, g(y1), 9, '$LIMMAX', 10, g(x2), 20, g(y2), 0, 'ENDSEC')
  zet(0, 'SECTION', 2, 'TABLES')
  zet(0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0', 0, 'ENDTAB')
  zet(0, 'TABLE', 2, 'LAYER', 70, lagen.length + 1, 0, 'LAYER', 2, '0', 70, 0, 62, 7, 6, 'CONTINUOUS')
  for (const l of lagen) zet(0, 'LAYER', 2, namen.get(l.id)!, 70, 0, 62, KLEUR[l.id] || 7, 6, 'CONTINUOUS')
  zet(0, 'ENDTAB')
  zet(0, 'TABLE', 2, 'STYLE', 70, 1, 0, 'STYLE', 2, 'STANDARD', 70, 0, 40, '0.0', 41, '1.0', 50, '0.0', 71, 0, 42, '0.3', 3, 'txt', 4, '', 0, 'ENDTAB')
  zet(0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  uit.push(...entiteiten)
  zet(0, 'ENDSEC', 0, 'EOF')
  return uit.join('\r\n') + '\r\n'
}
