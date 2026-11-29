'use client'
// Invulscherm van het veiligheidsplan. Links de hoofdstukken, rechts per
// hoofdstuk wat de tekening al weet en de velden die je zelf invult.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AS } from './stijl'
import { HOOFDSTUKKEN, ALLE_VELDEN, isLeeg, voorstelVan, vulVoorstellen, type Plan, type PlanWaarde, type Feiten, type Blok, type Veld } from './plan'

type Props = {
  plan: Plan; zet: (p: Plan) => void; feiten: Feiten; openPunten: number
  maakPdf: (plan: Plan, opties: { tekening: boolean; controle: boolean }) => Promise<void>
  sluit: () => void
}

const klein: React.CSSProperties = { fontSize: 11.5, color: '#8b8574', lineHeight: 1.5 }

function FeitenBlok({ blokken }: { blokken: Blok[] }) {
  const tonen = blokken.filter(b => b.t !== 'tabel' || b.rijen.length)
  if (!tonen.length) return null
  return (
    <div style={{ background: 'color-mix(in srgb, var(--pg-accent) 7%, #fff)', border: '1px solid color-mix(in srgb, var(--pg-accent) 18%, transparent)', borderRadius: 12, padding: '12px 14px', marginBottom: 16 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: 'var(--pg-accent)', marginBottom: 6 }}>Uit de tekening</div>
      {tonen.map((b, i) => b.t === 'p' ? <div key={i} style={{ fontSize: 12.5, marginBottom: 6 }}>{b.tekst}</div>
        : b.t === 'tabel' ? (
          <div key={i} style={{ marginBottom: 6 }}>
            {b.titel && <div style={{ fontSize: 12, fontWeight: 700, margin: '6px 0 2px' }}>{b.titel}</div>}
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              {b.kop.filter(Boolean).length > 1 && <thead><tr>{b.kop.map((k, j) => <th key={j} style={{ textAlign: 'left', fontWeight: 600, fontSize: 11, color: '#777162', padding: '3px 8px 3px 0' }}>{k}</th>)}</tr></thead>}
              <tbody>{b.rijen.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} style={{ padding: '3px 8px 3px 0', verticalAlign: 'top', borderTop: '1px solid rgba(0,0,0,0.06)', width: b.breedtes ? `${b.breedtes[k] * 100}%` : undefined, color: k === 0 && r.length === 2 ? '#777162' : undefined }}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : null)}
      <div style={{ ...klein, marginTop: 4 }}>Dit komt vanzelf in het plan. Klopt het niet, pas dan de tekening aan.</div>
    </div>
  )
}

function VeldInvoer({ v, waarde, zet, voorstel }: { v: Veld; waarde: PlanWaarde | undefined; zet: (w: PlanWaarde) => void; voorstel?: PlanWaarde }) {
  const leeg = isLeeg(waarde)
  const kop = (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 4 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--pg-inkt)' }}>{v.label}</div>
      {leeg && voorstel && <button style={{ ...AS.btnSm, padding: '2px 9px', fontSize: 11 }} onClick={() => zet(voorstel)}>Neem voorstel over</button>}
    </div>
  )
  if (v.soort === 'tabel') {
    const kol = v.kolommen || []
    const rijen = Array.isArray(waarde) && waarde.length ? waarde : [kol.map(() => '')]
    const wijzig = (i: number, j: number, s: string) => zet(rijen.map((r, a) => a === i ? r.map((c, b) => b === j ? s : c) : r))
    return (
      <div style={{ marginBottom: 18 }}>
        {kop}{v.hulp && <div style={{ ...klein, marginBottom: 5 }}>{v.hulp}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${kol.length}, 1fr) 26px`, gap: 5, alignItems: 'center' }}>
          {kol.map(k => <div key={k} style={{ fontSize: 11, color: '#777162' }}>{k}</div>)}<div />
          {rijen.map((r, i) => [
            ...kol.map((_, j) => <input key={`${i}-${j}`} style={AS.input} value={r[j] || ''} onChange={e => wijzig(i, j, e.target.value)} />),
            <button key={`${i}-x`} title="Rij weghalen" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#a39d8c', fontSize: 16 }} onClick={() => zet(rijen.filter((_, a) => a !== i))}>×</button>,
          ])}
        </div>
        <button style={{ ...AS.btnSm, marginTop: 6, fontSize: 11 }} onClick={() => zet([...rijen, kol.map(() => '')])}>+ Rij</button>
      </div>
    )
  }
  const tekst = typeof waarde === 'string' ? waarde : ''
  return (
    <div style={{ marginBottom: 18 }}>
      {kop}{v.hulp && <div style={{ ...klein, marginBottom: 5 }}>{v.hulp}</div>}
      {v.soort === 'kort'
        ? <input style={AS.input} value={tekst} onChange={e => zet(e.target.value)} />
        : <textarea style={{ ...AS.input, minHeight: 86, resize: 'vertical', lineHeight: 1.5, height: Math.min(320, Math.max(86, 26 + tekst.split('\n').reduce((s, r) => s + Math.max(1, Math.ceil(r.length / 78)), 0) * 19.5)) }} value={tekst} onChange={e => zet(e.target.value)} />}
    </div>
  )
}

export default function PlanDialoog({ plan, zet, feiten, openPunten, maakPdf, sluit }: Props) {
  const [p, setP] = useState<Plan>(plan)
  const [actief, setActief] = useState(HOOFDSTUKKEN[0].id)
  const [metTekening, setMetTekening] = useState(true)
  const [metControle, setMetControle] = useState(true)
  const [bezig, setBezig] = useState(false)
  // Typen blijft vlot: de tekening krijgt de wijziging pas na een korte pauze
  const laatste = useRef(p); laatste.current = p
  const zetRef = useRef(zet); zetRef.current = zet
  const vuil = useRef(false)
  useEffect(() => { if (!vuil.current) return; const t = setTimeout(() => { vuil.current = false; zetRef.current(laatste.current) }, 500); return () => clearTimeout(t) }, [p])
  useEffect(() => () => { if (vuil.current) zetRef.current(laatste.current) }, [])
  const wijzig = (nieuw: Plan) => { vuil.current = true; setP(nieuw) }

  const ingevuld = useMemo(() => ALLE_VELDEN.filter(v => !isLeeg(p[v.id])).length, [p])
  const voorstellen = useMemo(() => ALLE_VELDEN.filter(v => isLeeg(p[v.id]) && voorstelVan(v, feiten)).length, [p, feiten])
  const h = HOOFDSTUKKEN.find(x => x.id === actief)!, idx = HOOFDSTUKKEN.indexOf(h)
  const pdf = async () => { setBezig(true); try { vuil.current = false; zet(p); await maakPdf(p, { tekening: metTekening, controle: metControle }) } finally { setBezig(false) } }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(20,24,20,0.36)', backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 80, padding: 16 }}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !bezig) sluit() }} onPointerDown={e => { if (e.target === e.currentTarget && !bezig) sluit() }}>
      <div className="pg-dlg" style={{ ...AS.card, padding: 0, margin: 0, width: 940, maxWidth: '100%', height: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.25)', fontFamily: 'var(--pg-sans)', color: 'var(--pg-inkt)' }}>
        <div style={{ padding: '16px 22px 12px', borderBottom: '1px solid rgba(0,0,0,0.08)', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 260px' }}>
            <div style={{ fontFamily: 'var(--pg-serif)', fontSize: 20, fontWeight: 700 }}>Veiligheidsplan</div>
            <div style={klein}>{ingevuld} van {ALLE_VELDEN.length} velden ingevuld. Wat op de tekening staat neemt het plan vanzelf over.</div>
          </div>
          {voorstellen > 0 && <button style={AS.btnSm} onClick={() => wijzig(vulVoorstellen(p, feiten))} title="Vult elk leeg veld waar een voorstel voor is. Lees ze daarna na en pas ze aan.">Vul {voorstellen} lege {voorstellen === 1 ? 'veld' : 'velden'} met een voorstel</button>}
          <button style={{ ...AS.btnSm, background: 'var(--pg-inkt)', color: 'var(--pg-papier)', border: '1px solid var(--pg-inkt)', padding: '7px 14px' }} disabled={bezig} onClick={pdf}>{bezig ? 'PDF wordt gemaakt…' : 'Maak PDF'}</button>
          <button style={{ ...AS.btnSm, padding: '7px 12px' }} disabled={bezig} onClick={sluit}>Sluit</button>
        </div>
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <div style={{ width: 230, flex: '0 0 auto', borderRight: '1px solid rgba(0,0,0,0.08)', padding: '10px 8px', overflowY: 'auto', background: 'rgba(0,0,0,0.015)' }}>
            {HOOFDSTUKKEN.map((x, i) => {
              const n = x.velden.filter(v => !isLeeg(p[v.id])).length, klaar = n === x.velden.length
              return (
                <button key={x.id} onClick={() => setActief(x.id)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, color: 'var(--pg-inkt)', background: x.id === actief ? 'color-mix(in srgb, var(--pg-accent) 13%, transparent)' : 'transparent', fontWeight: x.id === actief ? 600 : 400 }}>
                  <span style={{ flex: 1 }}>{i + 1}. {x.titel}</span>
                  <span style={{ fontSize: 10.5, color: klaar ? '#2e6b3a' : '#a39d8c', whiteSpace: 'nowrap' }}>{klaar ? '✓' : `${n}/${x.velden.length}`}</span>
                </button>
              )
            })}
            <div style={{ borderTop: '1px solid rgba(0,0,0,0.08)', margin: '10px 4px 0', padding: '10px 6px 0' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#777162', marginBottom: 6 }}>In de PDF</div>
              <label style={{ ...klein, display: 'flex', gap: 6, alignItems: 'flex-start', cursor: 'pointer', marginBottom: 6 }}><input type="checkbox" checked={metTekening} onChange={e => setMetTekening(e.target.checked)} /> Situatietekening als bijlage</label>
              <label style={{ ...klein, display: 'flex', gap: 6, alignItems: 'flex-start', cursor: 'pointer' }}><input type="checkbox" checked={metControle} onChange={e => setMetControle(e.target.checked)} /> Uitkomst van de gemeentecheck{openPunten > 0 ? ` (nu ${openPunten} open)` : ''}</label>
            </div>
          </div>
          <div key={h.id} style={{ flex: 1, overflowY: 'auto', padding: '18px 24px 24px' }}>
            <div style={{ fontFamily: 'var(--pg-serif)', fontSize: 18, fontWeight: 700, marginBottom: 12 }}>{idx + 1}. {h.titel}</div>
            {h.feiten && <FeitenBlok blokken={h.feiten(feiten)} />}
            {h.velden.map(v => <VeldInvoer key={v.id} v={v} waarde={p[v.id]} voorstel={voorstelVan(v, feiten)} zet={w => wijzig({ ...p, [v.id]: w })} />)}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
              {idx > 0 ? <button style={AS.btnSm} onClick={() => setActief(HOOFDSTUKKEN[idx - 1].id)}>Vorige</button> : <span />}
              {idx < HOOFDSTUKKEN.length - 1 && <button style={AS.btnSm} onClick={() => setActief(HOOFDSTUKKEN[idx + 1].id)}>Volgende: {HOOFDSTUKKEN[idx + 1].titel}</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
