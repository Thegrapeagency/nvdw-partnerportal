// Gemeentecheck: loopt de tekening na op wat gemeentes en veiligheidsregio's
// vragen bij een evenementenvergunning. Twee soorten regels:
// - vuistregels (toiletten, EHBO, bar, dichtheid): per tekening aan te passen
//   via doc.normen;
// - het Bbgbop (Besluit brandveilig gebruik en basishulpverlening overige
//   plaatsen, BWBR0040068): vaste maten, zie BB. Artikelnummers staan in de
//   uitleg. De gemeente heeft altijd het laatste woord.
import type { Doc, Obj, PartnerRij } from './types'
import { STANDAARD_NORMEN } from './types'
import { MATERIAAL, stijlVan } from './materialen'
import { stroomBalans, spanningsval, kabelType, isAggregaat } from './techniek'
import type { Pt } from './types'
import { hoeken, bbox, overlapt, lengte, oppervlak, afstandSegPoly, afstandTotLijn, puntInPoly, middenVan, fmt, r2 } from './geo'

export type Check = { id: string; status: 'ok' | 'actie' | 'tip'; titel: string; uitleg: string; ids?: string[]; naar?: 'gegevens' | 'locatie' | 'materialen' | 'normen' }
export const OMHULLEND = new Set(['pagode', 'aluhal', 'easyup', 'stretch', 'stertent', 'tipi', 'spiegeltent', 'tent3', 'tent3x6', 'tent5', 'tent6x12', 'tent10x20', 'stretchtent', 'terras', 'verzamel', 'podium', 'backstage', 'parkeren', 'fietsen', 'tribune', 'opstelplaats'])

// Bbgbop: vaste maten uit het besluit (niet per tekening aan te passen)
const BB = { loop: 60, gangpad: 1.1, doorgangMin: 0.5, frituurGebouw: 5, tentAfstand: 5, compartiment: 2000, tweeUitgangen: 225, uitgangAfstand: 5, opstelAfstand: 40, routeBreedte: 4.5, bakAfstand: 2, m2pp: 0.25 }
// Doorstroomcapaciteit per meter vrije breedte (art. 3.35): open doorgang 135, enkele deur 110,
// dubbele deur 90. Zonder opgave rekenen we met de norm van de tekening (standaard 90).
export const DEUR = { open: 135, enkel: 110, dubbel: 90 } as const
export const perMeter = (o: Obj, norm: number) => (o.deur && DEUR[o.deur]) || norm
export const uitgangCap = (o: Obj, norm: number) => Math.max(o.w, o.h) * perMeter(o, norm)
// Vloeroppervlak per persoon in een besloten ruimte (art. 5.17)
export const m2pp = (o: Obj) => o.zit === 'vast' ? 0.3 : o.zit === 'los' ? 0.5 : 0.25
const GANGPAD = new Set(['marktkraam', 'bakkraam', 'bar', 'glasbar', 'podium', 'kassa', 'munten', 'buffet', 'koeling', 'garderobe', 'tribune', 'foh', 'dj'])
export const isTent = (o: Obj) => o.kind === 'materiaal' && (!!MATERIAAL[o.mat || '']?.tent || (o.mat || '').includes('tent'))
const polyAfstand = (a: Pt[], b: Pt[]) => overlapt(a, b) ? 0 : Math.min(...a.map((p, i) => afstandSegPoly(p, a[(i + 1) % a.length], b)))
const puntAfstand = (p: Pt, poly: Pt[]) => puntInPoly(p, poly) ? 0 : Math.min(...poly.map((q, i) => afstandTotLijn(p, q, poly[(i + 1) % poly.length])))

// Uitgangen die tegen elkaar aan liggen (bijvoorbeeld twee bouwhekken van 3,5 m naast elkaar)
// tellen als één uitgang met de breedtes opgeteld.
export function uitgangGroepen(uitg: Obj[]): Obj[][] {
  const g = uitg.map((_, i) => i)
  const w = (i: number): number => g[i] === i ? i : (g[i] = w(g[i]))
  for (let i = 0; i < uitg.length; i++) for (let j = i + 1; j < uitg.length; j++) if (polyAfstand(hoeken(uitg[i]), hoeken(uitg[j])) < 0.5) g[w(i)] = w(j)
  const uit: Record<number, Obj[]> = {}
  uitg.forEach((o, i) => { (uit[w(i)] ||= []).push(o) })
  return Object.values(uit)
}
const breedteVan = (os: Obj[]) => os.reduce((s, o) => s + Math.max(o.w, o.h), 0)
const groepenUitElkaar = (gs: Obj[][]) => gs.some((a, i) => gs.slice(i + 1).some(b => a.some(x => b.some(y => polyAfstand(hoeken(x), hoeken(y)) >= BB.uitgangAfstand))))

