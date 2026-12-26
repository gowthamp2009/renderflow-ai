// Interactive 3D hero for the landing page: real style preview clips playing on floating glass panels.
// Three.js is loaded lazily (dynamic import) so the rest of the page stays light; everything is disposed on unmount.
import { useEffect, useRef, useState } from 'react';

export interface HeroPreview { id: string; name: string; video: string | null; poster: string | null; accent: string; accent2: string }

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D map;
  uniform float uHasMap;
  uniform vec2 uSize;
  uniform float uRadius;
  uniform vec3 uAccent;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uOpacity;
  uniform float uBright;
  varying vec2 vUv;

  float sdRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    float d = sdRoundBox(p, uSize * 0.5, uRadius);
    float aa = 0.012;
    float mask = 1.0 - smoothstep(-aa, aa, d);
    if (mask < 0.003) discard;

    vec3 col;
    if (uHasMap > 0.5) {
      col = texture2D(map, vUv).rgb;
    } else {
      float g = vUv.y;
      col = mix(uColorB, uColorA, smoothstep(0.0, 1.0, g)) * 0.8;
      float glow = 1.0 - smoothstep(0.0, 0.6, length(vUv - vec2(0.5, 0.6)));
      col += uAccent * 0.2 * glow;
    }
    // gentle bottom shade so captions from the film stay legible and the glass reads as an object
    col *= mix(0.86, 1.0, smoothstep(0.0, 0.24, vUv.y));
    // slow glass sheen
    float band = abs(vUv.x * 0.72 + vUv.y * 0.5 - 0.62);
    float sheen = smoothstep(1.05, 0.0, band);
    col += vec3(1.0, 0.93, 0.86) * 0.05 * sheen * sheen;
    col *= uBright;
    // accent hairline rim
    float rim = smoothstep(-0.034, -0.008, d);
    vec3 lit = mix(col, uAccent + vec3(0.22), 0.7);
    col = mix(col, lit, rim);
    gl_FragColor = vec4(col, mask * uOpacity);
  }
