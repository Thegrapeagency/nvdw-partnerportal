// Stroomplan en toebehoren: de technische kant van de tekening.
// - aggregaat: vermogen in kVA, daaruit volgen kW (cos phi 0,8) en ampère per fase
// - aansluiting per object: type stekker (230 V 16 A, CEE 16/32/63/125 A) en
//   de verwachte afname in kW
// - stroomkabel: lijn op de tekening, geteld in lengtes van 25 m, met de
//   spanningsval bij vollast
// - stroombalans: gevraagd vermogen tegenover wat de aggregaten leveren
// - toebehoren: hekvoeten en klemmen bij bouwhekken, vierkante meters rijplaat
// Alles is een richtwaarde voor de planning. De elektrotechnisch
// verantwoordelijke rekent de installatie zelf na (NEN 1010, NEN 8020-20).
import type { Doc, Obj } from './types'
import { MATERIAAL } from './materialen'
import { lengte, hekStuks } from './geo'

export type Aansluiting = { key: string; label: string; kort: string; a: number; fasen: 1 | 3; mm2: number }
export const AANSLUITINGEN: Aansluiting[] = [
  { key: 's16', label: '230 V 16 A (schuko)', kort: '230V', a: 16, fasen: 1, mm2: 2.5 },
  { key: 'c16', label: 'CEE 16 A 400 V', kort: '16A', a: 16, fasen: 3, mm2: 2.5 },
  { key: 'c32', label: 'CEE 32 A 400 V', kort: '32A', a: 32, fasen: 3, mm2: 6 },
  { key: 'c63', label: 'CEE 63 A 400 V', kort: '63A', a: 63, fasen: 3, mm2: 16 },
  { key: 'c125', label: 'CEE 125 A 400 V', kort: '125A', a: 125, fasen: 3, mm2: 35 },
]
export const AANSLUITING: Record<string, Aansluiting> = Object.fromEntries(AANSLUITINGEN.map(a => [a.key, a]))
const W3 = Math.sqrt(3)
// Hoogste vermogen dat een aansluiting kan leveren
export const maxKw = (a: Aansluiting) => (a.fasen === 3 ? W3 * 400 * a.a : 230 * a.a) / 1000

// Gangbare aansluiting en afname per materiaal: wordt ingevuld bij het plaatsen
export const STROOM: Record<string, { aansl: string; kw: number }> = {
  bar: { aansl: 'c16', kw: 6 }, glasbar: { aansl: 's16', kw: 1 }, koeling: { aansl: 's16', kw: 2.5 }, koelkast: { aansl: 's16', kw: 0.5 }, bakkraam: { aansl: 'c32', kw: 15 },
  marktkraam: { aansl: 's16', kw: 1 }, podium: { aansl: 'c63', kw: 30 }, foh: { aansl: 'c16', kw: 5 }, dj: { aansl: 's16', kw: 2 },
  lichtmast: { aansl: 's16', kw: 1.5 }, toiletwagen: { aansl: 's16', kw: 2 }, kassa: { aansl: 's16', kw: 1 }, munten: { aansl: 's16', kw: 1 },
  productie: { aansl: 's16', kw: 3 }, ehbo: { aansl: 's16', kw: 2 }, backstage: { aansl: 's16', kw: 2 }, garderobe: { aansl: 's16', kw: 0.5 },
}
export const KVA = [20, 40, 60, 100, 150, 200, 250, 350, 500]
export const isAggregaat = (o: Obj) => o.kind === 'materiaal' && (o.mat === 'aggregaat' || o.mat === 'aggregaat_groot')
export const kvaVan = (o: Obj) => o.kva ?? (o.mat === 'aggregaat_groot' ? 150 : 60)
export const aggKw = (kva: number) => kva * 0.8
export const aggAmpere = (kva: number) => (kva * 1000) / (W3 * 400)

