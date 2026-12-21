// Veiligheidsplan bij de tekening. Wat op de tekening staat (tenten,
// uitgangen, blusmiddelen, routes, toiletten) neemt het plan vanzelf over;
// de rest vul je in. Voor elk veld is er een voorstel dat je kunt overnemen
// en aanpassen. De antwoorden staan in doc.plan en gaan mee met de tekening.
// De indeling volgt wat gemeentes en veiligheidsregio's in een veiligheidsplan
// vragen. De gemeente heeft altijd het laatste woord.
import type { Doc, Obj, PartnerRij } from './types'
import { STANDAARD_NORMEN } from './types'
import { MATERIAAL } from './materialen'
import { lengte, oppervlak, fmt, r2 } from './geo'
import { isTent, kengetallen, uitgangGroepen, type Check } from './controle'
import { stroomBalans } from './techniek'

export type PlanWaarde = string | string[][]
export type Plan = Record<string, PlanWaarde>
export type Blok = { t: 'p'; tekst: string; kop?: string } | { t: 'tabel'; kop: string[]; rijen: string[][]; titel?: string; breedtes?: number[] } | { t: 'lijst'; items: string[]; kop?: string }

const nl = (v: number) => r2(v).toLocaleString('nl-NL')
const datumNl = (d?: string) => d ? new Date(d).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''

// ---- wat de tekening al weet ----
export type Feiten = ReturnType<typeof feitenVan>
export function feitenVan(doc: Doc, partnerById: Record<string, PartnerRij>, naamVan: (o: Obj) => string) {
  const n = { ...STANDAARD_NORMEN, ...(doc.normen || {}) }
  const m = doc.meta || {}
  const objs = doc.objs.filter(o => !o.verborgen)
  const mats = objs.filter(o => o.kind === 'materiaal')
  const aantal = (...keys: string[]) => mats.filter(o => keys.includes(o.mat || '')).length
  const meters = (...keys: string[]) => objs.filter(o => o.kind === 'hek' && keys.includes(o.mat || '')).reduce((s, o) => s + lengte(o.pts || []), 0)
  const kg = kengetallen(doc, partnerById)
  const tenten = mats.filter(isTent).map(o => ({ naam: o.label || MATERIAAL[o.mat || '']?.label || 'Tent', maat: MATERIAAL[o.mat || '']?.rond ? `rond ${nl(o.w)} m` : `${nl(o.w)} x ${nl(o.h)} m`, opp: oppervlak(o), personen: o.personen || 0 }))
  const uitgangen = uitgangGroepen(mats.filter(o => MATERIAAL[o.mat || '']?.uitgang)).map(g => ({ naam: (g[0].nr ? g[0].nr + ' ' : '') + naamVan(g[0]), breedte: g.reduce((s, o) => s + Math.max(o.w, o.h), 0) }))
  const routes = objs.filter(o => o.kind === 'hek' && o.mat === 'calamiteitenroute')
  const deelnemers = objs.filter(o => o.kind === 'partner')
  const food = deelnemers.filter(o => partnerById[o.partnerId || '']?.type === 'food').length + aantal('bakkraam')
  return {
    evenement: m.evenement || '', locatie: m.locatie || '', datum: datumNl(m.datum), organisator: m.organisator || '', versie: m.versie || '',
    bez: m.bezoekers || 0, normen: n, kg,
    publiekM2: kg.publiekM2, terrein: kg.terrein, ontruimTijd: kg.ontruimTijd,
    tenten, uitgangen, uitgangM: kg.uitgangM, uitgangCap: kg.uitgangCap,
    podia: aantal('podium'), tribunes: aantal('tribune'),
    route: { aantal: routes.length, lengte: routes.reduce((s, o) => s + lengte(o.pts || []), 0), breedte: routes.length ? Math.min(...routes.map(o => o.dik ?? MATERIAAL.calamiteitenroute.breedte ?? 0)) : 0 },
    brandweeringang: aantal('brandweeringang'), opstelplaats: aantal('opstelplaats'),
    blussers: aantal('blusser'), haspels: aantal('haspel'), brandkranen: aantal('brandkraan'),
    noodverlichting: aantal('noodverlichting'), verzamel: aantal('verzamel'),
    food, aggregaten: aantal('aggregaat', 'aggregaat_groot'), gas: aantal('gasflessen'), heaters: aantal('heater'),
    ehbo: aantal('ehbo'), aed: aantal('aed'), hulpverleners: kg.hulpverleners,
    wc: kg.wc, wcNodig: kg.wcNodig, miva: aantal('mivatoilet'), handen: aantal('handen'), water: aantal('water'),
    afval: aantal('afval'), containers: aantal('container'),
    beveiliging: aantal('beveiliging'), cameras: aantal('camera'), kassas: aantal('kassa'), ingangen: aantal('ingang'),
    verkeersregelaars: aantal('verkeersregelaar'), parkeren: aantal('parkeren'), fietsen: aantal('fietsen'),
    bouwhek: meters('bouwhek'), dranghek: meters('dranghek'), schrikhek: meters('schrikhek'),
    deelnemers: deelnemers.length, bars: aantal('bar') + deelnemers.filter(o => !['food', 'los', 'stand', 'restaurant'].includes(partnerById[o.partnerId || '']?.type || 'los')).length,
    barM: kg.barM,
    stroom: stroomBalans(doc),
  }
}