`;

function pickThree(previews: HeroPreview[]): HeroPreview[] {
  const withVideo = previews.filter((p) => p.video);
  const pool = withVideo.length >= 1 ? withVideo : previews;
  const center = pool.find((p) => p.id === 'inside-out') || pool.find((p) => p.id === 'deep-dive') || pool[0];
  const rest = previews.filter((p) => p.id !== center?.id);
  const left = rest.find((p) => p.id === 'tall-tale') || rest[0];
  const right = rest.find((p) => p.id === 'deep-dive' && p.id !== left?.id) || rest.find((p) => p.id !== left?.id) || rest[0];
  const out = [center, left, right].filter(Boolean) as HeroPreview[];
  // Ensure unique slots even if fewer previews exist
  while (out.length < 3) {
    const fill = previews[out.length % Math.max(1, previews.length)];
    if (!fill) break;
    out.push({ ...fill, video: null });
  }
  return out;
}

export default function Hero3D({ previews, lowPower = false }: { previews: HeroPreview[]; lowPower?: boolean }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = previews.map((p) => `${p.id}:${p.video || ''}`).join('|');

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;
    let cleanup: () => void = () => {};
    setReady(false);
    setFailed(false);

    (async () => {
      try {
        const THREE = await import('three');
        if (disposed || !mountRef.current) return;

        let renderer: import('three').WebGLRenderer;
        try {
          renderer = new THREE.WebGLRenderer({ antialias: !lowPower, alpha: true, powerPreference: lowPower ? 'low-power' : 'high-performance' });
        } catch (e) {
          console.warn('[hero] WebGL unavailable', e);
          setFailed(true);
          return;
        }
        renderer.setClearColor(0x000000, 0);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1 : 1.6));
        const canvas = renderer.domElement;
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'width:100%;height:100%;display:block;';
        mount.appendChild(canvas);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
        camera.position.set(0, 0, 8.8);

        const group = new THREE.Group();
        scene.add(group);

        const hidden = document.createElement('div');
        hidden.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9999px;';
        mount.appendChild(hidden);

        const chosen = pickThree(previews);
        const PANEL_W = 2.2, PANEL_H = 3.9;
        type Vid = HTMLVideoElement | null;
        const videos: Vid[] = [null, null, null];
        const textures: (import('three').Texture | null)[] = [null, null, null];
        const disposables: { dispose: () => void }[] = [];

        const geo = new THREE.PlaneGeometry(PANEL_W, PANEL_H, 1, 1);
        disposables.push(geo);

        const slots = [
          { x: 0, y: 0.04, z: 0.75, ry: 0, rz: -0.018, scale: 1.0, bright: 1.0 },
          { x: -2.12, y: 0.02, z: -0.25, ry: 0.4, rz: 0.03, scale: 0.8, bright: 0.86 },
          { x: 2.12, y: -0.06, z: -0.25, ry: -0.4, rz: -0.03, scale: 0.8, bright: 0.86 },
        ];

        const panels: { mesh: import('three').Mesh; material: import('three').ShaderMaterial; baseY: number; slot: typeof slots[number] }[] = [];

        chosen.forEach((pv, i) => {
          const slot = slots[i];
          const hasVideo = !!pv.video;
          const material = new THREE.ShaderMaterial({
            vertexShader: VERT,
            fragmentShader: FRAG,
            transparent: true,
            depthWrite: false,
            uniforms: {
              map: { value: null },
              uHasMap: { value: hasVideo ? 0 : 0 },
              uSize: { value: new THREE.Vector2(PANEL_W, PANEL_H) },
              uRadius: { value: 0.17 },
              uAccent: { value: new THREE.Color(pv.accent || '#ffb454') },
              uColorA: { value: new THREE.Color(pv.accent2 || '#ffd166') },
              uColorB: { value: new THREE.Color(pv.accent || '#ff8a3d') },
              uOpacity: { value: 0.97 },
              uBright: { value: slot.bright },
            },
          });
          disposables.push(material);
          const mesh = new THREE.Mesh(geo, material);
          mesh.position.set(slot.x, slot.y, slot.z);
          mesh.rotation.y = slot.ry;
          mesh.rotation.z = slot.rz;
          mesh.scale.setScalar(slot.scale);
          mesh.renderOrder = 3 - i;
          group.add(mesh);
          panels.push({ mesh, material, baseY: slot.y, slot });

          if (hasVideo && pv.video) {
            const v = document.createElement('video');
            v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
            (v as HTMLVideoElement & { disablePictureInPicture?: boolean }).disablePictureInPicture = true;
            v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
            v.src = pv.video;
            v.style.cssText = 'width:2px;height:2px;';
            hidden.appendChild(v);
            videos[i] = v;
            const tex = new THREE.VideoTexture(v);
            tex.colorSpace = THREE.NoColorSpace;
            tex.minFilter = THREE.LinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.generateMipmaps = false;
            tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
            let used = false;
            const useVideo = () => {
              if (disposed || used) return;
              used = true;
              textures[i] = tex;
              material.uniforms.map.value = tex;
              material.uniforms.uHasMap.value = 1;
            };
            v.addEventListener('loadeddata', () => { useVideo(); v.play().catch(() => { /* autoplay blocked: keep the frame */ }); });
            v.addEventListener('canplay', () => { useVideo(); });
            v.addEventListener('error', () => { if (!used) { tex.dispose(); material.uniforms.uHasMap.value = 0; } });
            v.load();
          }
        });

        // Soft drifting dust/embers for depth
        const PCOUNT = lowPower ? 90 : 220;
        const pos = new Float32Array(PCOUNT * 3);
        for (let i = 0; i < PCOUNT; i++) {
          pos[i * 3] = (Math.random() - 0.5) * 11;
          pos[i * 3 + 1] = (Math.random() - 0.5) * 7;
          pos[i * 3 + 2] = -1.5 - Math.random() * 4.5;
        }
        const pgeo = new THREE.BufferGeometry();
        pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pmat = new THREE.PointsMaterial({ color: 0xffd2a1, size: 0.035, transparent: true, opacity: 0.5, depthWrite: false, sizeAttenuation: true });
        const points = new THREE.Points(pgeo, pmat);
        scene.add(points);
        disposables.push(pgeo, pmat);

        let vw = 1, vh = 1;
        const resize = () => {
          const r = mount.getBoundingClientRect();
          vw = Math.max(1, Math.floor(r.width)); vh = Math.max(1, Math.floor(r.height));
          renderer.setSize(vw, vh, false);
          camera.aspect = vw / vh;
          camera.updateProjectionMatrix();
          const aspect = camera.aspect;
          // On narrow viewports keep only the centre panel so nothing is awkwardly clipped
          const showSides = aspect >= 1.02;
          panels[1] && (panels[1].mesh.visible = showSides);
          panels[2] && (panels[2].mesh.visible = showSides);
          if (aspect < 1.02) camera.position.z = 8.8 + (1.02 - aspect) * 3.2;
          else camera.position.z = 8.8;
        };
        resize();
        const ro = new ResizeObserver(resize);
        ro.observe(mount);

        const target = { x: 0, y: 0 };
        const pointer = { x: 0, y: 0 };
        const onPointer = (e: PointerEvent) => {
          target.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
          target.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
        };
        const onLeave = () => { target.x = 0; target.y = 0; };
        window.addEventListener('pointermove', onPointer, { passive: true });
        document.addEventListener('pointerleave', onLeave);

        let visible = true;
        const io = new IntersectionObserver((entries) => { visible = !!entries[0]?.isIntersecting; }, { threshold: 0.02 });
        io.observe(mount);

        let raf = 0;
        let last = 0;
        const minStep = lowPower ? 1000 / 30 : 0;
        const start = performance.now();
        const frame = (now: number) => {
          raf = requestAnimationFrame(frame);
          if (!visible || document.hidden) return;
          if (minStep && now - last < minStep) return;
          last = now;
          const t = (now - start) / 1000;
          pointer.x += (target.x - pointer.x) * 0.055;
          pointer.y += (target.y - pointer.y) * 0.055;
          group.rotation.y = pointer.x * 0.26 + Math.sin(t * 0.21) * 0.045;
          group.rotation.x = pointer.y * 0.13 - 0.015 + Math.sin(t * 0.16) * 0.018;
          group.position.y = Math.sin(t * 0.3) * 0.035;
          for (let i = 0; i < panels.length; i++) {
            const p = panels[i];
            p.mesh.position.y = p.baseY + Math.sin(t * 0.52 + i * 1.9) * 0.055;
            p.mesh.rotation.z = p.slot.rz + Math.sin(t * 0.38 + i * 1.3) * 0.012;
          }
          points.rotation.z = t * 0.012;
          points.position.y = Math.sin(t * 0.22) * 0.12;
          renderer.render(scene, camera);
        };
        raf = requestAnimationFrame(frame);
        setReady(true);

        cleanup = () => {
          cancelAnimationFrame(raf);
          ro.disconnect();
          io.disconnect();
          window.removeEventListener('pointermove', onPointer);
          document.removeEventListener('pointerleave', onLeave);
          for (const v of videos) {
            if (!v) continue;
            try { v.pause(); v.removeAttribute('src'); v.load(); } catch { /* ignore */ }
          }
          for (const t of textures) { try { t?.dispose(); } catch { /* ignore */ } }
          for (const d of disposables) { try { d.dispose(); } catch { /* ignore */ } }
          try { renderer.dispose(); renderer.forceContextLoss(); } catch { /* ignore */ }
          try { canvas.remove(); hidden.remove(); } catch { /* ignore */ }
        };
      } catch (e) {
        console.warn('[hero] 3D hero failed to start', e);
        if (!disposed) setFailed(true);
      }
    })();

    return () => { disposed = true; cleanup(); };
  }, [key, lowPower]);

  return (
    <div className={`hero3d${ready ? ' is-ready' : ''}${failed ? ' is-failed' : ''}`}>
      <div className="hero3d-glow" aria-hidden="true" />
      <div className="hero3d-mount" ref={mountRef} aria-hidden="true" />
      {!ready && !failed && <div className="hero3d-loading" aria-hidden="true" />}
    </div>
  );
}