// Het terrein: het vlak binnen de bouwhekken. Losse heklijnen worden aan elkaar geregen;
// openingen (waar de uitgangen zitten) tot 20 m worden overbrugd, zolang de hekken zelf
// minstens 70% van de omtrek vormen. Binnen het terrein gaat af wat geen publieksruimte is:
// bars, kramen, podium, toiletten, aggregaten en delen die met een eigen hekkenring zijn afgezet.
const GAT = 20
const polyOpp = (p: Pt[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1 } return Math.abs(a / 2) }
const dd = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
const NIET_PUBLIEK = new Set(['podium', 'backstage', 'parkeren', 'fietsen', 'opstelplaats'])
export type Terrein = { poly: Pt[]; bruto: number; aftrek: number; netto: number; afgezet: number }
export function terrein(doc: Doc): Terrein | null {
  const objs = doc.objs.filter(o => !o.verborgen)
  const lijnen = objs.filter(o => o.kind === 'hek' && o.mat === 'bouwhek' && (o.pts || []).length >= 2).map(o => o.pts!.slice())
  const ringen: Pt[][] = []
  let open = lijnen.filter(l => { if (l.length >= 3 && dd(l[0], l[l.length - 1]) < 0.5) { ringen.push(l); return false } return true })
  while (open.length) {
    open.sort((a, b) => lengte(b) - lengte(a))
    let keten = open.shift()!, gaten = 0
    for (let kant = 0; kant < 2; kant++) {
      for (;;) {
        const eind = keten[keten.length - 1]; let beste = -1, bd = GAT, om = false
        open.forEach((l, i) => { const d1 = dd(eind, l[0]), d2 = dd(eind, l[l.length - 1]); if (d1 < bd) { bd = d1; beste = i; om = false } if (d2 < bd) { bd = d2; beste = i; om = true } })
        if (beste < 0 || bd > dd(eind, keten[0]) && keten.length >= 3 && dd(eind, keten[0]) < GAT) break
        const l = open.splice(beste, 1)[0]; gaten += bd; keten = keten.concat(om ? l.reverse() : l)
      }
      keten.reverse()
    }
    const sluit = dd(keten[0], keten[keten.length - 1])
    if (keten.length >= 3 && sluit <= GAT && gaten + sluit <= 0.3 * (lengte(keten) + sluit)) ringen.push(keten)
  }
  if (!ringen.length) return null
  ringen.sort((a, b) => polyOpp(b) - polyOpp(a))
  const poly = ringen[0], bruto = polyOpp(poly)
  if (bruto < 25) return null
  const zwaartepunt = (p: Pt[]): Pt => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]
  const binnenringen = ringen.slice(1).filter(r => puntInPoly(zwaartepunt(r), poly))
  const afgezet = binnenringen.reduce((s, r) => s + polyOpp(r), 0)
  const telt = (o: Obj) => puntInPoly(middenVan(o), poly) && !binnenringen.some(r => puntInPoly(middenVan(o), r))
  const vlakken = objs.filter(o => o.kind === 'materiaal' && NIET_PUBLIEK.has(o.mat || '') && telt(o))
  const los = objs.filter(o => (o.kind === 'partner' || (o.kind === 'materiaal' && !OMHULLEND.has(o.mat || '') && !isTent(o) && !MATERIAAL[o.mat || '']?.uitgang && stijlVan(MATERIAAL[o.mat || '']).s !== 'bord'))
    && telt(o) && !vlakken.some(v => puntInPoly(middenVan(o), hoeken(v))))
  const aftrek = afgezet + [...vlakken, ...los].reduce((s, o) => s + oppervlak(o), 0)
  return { poly, bruto, aftrek, afgezet, netto: Math.max(0, bruto - aftrek) }
}
// Publieksruimte: het terrein binnen de hekken, plus aangevinkte vlakken die daarbuiten liggen.
// Zonder gesloten hekkenlijn tellen alleen de aangevinkte vlakken en tenten.
export function publieksruimte(doc: Doc, dichtheid: number) {
  const t = terrein(doc)
  const zones = doc.objs.filter(o => !o.verborgen && o.publiek && !(t && puntInPoly(middenVan(o), t.poly)))
  const m2 = (t ? t.netto : 0) + zones.reduce((s, o) => s + oppervlak(o), 0)
  const max = Math.floor((t ? t.netto * dichtheid : 0) + zones.reduce((s, o) => s + oppervlak(o) * (o.dichtheid || dichtheid), 0))
  return { terrein: t, zones, m2, max, leeg: !t && !zones.length }
}

// De kengetallen bovenin: wat heb je, en wat heb je nodig bij dit aantal bezoekers
export type Kengetallen = { bez: number; capaciteit: number | null; uitgangM: number; uitgangNodig: number; uitgangCap: number; uitgangen: number; ontruimTijd: number | null; publiekM2: number; terrein: Terrein | null; wc: number; wcNodig: number; barM: number; barNodig: number; ehbo: boolean; hulpverleners: number }
export function kengetallen(doc: Doc, partnerById: Record<string, PartnerRij>): Kengetallen {
  const n = { ...STANDAARD_NORMEN, ...(doc.normen || {}) }
  const bez = doc.meta?.bezoekers || 0
  const objs = doc.objs.filter(o => !o.verborgen), mats = objs.filter(o => o.kind === 'materiaal')
  const pr = publieksruimte(doc, n.dichtheid)
  const uitg = mats.filter(o => MATERIAAL[o.mat || '']?.uitgang)
  // bar: de lange zijde van elke bar, plus deelnemers die een bar zijn (alles behalve food)
  const barM = mats.filter(o => o.mat === 'bar').reduce((s, o) => s + Math.max(o.w, o.h), 0)
    + objs.filter(o => o.kind === 'partner' && !['food', 'los', 'stand', 'restaurant'].includes(partnerById[o.partnerId || '']?.type || 'los')).reduce((s, o) => s + Math.max(o.w, o.h), 0)
  const uitM = uitg.reduce((s, o) => s + Math.max(o.w, o.h), 0), uitCap = uitg.reduce((s, o) => s + uitgangCap(o, n.uitgangPm), 0)
  return {
    bez,
    capaciteit: pr.leeg ? null : pr.max, publiekM2: pr.m2, terrein: pr.terrein,
    uitgangen: uitgangGroepen(uitg).length, uitgangM: uitM, uitgangCap: Math.floor(uitCap), uitgangNodig: bez / ((uitM > 0 ? uitCap / uitM : n.uitgangPm) * n.ontruimMin),
    ontruimTijd: bez && uitCap > 0 ? bez / uitCap : null,
    wc: mats.reduce((s, o) => s + (MATERIAAL[o.mat || '']?.wc || 0), 0), wcNodig: bez ? Math.max(2, Math.ceil(bez / n.toiletPer)) : 0,
    barM, barNodig: bez / n.barPer,
    ehbo: mats.some(o => o.mat === 'ehbo'), hulpverleners: bez ? Math.max(2, Math.ceil(bez / n.ehboPer)) : 0,
  }
}

