import { useEffect, useRef, useState } from "react";
import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

async function loadBytes(src: string): Promise<ArrayBuffer> {
  // The page's CSP only lets fetch reach this origin, so inline data URLs are decoded by hand.
  if (src.startsWith("data:")) {
    const bin = atob(src.slice(src.indexOf(",") + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  const res = await fetch(src);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}

// Renders an STL with three.js. Interactive: drag/touch to rotate, wheel/pinch to zoom.
// Not interactive: one still frame, taps pass through to the parent.
export default function ModelCanvas({ src, interactive }: { src: string; interactive: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let dead = false;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setState("error");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
    el.appendChild(renderer.domElement);
    const scene = new Scene();
    scene.background = new Color(0x15171c);
    scene.add(new HemisphereLight(0xffffff, 0x444450, 1.2));
    scene.add(new AmbientLight(0xffffff, 0.35));
    const key = new DirectionalLight(0xffffff, 1.6);
    scene.add(key);
    const camera = new PerspectiveCamera(40, 1, 0.01, 10000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enabled = interactive;
    const draw = () => {
      key.position.copy(camera.position).add(new Vector3(1, 2, 1));
      renderer.render(scene, camera);
    };
    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.update();
      draw();
    };
    loadBytes(src)
      .then((buf) => {
        if (dead) return;
        const geo = new STLLoader().parse(buf);
        geo.computeVertexNormals();
        geo.center();
        const mesh = new Mesh(
          geo,
          new MeshStandardMaterial({ color: 0x7aa2f7, roughness: 0.55, metalness: 0.1 }),
        );
        mesh.rotation.x = -Math.PI / 2; // STL is Z-up
        scene.add(mesh);
        const box = new Box3().setFromObject(mesh);
        const size = box.getSize(new Vector3());
        const radius = Math.max(size.length() / 2, 1e-3);
        resize(); // so the aspect is real before fitting
        // Fit the narrower of the vertical and horizontal fields of view (portrait phones).
        const vHalf = (camera.fov * Math.PI) / 360;
        const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
        const dist = radius / Math.sin(Math.min(vHalf, hHalf));
        camera.position
          .set(1, 0.8, 1)
          .normalize()
          .multiplyScalar(dist * 1.05);
        camera.near = dist / 100;
        camera.far = dist * 100;
        camera.updateProjectionMatrix();
        controls.target.copy(box.getCenter(new Vector3()));
        controls.minDistance = dist * 0.1;
        controls.maxDistance = dist * 5;
        controls.update();
        resize();
        setState("ready");
        if (interactive) loop();
      })
      .catch(() => !dead && setState("error"));
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        if (o instanceof Mesh) {
          o.geometry.dispose();
          (o.material as MeshStandardMaterial).dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [src, interactive]);
  return (
    <div ref={host} data-model-state={state} className="relative h-full w-full">
      {state !== "ready" && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-ink-3">
          {state === "error" ? "Can't show this model" : "Loading 3D model..."}
        </div>
      )}
    </div>
  );
}