// ---- de hoofdstukken ----
export type Veld = { id: string; label: string; soort: 'kort' | 'lang' | 'tabel'; kolommen?: string[]; hulp?: string; voorstel?: (f: Feiten) => PlanWaarde }
export type Hoofdstuk = { id: string; titel: string; feiten?: (f: Feiten) => Blok[]; velden: Veld[] }

const stuks = (n: number, een: string, meer: string) => `${n} ${n === 1 ? een : meer}`
const rij = (label: string, waarde: string | false | 0 | undefined) => waarde ? [[label, waarde]] : []

export const HOOFDSTUKKEN: Hoofdstuk[] = [
  {
    id: 'evenement', titel: 'Het evenement',
    feiten: f => [{ t: 'tabel', kop: ['Gegevens', ''], breedtes: [0.36, 0.64], rijen: [
      ...rij('Naam', f.evenement), ...rij('Locatie', f.locatie), ...rij('Datum (eerste dag)', f.datum), ...rij('Organisator', f.organisator),
      ...rij('Bezoekers tegelijk aanwezig', f.bez && nl(f.bez)),
      ...rij('Publieksruimte', f.publiekM2 > 0 && `${nl(Math.round(f.publiekM2))} m², goed voor hooguit ${nl(f.kg.capaciteit || 0)} personen${f.terrein ? ` (terrein binnen de hekken ${nl(Math.round(f.terrein.bruto))} m², min ${nl(Math.round(f.terrein.aftrek))} m² bars, kramen, podia en afgezette delen)` : ''}`),
    ] }],
    velden: [
      { id: 'omschrijving', label: 'Omschrijving van het evenement', soort: 'lang', hulp: 'Wat is het, wat gebeurt er, wat is het programma in grote lijnen.' },
      { id: 'tijden', label: 'Dagen en tijden', soort: 'tabel', kolommen: ['Dag', 'Open voor publiek', 'Einde muziek', 'Terrein leeg'], voorstel: f => [[f.datum || '', '', '', '']] },
      { id: 'opbouw', label: 'Opbouw en afbouw', soort: 'kort', hulp: 'Dagen en tijden van opbouw en afbouw.' },
      { id: 'totaal', label: 'Verwacht aantal bezoekers in totaal', soort: 'kort', hulp: 'Over alle dagen samen, en per dag als dat verschilt.' },
      { id: 'publiek', label: 'Publiek', soort: 'lang', hulp: 'Leeftijd, samenstelling, waar de bezoekers vandaan komen, verwacht gebruik van alcohol.' },
    ],
  },
  {
    id: 'organisatie', titel: 'Organisatie en bereikbaarheid',
    velden: [
      { id: 'contact', label: 'Wie is wie tijdens het evenement', soort: 'tabel', kolommen: ['Functie', 'Naam', 'Telefoon'], hulp: 'Deze mensen zijn tijdens het evenement op het terrein en mobiel bereikbaar.',
        voorstel: f => [['Organisator, eindverantwoordelijk', f.organisator, ''], ['Veiligheidscoördinator', '', ''], ['Productieleider', '', ''], ['Hoofd beveiliging', '', ''], ['Coördinator EHBO', '', '']] },
      { id: 'overleg', label: 'Wie beslist', soort: 'lang',
        voorstel: () => 'De veiligheidscoördinator is tijdens het evenement het aanspreekpunt voor politie, brandweer en ambulance en is de hele tijd op het terrein.\nOver stilleggen of ontruimen beslist de organisator, in overleg met de hulpdiensten. Aanwijzingen van politie en brandweer worden direct opgevolgd.\nBij een incident komen organisatie en hulpdiensten samen in het productiekantoor.' },
      { id: 'communicatie', label: 'Communicatie', soort: 'lang',
        voorstel: () => 'Organisatie, beveiliging en EHBO staan met elkaar in contact via portofoons op een eigen kanaal. De mobiele nummers uit de lijst hierboven zijn de reserve.\nBij een noodsituatie belt de veiligheidscoördinator 112 en vangt hij of zij de hulpdiensten op bij het begin van de calamiteitenroute.\nHet publiek wordt geïnformeerd via de geluidsinstallatie en door de beveiliging.' },
    ],
  },
  {
    id: 'terrein', titel: 'Terrein en inrichting',
    feiten: f => [
      { t: 'p', tekst: 'De inrichting staat op de situatietekening die bij dit plan hoort. Dit overzicht komt uit die tekening.' },
      ...(f.tenten.length ? [{ t: 'tabel' as const, titel: 'Tenten', kop: ['Tent', 'Maat', 'Oppervlak', 'Hoogste bezetting'], breedtes: [0.4, 0.2, 0.18, 0.22], rijen: f.tenten.map(t => [t.naam, t.maat, `${nl(Math.round(t.opp))} m²`, t.personen ? `${nl(t.personen)} personen` : 'niet opgegeven']) }] : []),
      { t: 'tabel', kop: ['Op het terrein', ''], breedtes: [0.36, 0.64], rijen: [
        ...rij('Podia en tribunes', (f.podia + f.tribunes > 0) && [f.podia && stuks(f.podia, 'podium', 'podia'), f.tribunes && stuks(f.tribunes, 'tribune', 'tribunes')].filter(Boolean).join(', ')),
        ...rij('Standhouders en bars', (f.deelnemers + f.bars + f.food > 0) && [f.deelnemers && stuks(f.deelnemers, 'stand', 'stands'), f.barM > 0 && `${fmt(f.barM)} bar`, f.food && stuks(f.food, 'foodstand', 'foodstands')].filter(Boolean).join(', ')),
        ...rij('Hekwerk', (f.bouwhek + f.dranghek > 0) && [f.bouwhek > 0 && `${fmt(f.bouwhek)} bouwhek`, f.dranghek > 0 && `${fmt(f.dranghek)} dranghek`].filter(Boolean).join(', ')),
        ...rij('Stroom', f.aggregaten > 0 && `${stuks(f.aggregaten, 'aggregaat', 'aggregaten')}, samen ${f.stroom.kva} kVA (${nl(Math.round(f.stroom.beschikbaar))} kW)${f.stroom.verbruikers ? `. Gevraagd vermogen ${nl(Math.round(f.stroom.gevraagd * 10) / 10)} kW` : ''}`),
      ] },
    ],
    velden: [
      { id: 'ondergrond', label: 'Ondergrond en bijzonderheden van het terrein', soort: 'kort', hulp: 'Gras, verharding, hoogteverschil, water, wat er normaal op deze plek is.' },
      { id: 'constructies', label: 'Tenten, podia en andere bouwsels', soort: 'lang',
        voorstel: f => (f.tenten.length || f.podia ? 'Tenten en podia worden geplaatst door de leverancier, volgens het tentboek en de constructieberekening. Die stukken zijn als bijlage meegestuurd of liggen op het terrein ter inzage.\nHet tentdoek is brandvertragend, het certificaat ligt bij het tentboek.\nDe leverancier levert de bouwsels op voordat het publiek binnenkomt. De organisatie loopt ze daarna zelf na.' : 'Er staan geen tenten of podia op het terrein.') },
    ],
  },
  {
    id: 'toegang', titel: 'Toegang, beveiliging en publiek',
    feiten: f => [
      ...(f.uitgangen.length ? [{ t: 'tabel' as const, titel: 'Uitgangen', kop: ['Uitgang', 'Breedte'], breedtes: [0.7, 0.3], rijen: [...f.uitgangen.map(u => [u.naam, fmt(u.breedte)]), ['Samen', `${fmt(f.uitgangM)}, goed voor ${nl(f.uitgangCap)} personen per minuut (Bbgbop art. 3.35)`], ...(f.ontruimTijd ? [['Ontruimingstijd terrein', `${String(Math.round(f.ontruimTijd * 10) / 10).replace('.', ',')} min bij ${nl(f.bez)} bezoekers`]] : [])] }] : []),
      { t: 'tabel', kop: ['Op de tekening', ''], breedtes: [0.36, 0.64], rijen: [
        ...rij('Ingangen en kassa', (f.ingangen + f.kassas > 0) && [f.ingangen && stuks(f.ingangen, 'ingang', 'ingangen'), f.kassas && stuks(f.kassas, 'kassa of scanpunt', 'kassa\'s of scanpunten')].filter(Boolean).join(', ')),
        ...rij('Beveiligingsposten', f.beveiliging > 0 && String(f.beveiliging)),
        ...rij('Camera\'s', f.cameras > 0 && String(f.cameras)),
      ] },
    ],
    velden: [
      { id: 'beveiligingsbedrijf', label: 'Beveiligingsbedrijf', soort: 'kort', hulp: 'Naam en vergunningnummer (ND-nummer).' },
      { id: 'beveiligers', label: 'Aantal beveiligers', soort: 'kort', voorstel: f => f.bez ? `${Math.max(2, Math.ceil(f.bez / 250))} beveiligers bij ${nl(f.bez)} bezoekers tegelijk (richtlijn: één per 250)` : '' },
      { id: 'toegang', label: 'Toegang en tellen', soort: 'lang',
        voorstel: f => `Bezoekers komen binnen via de ingang, waar de tickets worden gescand. Zo weet de organisatie op elk moment hoeveel bezoekers er binnen zijn.${f.bez ? ` Bij ${nl(f.bez)} bezoekers gaat de ingang dicht tot er weer ruimte is.` : ''}\nDe beveiliging mag tassen controleren. Eigen drank, glaswerk, drugs en wapens komen het terrein niet op.` },
      { id: 'huisregels', label: 'Huisregels', soort: 'lang', hulp: 'De regels die bij de ingang hangen.' },
      { id: 'alcohol', label: 'Alcohol', soort: 'lang',
        voorstel: () => 'Alcohol wordt alleen geschonken aan bezoekers van 18 jaar en ouder. Bij twijfel vraagt het barpersoneel om een legitimatiebewijs.\nWie zichtbaar dronken is krijgt geen alcohol meer. Het barpersoneel is hierover vooraf geïnstrueerd.\nEr is alcoholvrije drank en gratis drinkwater.' },
    ],
  },
  {
    id: 'brand', titel: 'Brandveiligheid',
    feiten: f => [{ t: 'tabel', kop: ['Op de tekening', ''], breedtes: [0.36, 0.64], rijen: [
      ['Blusmiddelen', [f.blussers && stuks(f.blussers, 'brandblusser', 'brandblussers'), f.haspels && stuks(f.haspels, 'brandslanghaspel', 'brandslanghaspels'), f.brandkranen && stuks(f.brandkranen, 'brandkraan', 'brandkranen')].filter(Boolean).join(', ') || 'nog niet ingetekend'],
      ...rij('Brandrisico', (f.food + f.aggregaten + f.gas + f.heaters > 0) && [f.food && stuks(f.food, 'foodstand of bakkraam', 'foodstands of bakkramen'), f.aggregaten && stuks(f.aggregaten, 'aggregaat', 'aggregaten'), f.gas && stuks(f.gas, 'gasopstelling', 'gasopstellingen'), f.heaters && stuks(f.heaters, 'terrasheater', 'terrasheaters')].filter(Boolean).join(', ')),
      ...rij('Noodverlichting en vluchtrouteaanduiding', f.noodverlichting > 0 && stuks(f.noodverlichting, 'punt', 'punten')),
      ...rij('Brandweer', (f.brandweeringang + f.opstelplaats > 0) && [f.brandweeringang && stuks(f.brandweeringang, 'brandweeringang', 'brandweeringangen'), f.opstelplaats && stuks(f.opstelplaats, 'opstelplaats', 'opstelplaatsen')].filter(Boolean).join(', ')),
      ...rij('Verzamelplaats', f.verzamel > 0 && String(f.verzamel)),
    ] }],
    velden: [
      { id: 'brandmaatregelen', label: 'Maatregelen', soort: 'lang',
        voorstel: () => 'Bij elke foodstand, elk aggregaat en elke gasopstelling staat een brandblusser binnen handbereik. De blusmiddelen zijn in de afgelopen twee jaar gekeurd.\nVluchtwegen en nooduitgangen blijven de hele tijd vrij. Uitgangen zijn van binnenuit zonder sleutel te openen.\nAankleding en versiering in tenten is brandvertragend en hangt niet voor uitgangen of blusmiddelen.\nDe organisatie loopt het terrein na voordat het publiek binnenkomt en houdt daarvan een lijst bij.' },
      { id: 'koken', label: 'Koken, bakken en gas', soort: 'lang',
        voorstel: f => f.food || f.gas ? 'Standhouders die bakken of frituren hebben een eigen blusser en een blusdeken. Tussen een bak- of braadkraam en een tent of een andere kraam zit minstens 2 meter.\nGasflessen staan rechtop, zijn vastgezet en staan buiten bereik van het publiek. Slangen en drukregelaars zijn niet verlopen.\nDe organisatie controleert dit bij aankomst van elke standhouder.' : 'Op het terrein wordt niet op gas gekookt, gebakken of gefrituurd.' },
    ],
  },
  {
    id: 'medisch', titel: 'Medische zorg',
    feiten: f => [{ t: 'tabel', kop: ['Op de tekening', ''], breedtes: [0.36, 0.64], rijen: [
      ['EHBO-post', f.ehbo ? String(f.ehbo) : 'nog niet ingetekend'],
      ...rij('AED', f.aed > 0 && String(f.aed)),
      ...rij('Richtlijn', f.bez > 0 && `${f.hulpverleners} hulpverleners bij ${nl(f.bez)} bezoekers tegelijk`),
    ] }],
    velden: [
      { id: 'ehboOrganisatie', label: 'EHBO-organisatie', soort: 'kort', hulp: 'Naam van de vereniging of het bedrijf.' },
      { id: 'ehboAantal', label: 'Aantal hulpverleners en niveau', soort: 'kort', voorstel: f => f.bez ? `${f.hulpverleners} gediplomeerde EHBO'ers, de hele openingstijd aanwezig` : '' },
      { id: 'medisch', label: 'Werkwijze', soort: 'lang',
        voorstel: () => 'De EHBO-post is tijdens de hele openingstijd bemand en is voor een ambulance te bereiken via de calamiteitenroute. De hulpverleners hebben een AED bij de hand.\nBij een ernstig incident belt de EHBO 112 en meldt dit direct aan de veiligheidscoördinator. Die stuurt iemand naar de ingang om de ambulance op te vangen en naar de plek te brengen.\nDe EHBO houdt bij hoeveel en welke hulp is verleend.' },
    ],
  },
  {
    id: 'verkeer', titel: 'Bereikbaarheid en verkeer',
    feiten: f => [{ t: 'tabel', kop: ['Op de tekening', ''], breedtes: [0.36, 0.64], rijen: [
      ['Calamiteitenroute', f.route.aantal ? `${fmt(f.route.lengte)} lang, ${fmt(f.route.breedte)} breed` : 'nog niet ingetekend'],
      ...rij('Opstelplaats brandweer', f.opstelplaats > 0 && String(f.opstelplaats)),
      ...rij('Verkeersregelaars', f.verkeersregelaars > 0 && `${f.verkeersregelaars} posten`),
      ...rij('Wegafzetting', f.schrikhek > 0 && fmt(f.schrikhek)),
      ...rij('Parkeren en fietsen', (f.parkeren + f.fietsen > 0) && [f.parkeren && stuks(f.parkeren, 'parkeerterrein', 'parkeerterreinen'), f.fietsen && stuks(f.fietsen, 'fietsenstalling', 'fietsenstallingen')].filter(Boolean).join(', ')),
    ] }],
    velden: [
      { id: 'hulpdiensten', label: 'Bereikbaarheid voor hulpdiensten', soort: 'lang',
        voorstel: () => 'De calamiteitenroute blijft tijdens opbouw, evenement en afbouw over de volle breedte vrij, tot een hoogte van 4,2 meter. Er wordt niet geparkeerd, geladen of gelost.\nHekken in de route kunnen direct open. Er staat iemand van de organisatie of beveiliging bij.\nWoningen en bedrijven rond het terrein blijven bereikbaar voor hulpdiensten.' },
      { id: 'verkeer', label: 'Verkeer, parkeren en openbaar vervoer', soort: 'lang', hulp: 'Hoe komen bezoekers, waar parkeren ze, waar staan fietsen, hoe loopt de uitstroom na afloop.' },
      { id: 'afsluitingen', label: 'Wegafsluitingen en verkeersregelaars', soort: 'kort', hulp: 'Welke wegen, van wanneer tot wanneer, en hoeveel verkeersregelaars.' },
    ],
  },
  {
    id: 'voorzieningen', titel: 'Voorzieningen en hygiëne',
    feiten: f => [{ t: 'tabel', kop: ['Op de tekening', ''], breedtes: [0.36, 0.64], rijen: [
      ['Toiletten', `${f.wc}${f.wcNodig ? ` (richtlijn bij dit aantal bezoekers: ${f.wcNodig})` : ''}${f.miva ? `, waarvan ${f.miva} voor mindervaliden` : ''}`],
      ...rij('Handen wassen', f.handen > 0 && stuks(f.handen, 'handenwasunit', 'handenwasunits')),
      ...rij('Drinkwater', f.water > 0 && stuks(f.water, 'waterpunt', 'waterpunten')),
      ...rij('Afval', (f.afval + f.containers > 0) && [f.afval && stuks(f.afval, 'afvalbak', 'afvalbakken'), f.containers && stuks(f.containers, 'container', 'containers')].filter(Boolean).join(', ')),
    ] }],
    velden: [
      { id: 'hygiene', label: 'Toiletten, water en voedsel', soort: 'lang',
        voorstel: () => 'De toiletten worden tijdens het evenement meerdere keren schoongemaakt en bijgevuld. Bij de toiletten kan iedereen de handen wassen.\nDrinkwater is gratis te krijgen bij de waterpunten. Tijdelijke waterpunten worden vooraf doorgespoeld.\nStandhouders die eten bereiden werken volgens de hygiënecode voor de horeca.' },
      { id: 'afval', label: 'Afval en schoonmaak', soort: 'lang',
        voorstel: () => 'Afvalbakken worden tijdens het evenement geleegd. Na afloop maakt de organisatie het terrein en de directe omgeving schoon en levert het terrein op zoals het was.' },
    ],
  },
  {
    id: 'omgeving', titel: 'Geluid en omgeving',
    velden: [
      { id: 'geluid', label: 'Muziek en geluid', soort: 'lang', hulp: 'Tijden van versterkte muziek, richting van de speakers, de geluidsnorm uit de vergunning en wie meet.' },
      { id: 'omwonenden', label: 'Omwonenden', soort: 'lang',
        voorstel: () => 'Omwonenden en bedrijven in de buurt krijgen uiterlijk twee weken vooraf een brief met de tijden van opbouw, evenement en afbouw. In de brief staat een telefoonnummer dat tijdens het evenement bereikbaar is voor vragen en klachten.' },
    ],
  },
  {
    id: 'weer', titel: 'Weer',
    velden: [
      { id: 'weer', label: 'Wat de organisatie doet bij slecht weer', soort: 'lang',
        voorstel: f => `De organisatie volgt vanaf drie dagen vooraf de verwachting van het KNMI en kijkt tijdens het evenement elk uur naar de buienradar.${f.tenten.length ? '\nWind: de tenten blijven in gebruik tot de windkracht die in het tentboek staat. Wordt die grens verwacht, dan gaan de tenten leeg en dicht.' : ''}\nOnweer: nadert er onweer, dan stopt het programma en vraagt de organisatie het publiek te schuilen of naar huis te gaan.\nHitte: bij warm weer is er extra drinkwater en schaduw, en zegt de organisatie dat ook tegen het publiek.\nOver stilleggen beslist de organisator samen met de veiligheidscoördinator.` },
    ],
  },
  {
    id: 'scenarios', titel: 'Wat te doen bij een incident',
    velden: [
      { id: 'scBrand', label: 'Brand', soort: 'lang',
        voorstel: () => 'Wie brand ziet meldt dit direct via de portofoon aan de veiligheidscoördinator.\nDe veiligheidscoördinator belt 112, ook als de brand klein lijkt.\nEen beginnende brand wordt geblust met de dichtstbijzijnde blusser, als dat zonder gevaar kan.\nDe beveiliging haalt het publiek weg bij de brand en houdt de calamiteitenroute vrij.\nIemand van de organisatie vangt de brandweer op bij het begin van de calamiteitenroute.' },
      { id: 'scOntruiming', label: 'Ontruiming', soort: 'lang',
        voorstel: f => `Over ontruimen beslist de organisator in overleg met de hulpdiensten. Bij direct gevaar beslist de veiligheidscoördinator zelf.\nDe muziek gaat uit, het licht gaat aan en het publiek hoort via de geluidsinstallatie rustig en duidelijk wat de bedoeling is.\nDe beveiliging zet alle uitgangen open en wijst het publiek de weg naar buiten${f.verzamel ? ', naar de verzamelplaats op de tekening' : ''}.\nBarpersoneel en standhouders stoppen met verkopen en verlaten het terrein als laatsten voor de beveiliging.\nDe beveiliging loopt het terrein na en meldt aan de veiligheidscoördinator dat het leeg is.` },
      { id: 'scMedisch', label: 'Iemand wordt onwel of raakt gewond', soort: 'lang',
        voorstel: () => 'Wie het ziet waarschuwt de EHBO, rechtstreeks of via de portofoon, en zegt waar het is.\nDe EHBO gaat naar de plek en beslist of 112 nodig is.\nDe beveiliging maakt ruimte rond het slachtoffer en houdt omstanders op afstand.\nKomt er een ambulance, dan vangt de organisatie die op bij de ingang en brengt hem naar de plek.' },
      { id: 'scDrukte', label: 'Het wordt te druk', soort: 'lang',
        voorstel: f => `De beveiliging houdt de drukte in de gaten, vooral bij de ingang, de bars en voor het podium.${f.bez ? `\nBij ${nl(f.bez)} bezoekers gaat de ingang dicht. Nieuwe bezoekers wachten buiten tot er weer ruimte is.` : ''}\nOntstaat er gedrang, dan gaat de muziek zachter of uit en vraagt de organisatie het publiek via de geluidsinstallatie om ruimte te maken.\nHelpt dat niet, dan volgt de werkwijze van een ontruiming.` },
      { id: 'scAgressie', label: 'Ruzie of agressie', soort: 'lang',
        voorstel: () => 'De beveiliging grijpt in en probeert de situatie eerst met praten op te lossen.\nWie zich misdraagt wordt van het terrein gestuurd.\nBij geweld, wapens of een situatie die de beveiliging niet aankan belt de veiligheidscoördinator 112.' },
      { id: 'scKind', label: 'Vermist kind', soort: 'lang',
        voorstel: () => 'De melding gaat naar de veiligheidscoördinator, met een beschrijving van het kind.\nDe beveiliging bij de uitgangen let op of het kind het terrein verlaat.\nDe ouder of begeleider wacht bij de EHBO-post, daar wordt een gevonden kind ook heen gebracht.\nIs het kind na 15 minuten niet gevonden, dan belt de veiligheidscoördinator de politie.' },
      { id: 'scStroom', label: 'Stroomuitval', soort: 'lang',
        voorstel: f => `De noodverlichting${f.noodverlichting ? ' in de tenten' : ''} gaat aan. De beveiliging gaat bij de uitgangen staan.\nDe technische dienst zoekt de oorzaak. Duurt de storing langer dan 15 minuten of wordt het donker, dan beslist de organisator of het evenement stopt.` },
    ],
  },
  {
    id: 'bijlagen', titel: 'Bijlagen',
    velden: [
      { id: 'bijlagen', label: 'Stukken die bij dit plan horen', soort: 'lang', hulp: 'Eén stuk per regel.',
        voorstel: f => ['Situatietekening op schaal', ...(f.tenten.length ? ['Tentboek en brandcertificaat van het tentdoek'] : []), 'Keuringsbewijzen van de blusmiddelen', 'Polis van de aansprakelijkheidsverzekering', 'Draaiboek met tijdschema'].join('\n') },
    ],
  },
]

