// Opstellingen: vaste combinaties die je in één keer plaatst, zoals een barpunt
// met koeling, afvalbak en blusser. Ze komen als groep op de tekening en zijn
// daarna gewoon losse objecten: degroepeer om er iets aan te veranderen.
// Maten in meters ten opzichte van het midden; de publiekskant ligt onder.
import type { Obj, Pt } from './types'

export type SetDeel = { mat: string; x: number; y: number; w?: number; h?: number; pts?: Pt[]; extra?: Partial<Obj> }
export type Opstelling = { key: string; label: string; uitleg: string; w: number; h: number; hoofd: string; delen: SetDeel[] }
const GEEN_STROOM = { aansl: undefined, kw: undefined }

export const OPSTELLINGEN: Opstelling[] = [
  { key: 'barpunt', label: 'Barpunt', uitleg: 'Bar van 4 m met barkoeling, afvalbak en blusser erachter', w: 4, h: 3.8, hoofd: 'bar', delen: [
    { mat: 'bar', x: -2, y: 0, extra: GEEN_STROOM },
    { mat: 'koelkast', x: -2, y: -1.9 }, { mat: 'afval', x: 0.2, y: -1.8 }, { mat: 'blusser', x: 1.4, y: -1.8 },
  ] },
  { key: 'dubbelebar', label: 'Dubbele bar', uitleg: 'Twee bars van 4 m rug aan rug, met gedeelde koeling, afvalbak en blusser ertussen', w: 4, h: 5, hoofd: 'bar', delen: [
    { mat: 'bar', x: -2, y: -2.5, extra: GEEN_STROOM }, { mat: 'bar', x: -2, y: 1.5, extra: GEEN_STROOM },
    { mat: 'koelkast', x: -2, y: -0.35 }, { mat: 'koelkast', x: -0.6, y: -0.35 }, { mat: 'afval', x: 0.8, y: -0.3 }, { mat: 'blusser', x: 1.4, y: -0.3 },
  ] },
  { key: 'foodpunt', label: 'Foodpunt op gas', uitleg: 'Bak- en braadkraam met gasflessen, blusser, afvalbak en handenwasunit', w: 6.6, h: 3, hoofd: 'bakkraam', delen: [
    { mat: 'bakkraam', x: -2, y: -1.5, extra: { aansl: 's16', kw: 2 } },
    { mat: 'gasflessen', x: 2.3, y: -1.5 }, { mat: 'blusser', x: 2.3, y: 0.9 }, { mat: 'afval', x: -2.9, y: 0.9 }, { mat: 'handen', x: -3.3, y: -1.5 },
  ] },
  { key: 'gasopslag', label: 'Gasflessenopslag', uitleg: 'Afgezet vak van 3,5 bij 3,5 m met bouwhekken, gasflessen en een blusser ernaast', w: 5.2, h: 3.5, hoofd: 'gasflessen', delen: [
    { mat: 'bouwhek', x: 0, y: 0, pts: [[-1.75, -1.75], [1.75, -1.75], [1.75, 1.75], [-1.75, 1.75], [-1.75, -1.75]] },
    { mat: 'gasflessen', x: -1.2, y: -0.5 }, { mat: 'gasflessen', x: 0.2, y: -0.5 }, { mat: 'blusser', x: 1.95, y: -0.3 },
  ] },
]
export const OPSTELLING: Record<string, Opstelling> = Object.fromEntries(OPSTELLINGEN.map(s => [s.key, s]))
