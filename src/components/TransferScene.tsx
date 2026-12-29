import { memo, useEffect, useRef } from 'react';
import * as THREE from 'three';

export const TransferScene = memo(function TransferScene({ activity, progress, enabled, accent }: {
  activity: number; progress: number; enabled: boolean; accent: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const telemetry = useRef({ activity, progress });
  useEffect(() => { telemetry.current = { activity, progress }; }, [activity, progress]);

  useEffect(() => {
    const el = host.current;
    if (!el || !enabled) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (preference.matches) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' }); }
    catch { return; }
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
    camera.position.set(0, 0.3, 8.8);
    const core = new THREE.Group();
    scene.add(core);
    const color = new THREE.Color(accent || '#42e7db');
    const geometry = new THREE.IcosahedronGeometry(1.23, 2);
    const shell = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.24 }));
    core.add(shell);
    const inner = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 1), new THREE.MeshStandardMaterial({ color, metalness: 0.72, roughness: 0.35, emissive: color, emissiveIntensity: .16 }));
    core.add(inner);
    const rings = [1.58, 1.87, 2.12].map((radius, i) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, .012, 8, 100), new THREE.MeshBasicMaterial({ color: i === 1 ? '#a0b3ff' : color, transparent: true, opacity: .55 - i * .10 }));
      ring.rotation.set(.65 + i * .43, .25 + i * .55, i * .75);
      core.add(ring);
      return ring;
    });
    const positions = new Float32Array(180 * 3);
    for (let i = 0; i < 180; i++) {
      const a = i * 2.399963, z = 1 - 2 * (i + .5) / 180, r = 2.38 + .22 * Math.sin(i * 17);
      positions.set([r * Math.sqrt(1-z*z)*Math.cos(a), r * Math.sqrt(1-z*z)*Math.sin(a), r*z], i*3);
    }
    const pointsGeometry = new THREE.BufferGeometry();
    pointsGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(pointsGeometry, new THREE.PointsMaterial({ color, size: .038, transparent: true, opacity: .75 }));
    scene.add(points);
    scene.add(new THREE.AmbientLight('#dceaff', 1.5));
    const light = new THREE.DirectionalLight('#c9faff', 3);
    light.position.set(3, 4, 5); scene.add(light);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.domElement.setAttribute('aria-hidden', 'true');
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' });
    el.appendChild(renderer.domElement);
    let visible = true, frame = 0, last = 0, disposed = false, lost = false;
    const resize = () => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return;
      camera.aspect = width / height; camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(el); resize();
    const intersection = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? false; });
    intersection.observe(el);
    const contextLost = (event: Event) => { event.preventDefault(); lost = true; renderer.domElement.style.display = 'none'; };
    const contextRestored = () => { lost = false; renderer.domElement.style.display = 'block'; };
    renderer.domElement.addEventListener('webglcontextlost', contextLost);
    renderer.domElement.addEventListener('webglcontextrestored', contextRestored);
    const animate = (now: number) => {
      if (disposed) return;
      frame = requestAnimationFrame(animate);
      if (lost || !visible || document.hidden || preference.matches || now - last < 32) return;
      const dt = Math.min((now - last) / 1000, .06); last = now;
      const { activity, progress } = telemetry.current;
      core.rotation.y += dt * (.22 + Math.min(activity, 6) * .11);
      core.rotation.x += dt * .09;
      rings.forEach((ring, i) => { ring.rotation.z += dt * (.18 + i * .10); });
      points.rotation.y -= dt * .06;
      inner.scale.setScalar(1 + Math.min(100, Math.max(0, progress)) / 500);
      inner.material.emissiveIntensity = activity ? .32 : .12;
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(animate);
    return () => {
      disposed = true; cancelAnimationFrame(frame); resizeObserver.disconnect(); intersection.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', contextRestored);
      scene.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
          object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => material.dispose());
        }
      });
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [enabled, accent]);

  return <div ref={host} className="transfer-scene" aria-hidden="true" />;
});
