'use client'
// 3D-beeld van het terrein: het hoogtemodel van het AHN met de luchtfoto
// eroverheen, en alles wat op de tekening staat als blok op zijn eigen hoogte.
// three.js wordt pas geladen als je dit venster opent.
import { useEffect, useRef, useState } from 'react'
import type { Obj, Pt } from './types'
import { MATERIAAL } from './materialen'
import { hoeken } from './geo'
import { haalHoogte, hoogteOp, vulGaten, napTekst, type Gebied, type Hoogte } from './hoogte'

// Hoogte van een object in meters (richtwaarden, alleen voor het beeld)
const HOOG: Record<string, number> = {
  podium: 6, tribune: 4, foh: 3, dj: 2.5, pagode: 4.5, aluhal: 6, easyup: 3, stretch: 4.5, stertent: 6, tipi: 7, spiegeltent: 6,
  tent3: 3, tent3x6: 3, tent5: 3.5, tent6x12: 4, tent10x20: 5, stretchtent: 4.5,
  toilet: 2.3, toiletwagen: 2.9, urinoir: 2, mivatoilet: 2.4, aggregaat: 1.8, aggregaat_groot: 2.4, koeling: 2.6, zeecontainer: 2.6, productie: 2.6,
  bar: 1.1, glasbar: 1.1, bakkraam: 2.8, marktkraam: 2.4, ehbo: 2.6, kassa: 2.4, munten: 2.4, garderobe: 2.5, lichtmast: 9, ingang: 3, nooduitgang: 2.2, hekpoort: 2,
  container: 1.4, parasol: 2.5, boom: 4, speaker: 2, beveiliging: 2.4, backstage: 2.6,
}
const LIJN: Record<string, number> = { bouwhek: 2, dranghek: 1.1, schrikhek: 1, kabelbrug: 0.12, rijplaat: 0.06, looppad: 0.06, stroomkabel: 0.05 }
const PLAT = new Set(['terras', 'verzamel', 'parkeren', 'fietsen', 'opstelplaats', 'rolstoelplatform'])