export function controleer(doc: Doc, partnerById: Record<string, PartnerRij>): Check[] {
  const n = { ...STANDAARD_NORMEN, ...(doc.normen || {}) }
  const m = doc.meta || {}
  const objs = doc.objs.filter(o => !o.verborgen)
  const mats = objs.filter(o => o.kind === 'materiaal')
  const van = (...keys: string[]) => mats.filter(o => keys.includes(o.mat || ''))
  const bez = m.bezoekers || 0
  const uit: Check[] = []
  const nl = (v: number) => r2(v).toLocaleString('nl-NL')

  // 1. gegevens voor het titelblok
  const mist = [!m.evenement && 'naam evenement', !m.locatie && 'locatie', !m.datum && 'datum', !bez && 'aantal bezoekers'].filter(Boolean)
  uit.push(mist.length
    ? { id: 'gegevens', status: 'actie', titel: 'Gegevens van het evenement', uitleg: `Nog invullen: ${mist.join(', ')}. Dit komt in het titelblok en het aantal bezoekers bepaalt de rest van de check.`, naar: 'gegevens' }
    : { id: 'gegevens', status: 'ok', titel: 'Gegevens van het evenement', uitleg: `${m.evenement}, ${m.locatie}, ${nl(bez)} bezoekers tegelijk.`, naar: 'gegevens' })

  // 2. ondergrond op schaal + noordpijl
  if (doc.kaart) uit.push({ id: 'schaal', status: 'ok', titel: 'Ondergrond op schaal, noord boven', uitleg: 'De kaart van PDOK staat vanzelf op schaal. De noordpijl komt automatisch op het tekenblad.', naar: 'locatie' })
  else if (doc.bg) {
    uit.push(doc.bg.opSchaal
      ? { id: 'schaal', status: 'ok', titel: 'Plattegrond op schaal gezet', uitleg: 'Je hebt de geüploade plattegrond gekalibreerd op een bekende maat.', naar: 'locatie' }
      : { id: 'schaal', status: 'actie', titel: 'Plattegrond nog niet op schaal', uitleg: 'Trek een lijn over een maat die je kent, anders kloppen de afmetingen niet.', naar: 'locatie' })
    uit.push(m.noordHoek == null
      ? { id: 'noord', status: 'actie', titel: 'Noordrichting ontbreekt', uitleg: 'Gemeentes vragen een noordpijl. Geef aan waar het noorden is, of gebruik de kaart van PDOK.', naar: 'locatie' }
      : { id: 'noord', status: 'ok', titel: 'Noordpijl', uitleg: 'Komt automatisch op het tekenblad.', naar: 'locatie' })
  } else uit.push({ id: 'schaal', status: 'actie', titel: 'Nog geen ondergrond', uitleg: 'Zoek het adres op voor een luchtfoto of kaart op schaal, of upload de plattegrond van de locatie.', naar: 'locatie' })

  // 3. calamiteitenroute
  const routes = objs.filter(o => o.kind === 'hek' && o.mat === 'calamiteitenroute')
  if (!routes.length) uit.push({ id: 'calroute', status: 'actie', titel: 'Calamiteitenroute ontbreekt', uitleg: `Teken de route voor brandweer en ambulance. Die moet minimaal ${nl(n.calBreedte)} m breed en 4,2 m hoog vrij blijven.`, naar: 'materialen' })
  else {
    const smal = routes.filter(r => (r.dik ?? MATERIAAL.calamiteitenroute.breedte!) < n.calBreedte - 1e-6)
    const blokkers = new Set<string>()
    for (const r of routes) {
      const half = (r.dik ?? MATERIAAL.calamiteitenroute.breedte!) / 2
      for (const o of objs) {
        if (!(o.kind === 'partner' || o.kind === 'materiaal' || (o.kind === 'hek' && MATERIAAL[o.mat || '']?.soort === 'lijn'))) continue
        if (o.kind === 'materiaal' && (OMHULLEND.has(o.mat || '') || MATERIAAL[o.mat || '']?.uitgang || stijlVan(MATERIAAL[o.mat || '']).s === 'bord')) continue
        const poly = hoeken(o), pts = r.pts || []
        for (let i = 1; i < pts.length; i++) {
          const d = o.kind === 'hek'
            ? Math.min(...poly.slice(1).map((p, j) => afstandSegPoly(pts[i - 1], pts[i], [poly[j], p, p])))
            : afstandSegPoly(pts[i - 1], pts[i], poly)
          if (d < half - 0.01) { blokkers.add(o.id); break }
        }
      }
    }
    if (smal.length) uit.push({ id: 'calroute', status: 'actie', titel: 'Calamiteitenroute te smal', uitleg: `De route is smaller dan ${nl(n.calBreedte)} m.`, ids: smal.map(o => o.id) })
    else if (blokkers.size) uit.push({ id: 'calroute', status: 'actie', titel: `${blokkers.size} ${blokkers.size === 1 ? 'object staat' : 'objecten staan'} in de calamiteitenroute`, uitleg: 'Klik om ze te zien en schuif ze uit de rode band. Een hekpoort mag wel in de route staan.', ids: [...blokkers] })
    else if (routes.some(r => (r.dik ?? MATERIAAL.calamiteitenroute.breedte!) < BB.routeBreedte - 1e-6)) uit.push({ id: 'calroute', status: 'tip', titel: 'Calamiteitenroute vrij, wel smaller dan 4,5 m', uitleg: `Niets in de weg. Het Bbgbop (art. 4.25) vraagt 4,5 m breed waarvan 3,25 m verhard en 4,2 m vrije hoogte, tenzij de gemeente iets anders bepaalt. Veel gemeentes rekenen met 3,5 m. Vraag na wat bij jou geldt.`, ids: routes.map(o => o.id) })
    else uit.push({ id: 'calroute', status: 'ok', titel: 'Calamiteitenroute vrij', uitleg: `${fmt(routes.reduce((s, r) => s + lengte(r.pts || []), 0))} route, ${nl(n.calBreedte)} m breed en niets in de weg.`, ids: routes.map(o => o.id) })
  }

  // 4. (nood)uitgangen
  const uitg = mats.filter(o => MATERIAAL[o.mat || '']?.uitgang)
  const breedte = uitg.reduce((s, o) => s + Math.max(o.w, o.h), 0)
  const cap = Math.floor(uitg.reduce((s, o) => s + uitgangCap(o, n.uitgangPm), 0))
  const gem = breedte > 0 ? cap / breedte : n.uitgangPm
  const onbekend = uitg.filter(o => !o.deur).length
  const soort = onbekend ? ` Bij ${onbekend === uitg.length ? 'alle uitgangen' : onbekend + ' van de uitgangen'} is de soort doorgang niet opgegeven: daar reken ik met ${n.uitgangPm} per meter. Een open doorgang telt voor 135, een enkele deur voor 110 en een dubbele deur voor 90 personen per meter (Bbgbop art. 3.35).` : ' Gerekend per soort doorgang: open 135, enkele deur 110, dubbele deur 90 personen per meter (Bbgbop art. 3.35).'
  const ug = uitgangGroepen(uitg), nu = ug.length
  const teSmal = ug.filter(g => breedteVan(g) < BB.doorgangMin).flat()
  const geenBrede = nu > 0 && !ug.some(g => breedteVan(g) >= n.uitgangMin - 1e-6)
  const tijd = bez && cap > 0 ? bez / cap : 0, minTxt = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',') + (Math.round(v * 10) === 10 ? ' minuut' : ' minuten')
  const leegTxt = tijd ? ` Bij deze breedte is het terrein in ${minTxt(tijd)} leeg.` : ''
  const samengevoegd = nu < uitg.length ? ' Uitgangen die tegen elkaar aan liggen tel ik als één uitgang.' : ''
  if (nu < 2) uit.push({ id: 'uitgang', status: 'actie', titel: 'Minimaal twee uitgangen', uitleg: 'Teken de ingang en de nooduitgangen in. Er horen er minstens twee te zijn, bij voorkeur tegenover elkaar.' + samengevoegd, naar: 'materialen', ids: uitg.map(o => o.id) })
  else if (teSmal.length) uit.push({ id: 'uitgang', status: 'actie', titel: 'Uitgang te smal', uitleg: `Elke doorgang in een vluchtroute is minstens ${nl(BB.doorgangMin)} m breed (Bbgbop art. 3.34).`, ids: teSmal.map(o => o.id) })
  else if (geenBrede) uit.push({ id: 'uitgang', status: 'actie', titel: 'Geen uitgang van 0,85 m of breder', uitleg: `Minstens één doorgang in de vluchtroute is ${nl(n.uitgangMin)} m breed of meer, de rest minstens ${nl(BB.doorgangMin)} m (Bbgbop art. 3.34).`, ids: uitg.map(o => o.id) })
  else if (bez && cap * n.ontruimMin < bez) uit.push({ id: 'uitgang', status: 'actie', titel: 'Te weinig uitgangsbreedte', uitleg: `${nu} uitgangen, samen ${fmt(breedte)}: daar kunnen ${nl(cap)} personen per minuut doorheen. Je verwacht er ${nl(bez)}.${leegTxt} De norm van deze tekening is ${minTxt(n.ontruimMin)}: daarvoor heb je nog ${fmt((bez / n.ontruimMin - cap) / gem)} extra nodig. Op een open terrein rekent de gemeente vaak met een langere tijd dan in een gebouw of tent; spreek die af en pas hem aan bij de normen.${soort}`, ids: uitg.map(o => o.id) })
  else if (bez > BB.tweeUitgangen && !groepenUitElkaar(ug)) uit.push({ id: 'uitgang', status: 'actie', titel: 'Uitgangen liggen te dicht bij elkaar', uitleg: `Boven ${BB.tweeUitgangen} personen horen er twee uitgangen te zijn die minstens ${BB.uitgangAfstand} m uit elkaar liggen (Bbgbop art. 3.33).`, ids: uitg.map(o => o.id) })
  else uit.push({ id: 'uitgang', status: bez ? 'ok' : 'tip', titel: `${nu} uitgangen, samen ${fmt(breedte)}`, uitleg: bez ? `Daar kunnen ${nl(cap)} personen per minuut doorheen.${leegTxt} De breedtes staan bij elke uitgang op de tekening.${samengevoegd}${soort}` : 'Vul het aantal bezoekers in, dan reken ik de capaciteit na.', ids: uitg.map(o => o.id) })

  // 4b. vrij vlak voor elke uitgang: aan beide kanten zo diep als de uitgang breed is (art. 5.18 lid 2)
  const vast = (o: Obj) => (o.kind === 'partner' || (o.kind === 'materiaal' && !OMHULLEND.has(o.mat || '') && !MATERIAAL[o.mat || '']?.uitgang && stijlVan(MATERIAAL[o.mat || '']).s !== 'bord' && !isTent(o)))
  const ervoor = new Set<string>()
  for (const u of uitg) {
    const lang = u.w >= u.h, b = Math.max(u.w, u.h), d = Math.min(u.w, u.h), cx = u.x + u.w / 2, cy = u.y + u.h / 2
    const vlak = hoeken({ ...u, x: cx - (lang ? b : 2 * b + d) / 2, y: cy - (lang ? 2 * b + d : b) / 2, w: lang ? b : 2 * b + d, h: lang ? 2 * b + d : b })
    for (const o of objs) if (vast(o) && overlapt(vlak, hoeken(o))) { ervoor.add(o.id); ervoor.add(u.id) }
  }
  if (ervoor.size) uit.push({ id: 'uitgangvrij', status: 'actie', titel: 'Er staat iets vlak voor een uitgang', uitleg: 'Voor een uitgang blijft een vlak vrij dat even lang en breed is als de uitgang zelf (Bbgbop art. 5.18). Klik om te zien wat in de weg staat.', ids: [...ervoor] })

  // 4c. gangpaden tussen stands, kramen en podia: minstens 1,1 m (art. 5.18 lid 1)
  const inricht = objs.filter(o => o.kind === 'partner' || (o.kind === 'materiaal' && GANGPAD.has(o.mat || '')))
  const smalPad = new Set<string>()
  for (let i = 0; i < inricht.length; i++) for (let j = i + 1; j < inricht.length; j++) {
    const d = polyAfstand(hoeken(inricht[i]), hoeken(inricht[j]))
    if (d > 0.1 && d < BB.gangpad - 1e-6) { smalPad.add(inricht[i].id); smalPad.add(inricht[j].id) }
  }
  if (smalPad.size) uit.push({ id: 'gangpad', status: 'tip', titel: `Smalle doorgang tussen ${smalPad.size} stands of kramen`, uitleg: `Een gangpad tussen stands, kramen en podia is minstens ${nl(BB.gangpad)} m breed (Bbgbop art. 5.18). Loopt er publiek tussendoor, zet ze dan verder uit elkaar. Is het geen looppad, sluit ze dan op elkaar aan.`, ids: [...smalPad] })
  else if (inricht.length > 1) uit.push({ id: 'gangpad', status: 'ok', titel: 'Gangpaden tussen stands en kramen', uitleg: `Nergens een doorgang smaller dan ${nl(BB.gangpad)} m (Bbgbop art. 5.18).` })

  // 5. capaciteit publieksruimte
  const pr = publieksruimte(doc, n.dichtheid), dTxt = String(n.dichtheid).replace('.', ',')
  if (pr.leeg) uit.push({ id: 'capaciteit', status: 'tip', titel: 'Publieksruimte aangeven', uitleg: 'Zet de bouwhekken rond het terrein: alles binnen de hekkenlijn telt dan als publieksruimte, min wat er aan bars, kramen en podia op staat. Zonder hekken kun je met de pen een vlak tekenen en Publieksruimte aanvinken.' })
  else {
    const t = pr.terrein, ids = pr.zones.map(o => o.id)
    const hoe = t
      ? `Terrein binnen de bouwhekken ${nl(Math.round(t.bruto))} m². Daar gaat ${nl(Math.round(t.aftrek))} m² af voor bars, kramen, podia, toiletten en afgezette delen. Tenten tellen mee als publieksruimte.${pr.zones.length ? ` Aangevinkte vlakken buiten de hekken zijn erbij opgeteld.` : ''} Gerekend met ${dTxt} personen per m².`
      : `De aangevinkte vlakken en tenten samen. Zet je de bouwhekken rond het terrein, dan reken ik met alles binnen de hekkenlijn.`
    uit.push(bez && pr.max < bez
      ? { id: 'capaciteit', status: 'actie', titel: 'Publieksruimte te klein', uitleg: `${nl(Math.round(pr.m2))} m² publieksruimte is goed voor ${nl(pr.max)} personen. Je verwacht er ${nl(bez)}. ${hoe}`, ids }
      : { id: 'capaciteit', status: 'ok', titel: `Publieksruimte ${nl(Math.round(pr.m2))} m²`, uitleg: `Goed voor maximaal ${nl(pr.max)} personen${bez ? `. Bij ${nl(bez)} bezoekers is dat ${String(Math.round(bez / pr.m2 * 100) / 100).replace('.', ',')} per m²` : ''}. ${hoe}`, ids })
  }

  // 6. toiletten
  const wcs = mats.reduce((s, o) => s + (MATERIAAL[o.mat || '']?.wc || 0), 0)
  const nodig = bez ? Math.max(2, Math.ceil(bez / n.toiletPer)) : 2
  const miva = van('mivatoilet').length
  if (wcs < nodig) uit.push({ id: 'toilet', status: 'actie', titel: `Toiletten: ${wcs} van ${nodig}`, uitleg: `Vuistregel van de GHOR: één toilet per ${n.toiletPer} bezoekers tegelijk, minimaal twee. Een toiletwagen telt hier voor 8, een urinoir voor 4.`, naar: 'materialen', ids: mats.filter(o => MATERIAAL[o.mat || '']?.wc).map(o => o.id) })
  else if (!miva) uit.push({ id: 'toilet', status: 'tip', titel: `Toiletten: ${wcs} (${nodig} nodig)`, uitleg: 'Aantal is in orde. Er staat nog geen toilet voor mindervaliden op de tekening.', naar: 'materialen' })
  else uit.push({ id: 'toilet', status: 'ok', titel: `Toiletten: ${wcs} (${nodig} nodig)`, uitleg: 'Inclusief toilet voor mindervaliden.' })

  // 6b. bar
  const kg = kengetallen(doc, partnerById)
  if (bez && kg.barM > 0) uit.push(kg.barM + 1e-6 < kg.barNodig
    ? { id: 'bar', status: 'tip', titel: `Bar: ${fmt(kg.barM)} van ${fmt(kg.barNodig)}`, uitleg: `Vuistregel: één strekkende meter bar per ${n.barPer} bezoekers. Te weinig bar geeft rijen. Dit is geen eis van de gemeente.` }
    : { id: 'bar', status: 'ok', titel: `Bar: ${fmt(kg.barM)} strekkende meter`, uitleg: `Genoeg voor ${nl(Math.floor(kg.barM * n.barPer))} bezoekers bij één meter per ${n.barPer}.` })

  // 6c. stroom: gevraagd vermogen tegenover de aggregaten
  const sb = stroomBalans(doc), kw = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
  if (sb.verbruikers) {
    const ids = objs.filter(isAggregaat).map(o => o.id)
    if (!sb.aggregaten) uit.push({ id: 'stroom', status: 'tip', titel: `Stroom: ${kw(sb.gevraagd)} kW gevraagd, geen aggregaat`, uitleg: 'Er staan aansluitingen op de tekening maar geen aggregaat. Komt de stroom van een vaste aansluiting, zet dan een verdeelkast op de tekening en noem het in het veiligheidsplan.', naar: 'materialen' })
    else if (sb.gevraagd > sb.beschikbaar + 1e-6) uit.push({ id: 'stroom', status: 'actie', titel: `Stroom: ${kw(sb.gevraagd)} kW gevraagd, ${kw(sb.beschikbaar)} kW opgesteld`, uitleg: `De aggregaten leveren samen ${sb.kva} kVA, bij cos phi 0,8 is dat ${kw(sb.beschikbaar)} kW. Kies een zwaarder aggregaat of zet er een bij.`, ids })
    else if ((sb.belasting || 0) > 0.8) uit.push({ id: 'stroom', status: 'tip', titel: `Stroom: aggregaat op ${Math.round((sb.belasting || 0) * 100)}% belast`, uitleg: `${kw(sb.gevraagd)} kW van ${kw(sb.beschikbaar)} kW. Verhuurders adviseren hooguit 80% continu, zodat er ruimte is voor aanloopstromen.`, ids })
    else uit.push({ id: 'stroom', status: 'ok', titel: `Stroom: ${kw(sb.gevraagd)} kW van ${kw(sb.beschikbaar)} kW`, uitleg: `${sb.kva} kVA opgesteld, belasting ${Math.round((sb.belasting || 0) * 100)}%.` })
  }
  const zwak = objs.filter(o => o.kind === 'hek' && o.mat === 'stroomkabel' && spanningsval(kabelType(o), lengte(o.pts || [])) > 5)
  if (zwak.length) uit.push({ id: 'kabel', status: 'tip', titel: `${zwak.length} ${zwak.length === 1 ? 'stroomkabel' : 'stroomkabels'} met meer dan 5% spanningsval`, uitleg: 'Bij vollast zakt de spanning over deze lengte te ver. Kies een zwaardere kabel of zet het aggregaat dichterbij.', ids: zwak.map(o => o.id) })

  // 7. EHBO
  const ehbo = van('ehbo')
  uit.push(ehbo.length
    ? { id: 'ehbo', status: 'ok', titel: 'EHBO-post ingetekend', uitleg: bez ? `Richtlijn: ${Math.max(2, Math.ceil(bez / n.ehboPer))} hulpverleners bij ${nl(bez)} bezoekers.` : 'Staat op de tekening.', ids: ehbo.map(o => o.id) }
    : { id: 'ehbo', status: bez >= 1000 ? 'actie' : 'tip', titel: 'EHBO-post ontbreekt', uitleg: 'Richtlijn: één hulpverlener per 1.000 bezoekers tegelijk, minimaal twee. Teken de post in op een plek die een ambulance kan bereiken.', naar: 'materialen' })

  // 8. blusmiddelen bij brandrisico
  const blussers = van('blusser', 'haspel').map(middenVan)
  const risico = objs.filter(o => (o.kind === 'materiaal' && MATERIAAL[o.mat || '']?.brand) || (o.kind === 'partner' && partnerById[o.partnerId || '']?.type === 'food'))
  const zonder = risico.filter(o => { const [x, y] = middenVan(o); const straal = Math.max(o.w, o.h) / 2 + n.blusAfstand; return !blussers.some(b => Math.hypot(b[0] - x, b[1] - y) <= straal) })
  if (zonder.length) uit.push({ id: 'blusser', status: 'actie', titel: `${zonder.length}× geen blusser in de buurt`, uitleg: `Bij foodtrucks, bak- en braadkramen, aggregaten en gasflessen hoort een blusser binnen ${nl(n.blusAfstand)} m. Klik om te zien waar er een mist.`, ids: zonder.map(o => o.id) })
  else if (risico.length) uit.push({ id: 'blusser', status: 'ok', titel: 'Blusmiddelen bij elk brandrisico', uitleg: `${risico.length} objecten met brandrisico, overal een blusser binnen ${nl(n.blusAfstand)} m.` })
  else if (!blussers.length) uit.push({ id: 'blusser', status: 'tip', titel: 'Blusmiddelen intekenen', uitleg: 'Teken in waar brandblussers staan. De brandweer wil ze op de tekening zien.', naar: 'materialen' })

  // 9. overlap
  const blokken = objs.filter(o => (o.kind === 'partner' || o.kind === 'materiaal') && !OMHULLEND.has(o.mat || '') && !(o.kind === 'materiaal' && stijlVan(MATERIAAL[o.mat || '']).s === 'bord'))
  const ov = new Set<string>()
  for (let i = 0; i < blokken.length; i++) for (let j = i + 1; j < blokken.length; j++) if (overlapt(hoeken(blokken[i]), hoeken(blokken[j]))) { ov.add(blokken[i].id); ov.add(blokken[j].id) }
  if (ov.size) uit.push({ id: 'overlap', status: 'actie', titel: `${ov.size} objecten staan over elkaar`, uitleg: 'Twee dingen kunnen niet op dezelfde plek staan. Klik om ze te zien.', ids: [...ov] })

  // 10. tenten (Bbgbop)
  const tenten = mats.filter(isTent)
  const naamVan = (o: Obj) => o.label || `${MATERIAAL[o.mat || '']?.label || 'Tent'} ${nl(o.w)}×${nl(o.h)}`
  const groot = tenten.filter(o => oppervlak(o) > 25)
  if (groot.length) uit.push({ id: 'tent', status: 'tip', titel: `${groot.length} ${groot.length === 1 ? 'tent' : 'tenten'} groter dan 25 m²`, uitleg: 'Stuur het tentboek en het brandcertificaat van het doek mee. Is een tent bestemd voor meer dan 150 personen, dan vraagt het Bbgbop (art. 2.3) een losse plattegrond van die tent met de opstelling van tafels, stoelen en podium: maak daarvoor een kopie van deze tekening en exporteer alleen de tent op 1:100 of 1:200.', ids: groot.map(o => o.id) })

  // 10a. afstand tussen tenten: binnen 5 m tellen ze als één brandcompartiment
  if (tenten.length) {
    const groep = tenten.map((_, i) => i)
    const wortel = (i: number): number => groep[i] === i ? i : (groep[i] = wortel(groep[i]))
    for (let i = 0; i < tenten.length; i++) for (let j = i + 1; j < tenten.length; j++) if (polyAfstand(hoeken(tenten[i]), hoeken(tenten[j])) < BB.tentAfstand - 1e-6) groep[wortel(i)] = wortel(j)
    const clusters: Record<number, Obj[]> = {}
    tenten.forEach((t, i) => { (clusters[wortel(i)] ||= []).push(t) })
    const lijst = Object.values(clusters).map(os => ({ os, opp: os.reduce((s, o) => s + oppervlak(o), 0) }))
    const teGroot = lijst.filter(c => c.opp > BB.compartiment)
    const samen = lijst.filter(c => c.os.length > 1 && c.opp <= BB.compartiment && c.os.some(o => oppervlak(o) > 25))
    if (teGroot.length) uit.push(teGroot[0].os.length === 1
      ? { id: 'tentafstand', status: 'actie', titel: 'Tent groter dan 2.000 m²', uitleg: `Een tent is één brandcompartiment en dat mag hooguit ${nl(BB.compartiment)} m² zijn (Bbgbop art. 3.23). Deze is ${nl(Math.round(teGroot[0].opp))} m². Groter mag alleen bij een lage vuurbelasting: stem dat af met de brandweer.`, ids: teGroot.flatMap(c => c.os.map(o => o.id)) }
      : { id: 'tentafstand', status: 'actie', titel: 'Tenten samen groter dan 2.000 m²', uitleg: `Tenten die dichter dan ${BB.tentAfstand} m bij elkaar staan tellen als één brandcompartiment, en dat mag hooguit ${nl(BB.compartiment)} m² zijn (Bbgbop art. 3.23 en 3.25). Hier staat ${nl(Math.round(teGroot[0].opp))} m² bij elkaar. Zet er ${BB.tentAfstand} m tussen.`, ids: teGroot.flatMap(c => c.os.map(o => o.id)) })
    else if (samen.length) uit.push({ id: 'tentafstand', status: 'ok', titel: `${samen.reduce((s, c) => s + c.os.length, 0)} tenten staan binnen ${BB.tentAfstand} m van elkaar`, uitleg: `Ze tellen daardoor als één brandcompartiment (Bbgbop art. 3.25). De grootste groep is ${nl(Math.round(Math.max(...samen.map(c => c.opp))))} m², het maximum is ${nl(BB.compartiment)} m². Dat mag.`, ids: samen.flatMap(c => c.os.map(o => o.id)) })
    else if (groot.length > 1) uit.push({ id: 'tentafstand', status: 'ok', titel: `Tenten staan ${BB.tentAfstand} m of meer uit elkaar`, uitleg: 'Elke tent is een eigen brandcompartiment (Bbgbop art. 3.25).' })
  }

  // 10b. per tent: klopt hij met de opgegeven hoogste bezetting
  const leeg = groot.filter(o => !o.personen)
  if (leeg.length) uit.push({ id: 'tentbezetting', status: 'tip', titel: `Hoogste bezetting invullen bij ${leeg.length} ${leeg.length === 1 ? 'tent' : 'tenten'}`, uitleg: 'Klik een tent aan en vul in hoeveel personen er hooguit tegelijk in zijn. Dan reken ik de uitgangen na en zie je wat er volgens het Bbgbop in moet hangen.', ids: leeg.map(o => o.id) })
  for (const t of tenten.filter(o => (o.personen || 0) > 50)) {
    const P = t.personen!, A = oppervlak(t), poly = hoeken(t)
    const bij = (o: Obj, marge: number) => puntAfstand(middenVan(o), poly) <= marge
    const ex = uitg.filter(o => bij(o, 1.5)), br = ex.reduce((s, o) => s + Math.max(o.w, o.h), 0)
    const mist: string[] = []
    const pp = m2pp(t)
    if (P > Math.floor(A / pp)) mist.push(`te vol: op ${nl(Math.round(A))} m² mogen hooguit ${nl(Math.floor(A / pp))} personen ${t.zit ? 'zitten' : 'staan'} (${String(pp).replace('.', ',')} m² per persoon${t.zit === 'vast' ? ', stoelen gekoppeld' : t.zit === 'los' ? ', los meubilair' : ''}, art. 5.17)`)
    if (!ex.length) mist.push('geen uitgang ingetekend in de tentwand')
    else if (ex.reduce((s, o) => s + uitgangCap(o, n.uitgangPm), 0) < P) mist.push(`uitgangen samen ${fmt(br)}, goed voor ${nl(Math.floor(ex.reduce((s, o) => s + uitgangCap(o, n.uitgangPm), 0)))} personen (art. 3.35)`)
    if (ex.length) {
      // verste punt in de tent tot de dichtstbijzijnde uitgang, hemelsbreed
      const b = bbox(poly); let ver = 0
      for (let ix = 0; ix <= 12; ix++) for (let iy = 0; iy <= 12; iy++) {
        const p: Pt = [b.x1 + (b.x2 - b.x1) * ix / 12, b.y1 + (b.y2 - b.y1) * iy / 12]; if (!puntInPoly(p, poly)) continue
        ver = Math.max(ver, Math.min(...ex.map(o => { const c = middenVan(o); return Math.hypot(c[0] - p[0], c[1] - p[1]) })))
      }
      if (ver > BB.loop) mist.push(`loopafstand tot een uitgang is hemelsbreed ${fmt(ver)}, hooguit ${BB.loop} m (art. 3.32): zet er een uitgang bij`)
    }
    if (P > BB.tweeUitgangen && !groepenUitElkaar(uitgangGroepen(ex))) mist.push(`twee uitgangen die minstens ${BB.uitgangAfstand} m uit elkaar liggen (art. 3.33)`)
    if (!van('noodverlichting').some(o => bij(o, 1.5))) mist.push(P > 75 ? 'noodverlichting en vluchtrouteaanduiding (art. 4.3 en 4.15)' : 'vluchtrouteaanduiding boven de uitgangen (art. 4.15, vanaf 50 personen)')
    if (!van('blusser', 'haspel').some(o => bij(o, 2))) mist.push('blusmiddel (art. 4.20)')
    if (P > 150 && !van('brandweeringang').some(o => bij(o, 2))) mist.push('brandweeringang (art. 4.24)')
    uit.push(mist.length
      ? { id: 'tent-' + t.id, status: 'actie', titel: `${naamVan(t)}: ${mist.length} ${mist.length === 1 ? 'punt' : 'punten'} bij ${nl(P)} personen`, uitleg: 'Nog regelen: ' + mist.join('; ') + '.', ids: [t.id], naar: 'materialen' }
      : { id: 'tent-' + t.id, status: 'ok', titel: `${naamVan(t)}: in orde voor ${nl(P)} personen`, uitleg: `${uitgangGroepen(ex).length} ${uitgangGroepen(ex).length === 1 ? 'uitgang' : 'uitgangen'}, samen ${fmt(br)}${P > 75 ? ', noodverlichting' : ', vluchtrouteaanduiding'}, blusmiddel${P > 150 ? ' en brandweeringang' : ''} staan erop.${P > 150 ? ' Lever deze tent ook als losse plattegrond aan, met de opstelling van de inventaris.' : ''}`, ids: [t.id] })
  }

  // 10c. brandweer: ingang en opstelplaats
  const verblijf = tenten.filter(o => oppervlak(o) > 50)
  if (verblijf.length) {
    const opst = van('opstelplaats'), bi = van('brandweeringang')
    if (!opst.length || !bi.length) uit.push({ id: 'brandweer', status: 'tip', titel: !opst.length && !bi.length ? 'Brandweeringang en opstelplaats intekenen' : !opst.length ? 'Opstelplaats brandweer intekenen' : 'Brandweeringang aanwijzen', uitleg: `Bij een tent groter dan 50 m² wil de brandweer zien waar ze naar binnen gaat en waar het voertuig staat. De opstelplaats ligt op hooguit ${BB.opstelAfstand} m van de brandweeringang (Bbgbop art. 4.24 en 4.26). Beide staan bij Veiligheid.`, naar: 'materialen' })
    else {
      const ver = bi.filter(b => !opst.some(o => puntAfstand(middenVan(b), hoeken(o)) <= BB.opstelAfstand))
      uit.push(ver.length
        ? { id: 'brandweer', status: 'actie', titel: 'Opstelplaats brandweer te ver weg', uitleg: `De opstelplaats ligt op hooguit ${BB.opstelAfstand} m van de brandweeringang (Bbgbop art. 4.26).`, ids: [...ver, ...opst].map(o => o.id) }
        : { id: 'brandweer', status: 'ok', titel: 'Brandweeringang en opstelplaats', uitleg: `De opstelplaats ligt binnen ${BB.opstelAfstand} m van de brandweeringang.`, ids: [...bi, ...opst].map(o => o.id) })
    }
  }

  // 10d. bakkramen en foodtrucks: 2 m van een tent en van elkaar
  const bak = objs.filter(o => (o.kind === 'materiaal' && o.mat === 'bakkraam') || (o.kind === 'partner' && partnerById[o.partnerId || '']?.type === 'food'))
  const dicht = new Set<string>()
  bak.forEach((a, i) => {
    for (const b of [...bak.slice(i + 1), ...tenten]) if (polyAfstand(hoeken(a), hoeken(b)) < BB.bakAfstand - 1e-6) { dicht.add(a.id); dicht.add(b.id) }
  })
  if (dicht.size) uit.push({ id: 'bakafstand', status: 'tip', titel: 'Bak- of foodkramen staan binnen 2 m van een tent of van elkaar', uitleg: `Wordt er op gas gekookt of gefrituurd, dan hoort er ${BB.bakAfstand} m tussen te zitten, gemeten vanaf de buitenkant (Bbgbop art. 5.14). Elektrisch en zonder frituur mag dichterbij.`, ids: [...dicht] })
  if (bak.length) uit.push({ id: 'frituur', status: 'tip', titel: 'Frituren op gas: 5 m van een gebouw', uitleg: `Een bakkraam of foodtruck met gas staat minstens ${BB.bakAfstand} m van een gebouw, en ${BB.frituurGebouw} m als er gefrituurd wordt. Dat hoeft niet bij een automatische blusinstallatie of een gevel die 60 minuten brandwerend is (Bbgbop art. 5.14). Gebouwen staan niet in de tekening: meet dit zelf na met de maatlijn.`, ids: bak.map(o => o.id) })

  // 11. maatvoering
  const maten = objs.filter(o => o.kind === 'maat')
  uit.push(maten.length
    ? { id: 'maat', status: 'ok', titel: maten.length === 1 ? '1 maatlijn' : `${maten.length} maatlijnen`, uitleg: 'Doorgangen en afstanden staan met maat op de tekening.', ids: maten.map(o => o.id) }
    : { id: 'maat', status: 'tip', titel: 'Maten van doorgangen aangeven', uitleg: 'Zet met de maatlijn (D) de breedte van gangpaden en de afstand tussen tenten en kramen op de tekening. Daar kijkt de brandweer naar.' })

  return uit
}