export const ALLE_VELDEN = HOOFDSTUKKEN.flatMap(h => h.velden)
export const isLeeg = (w: PlanWaarde | undefined) => !w || (typeof w === 'string' ? !w.trim() : !w.some(r => r.some(c => c.trim())))
export const voorstelVan = (v: Veld, f: Feiten): PlanWaarde | undefined => { const w = v.voorstel?.(f); return isLeeg(w) ? undefined : w }
// Alle lege velden waar een voorstel voor is in één keer vullen
export function vulVoorstellen(plan: Plan, f: Feiten): Plan {
  const uit = { ...plan }
  for (const v of ALLE_VELDEN) if (isLeeg(uit[v.id])) { const w = voorstelVan(v, f); if (w) uit[v.id] = w }
  return uit
}

// ---- het document: per hoofdstuk de feiten uit de tekening en de antwoorden ----
export type PlanHoofdstuk = { titel: string; blokken: Blok[] }
export function planInhoud(plan: Plan, f: Feiten, checks?: Check[]): PlanHoofdstuk[] {
  const uit: PlanHoofdstuk[] = []
  for (const h of HOOFDSTUKKEN) {
    const blokken: Blok[] = (h.feiten?.(f) || []).filter(b => b.t !== 'tabel' || b.rijen.length)
    for (const v of h.velden) {
      const w = plan[v.id]
      if (isLeeg(w)) continue
      if (typeof w === 'string') {
        if (h.id === 'bijlagen') blokken.push({ t: 'lijst', items: w.split('\n').map(s => s.trim()).filter(Boolean) })
        else w.split('\n').map(s => s.trim()).filter(Boolean).forEach((tekst, i) => blokken.push({ t: 'p', tekst, kop: i === 0 ? v.label : undefined }))
      } else blokken.push({ t: 'tabel', titel: v.label, kop: v.kolommen || [], rijen: w.filter(r => r.some(c => c.trim())) })
    }
    if (blokken.length) uit.push({ titel: h.titel, blokken })
  }
  if (checks?.length) {
    const open = checks.filter(c => c.status === 'actie'), goed = checks.filter(c => c.status === 'ok')
    uit.push({ titel: 'Controle van de tekening', blokken: [
      { t: 'p', tekst: `De situatietekening is nagelopen op de vuistregels van gemeentes en veiligheidsregio's en op het Besluit brandveilig gebruik en basishulpverlening overige plaatsen (Bbgbop). ${goed.length} ${goed.length === 1 ? 'punt is' : 'punten zijn'} in orde${open.length ? `, ${open.length} ${open.length === 1 ? 'punt staat' : 'punten staan'} nog open` : ''}.` },
      ...(open.length ? [{ t: 'tabel' as const, titel: 'Nog open', kop: ['Punt', 'Toelichting'], breedtes: [0.34, 0.66], rijen: open.map(c => [c.titel, c.uitleg]) }] : []),
      { t: 'tabel', titel: 'In orde', kop: ['Punt', 'Toelichting'], breedtes: [0.34, 0.66], rijen: goed.map(c => [c.titel, c.uitleg]) },
    ] })
  }
  return uit
}