export default function Terrein3D({ rd, gebied, objs, kleurVan, sluit }: { rd: Pt; gebied: Gebied; objs: Obj[]; kleurVan: (o: Obj) => string; sluit: () => void }) {
  const vak = useRef<HTMLDivElement>(null)
  const [staat, setStaat] = useState('Hoogte en luchtfoto ophalen…')
  const [factor, setFactor] = useState(1)
  const [bron, setBron] = useState<'dsm' | 'dtm'>('dsm')
  const [info, setInfo] = useState<{ min: number; max: number } | null>(null)
  const zet = useRef<(f: number) => void>(() => {})

  useEffect(() => {
    let weg = false, stop = () => {}
    ;(async () => {
      try {
        setStaat('Hoogte en luchtfoto ophalen…')
        const [THREE, { OrbitControls }, opp, maaiRuw] = await Promise.all([
          import('three'), import('three/examples/jsm/controls/OrbitControls.js'),
          haalHoogte(rd, gebied, bron, 300), haalHoogte(rd, gebied, 'dtm', 200),
        ])
        if (weg || !vak.current) return
        const veld: Hoogte = vulGaten(opp), maai = vulGaten(maaiRuw)
        setInfo({ min: maaiRuw.min, max: maaiRuw.max })
        const B = gebied.x2 - gebied.x1, D = gebied.y2 - gebied.y1, cx = (gebied.x1 + gebied.x2) / 2, cy = (gebied.y1 + gebied.y2) / 2, nul = maai.min
        const el = vak.current, scene = new THREE.Scene(); scene.background = new THREE.Color('#dfe7ee')
        const camera = new THREE.PerspectiveCamera(42, el.clientWidth / el.clientHeight, 1, 6000)
        camera.position.set(0, Math.max(B, D) * 0.55, Math.max(B, D) * 0.8)
        const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio)); renderer.setSize(el.clientWidth, el.clientHeight); el.appendChild(renderer.domElement)
        const besturing = new OrbitControls(camera, renderer.domElement); besturing.maxPolarAngle = Math.PI / 2 - 0.03; besturing.target.set(0, 0, 0); besturing.enableDamping = true
        scene.add(new THREE.AmbientLight(0xffffff, 1.5)); const zon = new THREE.DirectionalLight(0xffffff, 1.6); zon.position.set(-B, Math.max(B, D), -D * 0.6); scene.add(zon)

        // het terrein: één punt per meetpunt, de luchtfoto als textuur
        const groep = new THREE.Group(); scene.add(groep)
        const geo = new THREE.PlaneGeometry(B, D, veld.n - 1, veld.m - 1); geo.rotateX(-Math.PI / 2)
        const pos = geo.attributes.position
        for (let i = 0; i < pos.count; i++) pos.setY(i, veld.z[i] - nul)
        geo.computeVertexNormals()
        const px = Math.min(2048, Math.round(Math.max(B, D) * 4)), bw = Math.round(px * B / Math.max(B, D)), bh = Math.round(px * D / Math.max(B, D))
        const foto = await new THREE.TextureLoader().setCrossOrigin('anonymous').loadAsync(`https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Actueel_orthoHR&STYLES=&CRS=EPSG:28992&BBOX=${rd[0] + gebied.x1},${rd[1] - gebied.y2},${rd[0] + gebied.x2},${rd[1] - gebied.y1}&WIDTH=${bw}&HEIGHT=${bh}&FORMAT=image/jpeg`).catch(() => null)
        if (weg) { renderer.dispose(); return }
        if (foto) { foto.colorSpace = THREE.SRGBColorSpace; foto.anisotropy = 8 }
        groep.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial(foto ? { map: foto } : { color: '#9bb37a' })))

        // wat op de tekening staat
        const grond = (x: number, y: number) => (hoogteOp(maai, x, y) ?? nul) - nul
        const blok = (o: Obj, hoogte: number) => {
          const m = MATERIAAL[o.mat || ''], k = new THREE.Color(kleurVan(o) === 'none' ? '#cccccc' : kleurVan(o))
          const g = m?.rond || o.kind === 'ellipse' ? new THREE.CylinderGeometry(o.w / 2, o.w / 2, hoogte, 28) : new THREE.BoxGeometry(o.w, hoogte, o.h)
          const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: k, transparent: hoogte < 0.2, opacity: hoogte < 0.2 ? 0.7 : 1 }))
          const mx = o.x + o.w / 2, my = o.y + o.h / 2
          mesh.position.set(mx - cx, grond(mx, my) + hoogte / 2, my - cy); mesh.rotation.y = -(o.rot || 0) * Math.PI / 180
          mesh.userData.voet = grond(mx, my); mesh.userData.half = hoogte / 2; groep.add(mesh)
        }
        for (const o of objs) {
          if (o.kind === 'materiaal') blok(o, PLAT.has(o.mat || '') ? 0.08 : HOOG[o.mat || ''] ?? 1.2)
          else if (o.kind === 'partner') blok(o, 2.6)
          else if (o.kind === 'rect' || o.kind === 'ellipse') blok(o, 0.08)
          else if (o.kind === 'hek' && o.pts && MATERIAAL[o.mat || '']?.soort !== 'route') {
            const hg = LIJN[o.mat || ''] ?? 1, br = hg < 0.2 ? (o.dik ?? MATERIAAL[o.mat || '']?.breedte ?? 0.5) : 0.08, k = new THREE.Color(kleurVan(o))
            for (let i = 1; i < o.pts.length; i++) {
              const [ax, ay] = o.pts[i - 1], [bx, by] = o.pts[i], l = Math.hypot(bx - ax, by - ay); if (l < 0.05) continue
              // lange stukken in delen, zodat het hek het maaiveld volgt
              const delen = Math.max(1, Math.round(l / 6))
              for (let d = 0; d < delen; d++) {
                const mx = ax + (bx - ax) * (d + 0.5) / delen, my = ay + (by - ay) * (d + 0.5) / delen
                const mesh = new THREE.Mesh(new THREE.BoxGeometry(l / delen, hg, br), new THREE.MeshLambertMaterial({ color: k, transparent: hg > 0.5, opacity: hg > 0.5 ? 0.75 : 1 }))
                mesh.position.set(mx - cx, grond(mx, my) + hg / 2, my - cy); mesh.rotation.y = -Math.atan2(by - ay, bx - ax)
                mesh.userData.voet = grond(mx, my); mesh.userData.half = hg / 2; groep.add(mesh)
              }
            }
          } else if (o.kind === 'poly' && o.pts && o.pts.length > 2) {
            const vorm = new THREE.Shape(o.pts.map(p => new THREE.Vector2(p[0] - cx, -(p[1] - cy))))
            const g = new THREE.ShapeGeometry(vorm); g.rotateX(-Math.PI / 2)
            const c = hoeken(o), mx = c.reduce((s, p) => s + p[0], 0) / c.length, my = c.reduce((s, p) => s + p[1], 0) / c.length
            const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(kleurVan(o) === 'none' ? '#ffffff' : kleurVan(o)), transparent: true, opacity: 0.35, depthWrite: false }))
            mesh.position.y = grond(mx, my) + 0.25; mesh.userData.voet = grond(mx, my); mesh.userData.half = 0.25; groep.add(mesh)
          }
        }
        // hoogte overdrijven: het terrein rekt mee, de objecten blijven even hoog en staan op het maaiveld
        const terrein = groep.children[0] as InstanceType<typeof THREE.Mesh>
        zet.current = (f: number) => { terrein.scale.y = f; for (const k of groep.children.slice(1)) k.position.y = k.userData.voet * f + k.userData.half }
        zet.current(factor)
        setStaat('')
        let bezig = true
        const teken = () => { if (!bezig) return; besturing.update(); renderer.render(scene, camera); requestAnimationFrame(teken) }
        teken()
        const maat = () => { if (!el.clientWidth) return; camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); renderer.setSize(el.clientWidth, el.clientHeight) }
        window.addEventListener('resize', maat)
        stop = () => { bezig = false; window.removeEventListener('resize', maat); besturing.dispose(); renderer.dispose(); renderer.domElement.remove() }
        if (weg) stop()
      } catch (e) { if (!weg) setStaat((e as Error).message || 'Het 3D-beeld kan nu niet geladen worden') }
    })()
    return () => { weg = true; stop() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bron])
  useEffect(() => { zet.current(factor) }, [factor])

  const knop: React.CSSProperties = { fontFamily: 'var(--pg-sans)', fontSize: 12, fontWeight: 600, padding: '5px 10px', borderRadius: 8, border: '1px solid rgba(0,0,0,0.15)', background: '#fff', color: 'var(--pg-inkt)', cursor: 'pointer' }
  const aan: React.CSSProperties = { background: 'var(--pg-inkt)', color: 'var(--pg-papier)', border: '1px solid var(--pg-inkt)' }
  return (
    <div data-blok="terrein3d" style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,20,20,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }} onClick={sluit}>
      <div onClick={e => e.stopPropagation()} style={{ width: 'min(1200px, 100%)', height: 'min(760px, 100%)', background: 'var(--pg-kaart)', borderRadius: 16, overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.35)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid rgba(0,0,0,0.08)', flexWrap: 'wrap', fontFamily: 'var(--pg-sans)' }}>
          <b style={{ fontFamily: 'var(--pg-serif)', fontSize: 17, color: 'var(--pg-inkt)' }}>Terrein in 3D</b>
          <div style={{ display: 'flex', gap: 4 }}>
            <button style={{ ...knop, ...(bron === 'dsm' ? aan : {}) }} onClick={() => setBron('dsm')} title="Alles wat de laser raakte: gebouwen en bomen staan erop">Met bebouwing en bomen</button>
            <button style={{ ...knop, ...(bron === 'dtm' ? aan : {}) }} onClick={() => setBron('dtm')} title="Alleen de grond zelf">Alleen maaiveld</button>
          </div>
          <label style={{ fontSize: 12, color: '#777162', display: 'flex', alignItems: 'center', gap: 6 }}>Hoogte overdrijven
            <input type="range" min={1} max={10} step={1} value={factor} onChange={e => setFactor(parseInt(e.target.value))} /> <b style={{ color: 'var(--pg-inkt)', width: 24 }}>{factor}×</b></label>
          {info && <span style={{ fontSize: 12, color: '#777162' }}>Maaiveld van {napTekst(info.min)} tot {napTekst(info.max)} · verval {(info.max - info.min).toFixed(2).replace('.', ',')} m</span>}
          <button style={{ ...knop, marginLeft: 'auto' }} onClick={sluit}>Sluit</button>
        </div>
        <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
          <div ref={vak} style={{ position: 'absolute', inset: 0 }} />
          {staat && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--pg-sans)', fontSize: 14, color: '#777162' }}>{staat}</div>}
        </div>
        <div style={{ padding: '7px 14px', fontSize: 11, color: '#a39d8c', fontFamily: 'var(--pg-sans)', borderTop: '1px solid rgba(0,0,0,0.06)' }}>Slepen draait, scrollen zoomt, rechts slepen verschuift. Hoogtes uit het Actueel Hoogtebestand Nederland (AHN, PDOK), één meetpunt per halve meter. De hoogte van objecten is een richtwaarde.</div>
      </div>
    </div>
  )
}
