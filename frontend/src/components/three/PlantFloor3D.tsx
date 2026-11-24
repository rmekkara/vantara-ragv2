/* Interactive 2.5D plant floor: an isometric (orthographic) view of each plant with one
   block per machine, shaped by class and capped by status. Hover lifts a machine and shows
   its label; click opens it. Status colour follows ISA-101: grey unless abnormal. */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { PLANT_WORDS } from "../ui";
import { disposeScene, isDark, loop, makeRenderer, prefersReducedMotion, radialTexture, studioEnvironment } from "./scene";
import { sfx } from "../../sfx";

type M = { machine_id: string; plant: string; plant_name: string; line: string; machine_class: string; model: string; risk?: string; health_score?: number;
  pilot?: boolean; active_workflow?: { status: string } | null; data_quality?: { issues?: string[] } };

const SHAPE: Record<string, [number, number, number]> = { VMC: [1.1, 1.5, 1.1], IMM: [1.8, 0.9, 0.85], TURN: [1.5, 0.7, 0.75], GRIND: [0.6, 0.85, 0] };
const SLOT = 2.3, ROW = 2.6, PLANT_GAP = 3.2;
const C = {
  dark: { slab: 0x111923, slabEdge: 0x2a3644, body: 0x3b4755, bodyOff: 0x222b35, red: 0xff1f1f, orange: 0xff8a00, accent: 0x0a84ff, line: 0x1c2733 },
  light: { slab: 0xf7f9fb, slabEdge: 0xc9d2db, body: 0xaeb9c4, bodyOff: 0xd7dee5, red: 0xe01010, orange: 0xe07000, accent: 0x0071e3, line: 0xdfe5eb },
};

function status(m: M): "red" | "orange" | "accent" | null {
  if (m.risk === "HIGH" && !m.active_workflow) return "red";
  if (m.active_workflow) return "accent";
  if (m.risk === "MEDIUM" || m.data_quality?.issues?.length) return "orange";
  return null;
}