// ---- PDF: A4 staand, echte tekst (doorzoekbaar en te kopiëren) ----
type Pdf = import('jspdf').jsPDF
const rgb = (hex: string): [number, number, number] => { const h = hex.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number] }
// De standaardletter van een PDF kent alleen West-Europese tekens
const veilig = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/≤/g, 'hooguit ').replace(/≥/g, 'minstens ').replace(/[^\x09\x0a\x20-\x7e\xa0-\xff€]/g, '')

export async function planPdf(inv: { hoofdstukken: PlanHoofdstuk[]; f: Feiten; merk: string; kleur: string; naam: string; tekening?: { dataUrl: string } | null }): Promise<Pdf> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const W = 210, H = 297, L = 22, R = 22, B = W - L - R, ONDER = H - 22
  const inkt = rgb(inv.kleur.length === 7 ? inv.kleur : '#1f2a24'), grijs: [number, number, number] = [110, 108, 100]
  const titel = veilig(inv.f.evenement || inv.naam || 'Evenement')
  let y = 0
  const zetFont = (stijl: 'normal' | 'bold', pt: number, kleur: [number, number, number] = [30, 30, 30]) => { pdf.setFont('helvetica', stijl); pdf.setFontSize(pt); pdf.setTextColor(...kleur) }
  const nieuwePagina = () => { pdf.addPage('a4', 'portrait'); y = 24 }
  const ruimte = (mm: number) => { if (y + mm > ONDER) nieuwePagina() }
  const regels = (tekst: string, breedte: number): string[] => pdf.splitTextToSize(veilig(tekst), breedte)
  const alinea = (tekst: string, opts: { x?: number; breedte?: number; pt?: number; stijl?: 'normal' | 'bold'; kleur?: [number, number, number]; na?: number } = {}) => {
    const pt = opts.pt || 10, lh = pt * 0.47
    zetFont(opts.stijl || 'normal', pt, opts.kleur)
    for (const r of regels(tekst, opts.breedte || B)) { ruimte(lh); zetFont(opts.stijl || 'normal', pt, opts.kleur); pdf.text(r, opts.x ?? L, y + lh * 0.75); y += lh }
    y += opts.na ?? 2
  }
  const tabel = (b: Extract<Blok, { t: 'tabel' }>) => {
    const kol = b.kop.length || (b.rijen[0]?.length ?? 1)
    const br = (b.breedtes && b.breedtes.length === kol ? b.breedtes : Array(kol).fill(1 / kol)).map(v => v * B)
    const pt = 9, lh = pt * 0.47, pad = 1.6
    if (b.titel) { ruimte(16); alinea(b.titel, { stijl: 'bold', pt: 10, kleur: inkt, na: 1.2 }) }
    const tekenRij = (cellen: string[], kop: boolean) => {
      zetFont(kop ? 'bold' : 'normal', pt)
      const delen = cellen.map((c, i) => regels(c || '', br[i] - 2 * pad))
      const h = Math.max(1, ...delen.map(d => d.length)) * lh + 2 * pad
      ruimte(h)
      if (kop) { pdf.setFillColor(240, 238, 230); pdf.rect(L, y, B, h, 'F') }
      let x = L
      delen.forEach((d, i) => { zetFont(kop || (i === 0 && kol === 2) ? 'bold' : 'normal', pt, kop ? inkt : [30, 30, 30]); d.forEach((r, j) => pdf.text(r, x + pad, y + pad + lh * (j + 0.75))); x += br[i] })
      pdf.setDrawColor(215, 212, 200); pdf.setLineWidth(0.15); pdf.line(L, y + h, L + B, y + h)
      y += h
    }
    const heeftKop = b.kop.some(k => k)
    if (heeftKop) tekenRij(b.kop, true)
    else { pdf.setDrawColor(215, 212, 200); pdf.setLineWidth(0.15); pdf.line(L, y, L + B, y) }
    for (const r of b.rijen) tekenRij(r, false)
    y += 4
  }

  // voorblad
  pdf.setFillColor(...inkt); pdf.rect(0, 0, W, 8, 'F')
  y = 84
  alinea('Veiligheidsplan', { pt: 13, kleur: grijs, na: 4 })
  alinea(titel, { pt: 28, stijl: 'bold', kleur: inkt, na: 10 })
  for (const [k, v] of [['Locatie', inv.f.locatie], ['Datum', inv.f.datum], ['Organisator', inv.f.organisator], ['Bezoekers tegelijk', inv.f.bez ? nl(inv.f.bez) : ''], ['Versie', [inv.f.versie, new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(', ')]] as const) {
    if (!v) continue
    zetFont('normal', 10.5, grijs); pdf.text(k, L, y + 4)
    zetFont('normal', 10.5); const rs = regels(v, B - 42); rs.forEach((r, i) => pdf.text(r, L + 42, y + 4 + i * 5)); y += rs.length * 5 + 2.5
  }
  zetFont('normal', 9, grijs); pdf.text(veilig(`Hoort bij de situatietekening van ${titel}. Opgesteld met de plattegrond-tekenaar van ${inv.merk}.`), L, H - 26)

  // inhoudsopgave: plek vrijhouden, later invullen
  pdf.addPage('a4', 'portrait'); const inhoudPagina = pdf.getNumberOfPages()
  const start: number[] = []
  inv.hoofdstukken.forEach((h, i) => {
    // nieuw hoofdstuk loopt door op dezelfde pagina als er nog genoeg ruimte is
    if (i === 0 || y > ONDER - 70) nieuwePagina(); else { y += 9; pdf.setDrawColor(215, 212, 200); pdf.setLineWidth(0.2); pdf.line(L, y - 5, L + B, y - 5) }
    start.push(pdf.getNumberOfPages())
    alinea(`${i + 1}. ${h.titel}`, { pt: 17, stijl: 'bold', kleur: inkt, na: 5 })
    for (const b of h.blokken) {
      if (b.t === 'tabel') tabel(b)
      else if (b.t === 'lijst') { for (const it of b.items) { ruimte(6); zetFont('normal', 10); pdf.text('•', L + 1, y + 3.5); alinea(it, { x: L + 6, breedte: B - 6, na: 1 }) } y += 3 }
      else { if (b.kop) { y += 2; ruimte(14); alinea(b.kop, { stijl: 'bold', pt: 10.5, kleur: inkt, na: 1 }) } alinea(b.tekst, { na: 2.2 }) }
    }
  })
  let tekeningPagina = 0
  if (inv.tekening) { pdf.addPage('a4', 'landscape'); tekeningPagina = pdf.getNumberOfPages(); pdf.addImage(inv.tekening.dataUrl, 'JPEG', 0, 0, 297, 210) }

  pdf.setPage(inhoudPagina); y = 24
  alinea('Inhoud', { pt: 17, stijl: 'bold', kleur: inkt, na: 6 })
  const regel = (tekst: string, pagina: number) => { zetFont('normal', 10.5); pdf.text(veilig(tekst), L, y + 4); pdf.text(String(pagina), L + B, y + 4, { align: 'right' }); pdf.setDrawColor(225, 222, 212); pdf.setLineWidth(0.15); pdf.line(L, y + 6, L + B, y + 6); y += 8 }
  inv.hoofdstukken.forEach((h, i) => regel(`${i + 1}. ${h.titel}`, start[i]))
  if (tekeningPagina) regel('Bijlage: situatietekening', tekeningPagina)

  // voetregel op elke pagina behalve het voorblad en de tekening
  const totaal = pdf.getNumberOfPages()
  for (let p = 2; p <= totaal; p++) {
    if (p === tekeningPagina) continue
    pdf.setPage(p); zetFont('normal', 8, grijs)
    pdf.text(veilig(`Veiligheidsplan ${titel}${inv.f.versie ? `, versie ${inv.f.versie}` : ''}`), L, H - 11)
    pdf.text(`${p} van ${totaal}`, L + B, H - 11, { align: 'right' })
  }
  return pdf
}