// Spanningsval in procenten over een kabel bij vollast (koper, 0,0175 ohm mm2/m)
export const spanningsval = (a: Aansluiting, meter: number) =>
  a.fasen === 3 ? (W3 * a.a * meter * 0.0175) / a.mm2 / 400 * 100 : (2 * a.a * meter * 0.0175) / a.mm2 / 230 * 100
export const kabelType = (o: Obj) => AANSLUITING[o.aansl || ''] || AANSLUITING.c32
// Tekst van het stroomlabel bij een object, of '' als het niets heeft
export const stroomLabel = (o: Obj) => isAggregaat(o) ? `${kvaVan(o)} kVA` : o.kind !== 'hek' && o.aansl && AANSLUITING[o.aansl] ? AANSLUITING[o.aansl].kort : ''

export type Stroom = ReturnType<typeof stroomBalans>
export function stroomBalans(doc: Doc) {
  const objs = doc.objs.filter(o => !o.verborgen)
  const aggs = objs.filter(isAggregaat)
  const verbruikers = objs.filter(o => o.kind !== 'hek' && o.aansl && AANSLUITING[o.aansl] && !isAggregaat(o))
  const kva = aggs.reduce((s, o) => s + kvaVan(o), 0)
  const beschikbaar = aggKw(kva)
  const gevraagd = verbruikers.reduce((s, o) => s + (o.kw ?? 0), 0)
  const perType = AANSLUITINGEN.map(a => ({ a, n: verbruikers.filter(o => o.aansl === a.key).length })).filter(x => x.n)
  const perKva = KVA.concat(aggs.map(kvaVan).filter(v => !KVA.includes(v))).map(v => ({ kva: v, n: aggs.filter(o => kvaVan(o) === v).length })).filter(x => x.n)
  const kabelObjs = objs.filter(o => o.kind === 'hek' && o.mat === 'stroomkabel')
  const kabels = AANSLUITINGEN.map(a => {
    const k = kabelObjs.filter(o => kabelType(o).key === a.key)
    return { a, meter: k.reduce((s, o) => s + lengte(o.pts || []), 0), stuks: k.reduce((s, o) => s + hekStuks(o), 0), langste: Math.max(0, ...k.map(o => lengte(o.pts || []))) }
  }).filter(x => x.meter > 0)
  return {
    aggregaten: aggs.length, kva, beschikbaar, gevraagd, verbruikers: verbruikers.length,
    belasting: beschikbaar > 0 ? gevraagd / beschikbaar : null,
    ampere: aggAmpere(kva), perType, perKva, kabels,
    // richtwaarde: 0,3 liter diesel per opgewekte kWh
    dieselPerUur: aggs.length ? gevraagd * 0.3 : 0,
  }
}

// Wat je bij de getelde materialen ook nodig hebt
export function toebehoren(doc: Doc): { label: string; aantal: string; bij: string }[] {
  const objs = doc.objs.filter(o => !o.verborgen && o.kind === 'hek')
  const dicht = (o: Obj) => { const p = o.pts || []; return p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.05 }
  const uit: { label: string; aantal: string; bij: string }[] = []
  const hek = objs.filter(o => o.mat === 'bouwhek')
  if (hek.length) {
    const voeten = hek.reduce((s, o) => s + hekStuks(o) + (dicht(o) ? 0 : 1), 0), klemmen = hek.reduce((s, o) => s + hekStuks(o) - (dicht(o) ? 0 : 1), 0)
    uit.push({ label: 'Hekvoeten (betonvoet)', aantal: `${voeten}×`, bij: 'Bouwhek' }, { label: 'Hekklemmen', aantal: `${Math.max(0, klemmen)}×`, bij: 'Bouwhek' })
  }
  for (const key of ['rijplaat', 'looppad']) {
    const m = MATERIAAL[key], l = objs.filter(o => o.mat === key)
    if (l.length && m) uit.push({ label: `${m.label}: oppervlak`, aantal: `${Math.round(l.reduce((s, o) => s + hekStuks(o), 0) * (m.stuk || 1) * (m.breedte || 1))} m²`, bij: m.label })
  }
  return uit
}