export default function PlantFloor3D({ machines, onSelect }: { machines: M[]; onSelect: (id: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<M | null>(null);
  const sig = useMemo(() => machines.map((m) => `${m.machine_id}:${m.risk}:${m.active_workflow?.status ?? ""}:${m.data_quality?.issues?.length ?? 0}`).join("|"), [machines]);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useEffect(() => {
    if (!canvas.current || !wrap.current || !machines.length) return;
    const pal = isDark() ? C.dark : C.light;
    const renderer = makeRenderer(canvas.current, { alpha: true, shadows: true });
    const scene = new THREE.Scene();
    studioEnvironment(renderer, scene, isDark() ? 0.5 : 0.8);
    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 400);

    // ---- layout: plants side by side, lines as rows, machines along each row
    const byPlant = new Map<string, Map<string, M[]>>();
    [...machines].sort((a, b) => a.machine_id.localeCompare(b.machine_id)).forEach((m) => {
      const p = byPlant.get(m.plant) ?? new Map<string, M[]>();
      (p.get(m.line) ?? p.set(m.line, []).get(m.line)!).push(m);
      byPlant.set(m.plant, p);
    });
    const plants = [...byPlant.entries()].sort();
    const hit: THREE.Object3D[] = [];
    const halos: THREE.Mesh[] = [];
    const lift = new Map<THREE.Object3D, number>();
    const plantLabels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
    const bodyMat = new THREE.MeshStandardMaterial({ color: pal.body, roughness: 0.42, metalness: 0.25 });
    const bodyOffMat = new THREE.MeshStandardMaterial({ color: pal.bodyOff, roughness: 0.6, metalness: 0.1 });
    const capMat = (c: number) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.55, roughness: 0.3 });
    const caps = { red: capMat(pal.red), orange: capMat(pal.orange), accent: capMat(pal.accent) };
    const haloTex = radialTexture("rgba(255,30,30,0.7)");
    const shadowTex = radialTexture("rgba(0,0,0,0.45)");
    let x0 = 0;
    const box = new THREE.Box3();
    if (labels.current) labels.current.innerHTML = "";

    for (const [code, lines] of plants) {
      const rows = [...lines.entries()].sort();
      const cols = Math.max(...rows.map(([, ms]) => ms.length));
      const w = cols * SLOT + 1.2, d = rows.length * ROW + 1.2;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), new THREE.MeshStandardMaterial({ color: pal.slab, roughness: 0.55, metalness: 0.15 }));
      slab.position.set(x0 + w / 2, -0.15, d / 2);
      slab.receiveShadow = true;
      scene.add(slab);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry), new THREE.LineBasicMaterial({ color: pal.slabEdge }));
      edges.position.copy(slab.position);
      scene.add(edges);
      box.expandByObject(slab);

      rows.forEach(([, ms], r) => {
        const z = 0.6 + r * ROW + ROW / 2;
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.6, 0.06), new THREE.MeshBasicMaterial({ color: pal.line }));
        strip.rotation.x = -Math.PI / 2;
        strip.position.set(x0 + w / 2, 0.005, z + ROW / 2 - 0.2);
        scene.add(strip);
        ms.forEach((m, i) => {
          const [sw, sh, sd] = SHAPE[m.machine_class] ?? [1, 1, 1];
          const g = new THREE.Group();
          const geo = m.machine_class === "GRIND" ? new THREE.CylinderGeometry(sw, sw, sh, 6) : new THREE.BoxGeometry(sw, sh, sd);
          const body = new THREE.Mesh(geo, m.pilot === false ? bodyOffMat : bodyMat);
          body.position.y = sh / 2;
          body.castShadow = true;
          g.add(body);
          const st = status(m);
          if (st) {
            const capGeo = m.machine_class === "GRIND" ? new THREE.CylinderGeometry(sw * 1.02, sw * 1.02, 0.08, 6) : new THREE.BoxGeometry(sw * 1.02, 0.08, (sd || sw) * 1.02);
            const cap = new THREE.Mesh(capGeo, caps[st]);
            cap.position.y = sh + 0.04;
            g.add(cap);
          }
          const sh2 = new THREE.Mesh(new THREE.PlaneGeometry(sw * 2.4, (sd || sw * 2) * 2.4), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
          sh2.rotation.x = -Math.PI / 2;
          sh2.position.y = 0.006;
          g.add(sh2);
          if (st === "red") {
            const halo = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
            halo.rotation.x = -Math.PI / 2;
            halo.position.y = 0.01;
            g.add(halo);
            halos.push(halo);
          }
          g.position.set(x0 + 0.6 + i * SLOT + SLOT / 2, 0, z);
          g.userData.machine = m;
          body.userData.group = g;
          scene.add(g);
          hit.push(body);
          lift.set(g, 0);
        });
      });

      if (labels.current) {
        const el = document.createElement("div");
        el.className = "floor3d-plant";
        el.textContent = rows.length ? `${code} · ${rows[0][1][0].plant_name.replace(/^Plant \d+ - /, "")}` : code;
        labels.current.appendChild(el);
        plantLabels.push({ el, pos: new THREE.Vector3(x0 + 0.2, 0.05, d + 0.6) });
      }
      x0 += w + PLANT_GAP;
    }

    // ---- light
    scene.add(new THREE.HemisphereLight(0xffffff, isDark() ? 0x0b1118 : 0xcfd8e2, isDark() ? 0.55 : 0.9));
    const key = new THREE.DirectionalLight(0xffffff, isDark() ? 1.6 : 2.2);
    const center = box.getCenter(new THREE.Vector3());
    const sizeV = box.getSize(new THREE.Vector3());
    key.position.set(center.x + 12, 22, center.z + 16);
    key.target.position.copy(center);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const half = Math.max(sizeV.x, sizeV.z) * 0.7;
    Object.assign(key.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 80 });
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    scene.add(key, key.target);

    // ---- isometric camera fitted to the floor
    const iso = new THREE.Vector3(1, 1.15, 1.25).normalize();
    // fit: project the floor's corners (plus machine height) into camera space and frame them exactly
    const corners: THREE.Vector3[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, 1.9]) for (const z of [box.min.z, box.max.z + 1]) corners.push(new THREE.Vector3(x, y, z));
    const fit = () => {
      const el = wrap.current!;
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h, false);
      camera.position.copy(center).addScaledVector(iso, 60);
      camera.lookAt(center);
      camera.updateMatrixWorld();
      const inv = camera.matrixWorldInverse;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of corners) {
        const p = c.clone().applyMatrix4(inv);
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      }
      const pad = 1.12, cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      let hw = ((maxX - minX) / 2) * pad, hh = ((maxY - minY) / 2) * pad;
      if (hw / hh > w / h) hh = hw / (w / h); else hw = hh * (w / h);
      Object.assign(camera, { left: cx - hw, right: cx + hw, top: cy + hh, bottom: cy - hh });
      camera.updateProjectionMatrix();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap.current);

    // ---- interaction
    const ray = new THREE.Raycaster();
    const ptr = new THREE.Vector2(9, 9);
    let hovered: THREE.Group | null = null;
    const sway = { x: 0, y: 0, tx: 0, ty: 0 };
    const onMove = (e: PointerEvent) => {
      const r = canvas.current!.getBoundingClientRect();
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      sway.tx = ptr.x * 0.12; sway.ty = ptr.y * 0.06;
    };
    const onLeave = () => { ptr.set(9, 9); sway.tx = sway.ty = 0; };
    const onClick = () => { if (hovered) { sfx.press(); selectRef.current(hovered.userData.machine.machine_id); } };
    canvas.current.addEventListener("pointermove", onMove);
    canvas.current.addEventListener("pointerleave", onLeave);
    canvas.current.addEventListener("click", onClick);

    const project = new THREE.Vector3();
    const draw = (t: number) => {
      sway.x += (sway.tx - sway.x) * 0.06; sway.y += (sway.ty - sway.y) * 0.06;
      const dir = iso.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), sway.x);
      dir.y += sway.y;
      camera.position.copy(center).addScaledVector(dir.normalize(), 60);
      camera.lookAt(center);

      ray.setFromCamera(ptr, camera);
      const g = (ray.intersectObjects(hit, false)[0]?.object.userData.group as THREE.Group) ?? null;
      if (g !== hovered) {
        hovered = g;
        canvas.current!.style.cursor = g ? "pointer" : "default";
        setHover(g ? g.userData.machine : null);
        if (g) sfx.tick();
      }
      lift.forEach((v, grp) => {
        const nv = v + ((grp === hovered ? 0.35 : 0) - v) * 0.2;
        lift.set(grp, nv);
        grp.position.y = nv;
      });
      halos.forEach((h, i) => {
        const k = 0.75 + 0.25 * Math.sin(t * 2.4 + i);
        h.scale.setScalar(0.8 + 0.35 * k);
        (h.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.5 * k;
      });
      renderer.render(scene, camera);

      const el = wrap.current;
      if (!el) return;
      for (const pl of plantLabels) {
        project.copy(pl.pos).project(camera);
        pl.el.style.transform = `translate(${((project.x + 1) / 2) * el.clientWidth}px, ${((1 - project.y) / 2) * el.clientHeight}px)`;
      }
      if (hovered && tip.current) {
        project.copy(hovered.position).setY(hovered.position.y + 2.1).project(camera);
        tip.current.style.transform = `translate(${((project.x + 1) / 2) * el.clientWidth}px, ${((1 - project.y) / 2) * el.clientHeight}px) translate(-50%, -100%)`;
      }
    };

    const still = prefersReducedMotion(); // keep hover working, but freeze pulses and sway
    const stop = loop(still ? 15 : 30, (t) => { if (still) { sway.tx = sway.ty = 0; } draw(still ? 0 : t); });
    return () => {
      stop();
      ro.disconnect();
      canvas.current?.removeEventListener("pointermove", onMove);
      canvas.current?.removeEventListener("pointerleave", onLeave);
      canvas.current?.removeEventListener("click", onClick);
      disposeScene(scene);
      scene.environment?.dispose();
      haloTex.dispose(); shadowTex.dispose();
      renderer.dispose();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const n = machines.length, high = machines.filter((m) => m.risk === "HIGH").length;
  return (
    <div ref={wrap} className="floor3d" role="img" aria-label={`3D plant floor: ${n} machines, ${high} at high risk. Use Grid view for a list of links.`}>
      <canvas ref={canvas} />
      <div ref={labels} className="floor3d-labels" aria-hidden />
      <div ref={tip} className={`floor3d-tip ${hover ? "on" : ""}`} aria-hidden>
        {hover && (<>
          <b>{hover.machine_id}</b>
          <span>{hover.model}</span>
          <span>{hover.active_workflow ? PLANT_WORDS[hover.active_workflow.status] ?? hover.active_workflow.status : hover.risk === "HIGH" ? `High risk · health ${hover.health_score}` : `Health ${hover.health_score ?? "–"}`}</span>
        </>)}
      </div>
    </div>
  );
}
