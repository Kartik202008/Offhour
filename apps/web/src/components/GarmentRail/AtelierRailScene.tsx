'use client';

import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { ProductDetail } from '@offhour/shared';
import { HangingGarment3D } from './HangingGarment3D';

interface AtelierRailSceneProps {
  products: ProductDetail[];
  activeIndex: number;
  dragOffsetRef: React.MutableRefObject<number>;
  hoveredIndex: number | null;
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
  reducedMotion: boolean;
}

const RAIL_Y = 1.24;
const RAIL_SPACING = 1.62;
const RAIL_RADIUS = 0.028;

/**
 * Generates subtle warm limewash plaster wall texture so the studio backdrop
 * feels tactile and architectural rather than a flat solid hex.
 */
function createPlasterTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 512, 512);
    grad.addColorStop(0, '#f3efe7');
    grad.addColorStop(0.55, '#ece6dc');
    grad.addColorStop(1, '#e1d9cc');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle organic limewash clouds
    for (let i = 0; i < 65; i++) {
      const cx = (i * 137) % 512;
      const cy = (i * 223) % 512;
      const r = 45 + (i % 5) * 28;
      const rad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      const tone = i % 2 === 0 ? 'rgba(255, 252, 246, 0.14)' : 'rgba(182, 170, 152, 0.11)';
      rad.addColorStop(0, tone);
      rad.addColorStop(1, 'rgba(236, 230, 220, 0)');
      ctx.fillStyle = rad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft diagonal morning window light shafts
    ctx.save();
    ctx.translate(160, 0);
    ctx.rotate(0.42);
    const beam1 = ctx.createLinearGradient(0, 0, 240, 0);
    beam1.addColorStop(0, 'rgba(255, 253, 247, 0)');
    beam1.addColorStop(0.45, 'rgba(255, 253, 247, 0.24)');
    beam1.addColorStop(1, 'rgba(255, 253, 247, 0)');
    ctx.fillStyle = beam1;
    ctx.fillRect(0, -160, 240, 900);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function AtelierRailScene({
  products,
  activeIndex,
  dragOffsetRef,
  hoveredIndex,
  onHover,
  onSelect,
  reducedMotion,
}: AtelierRailSceneProps) {
  const carriageRef = useRef<THREE.Group>(null);
  const currentXRef = useRef(0);
  const railVelocityRef = useRef(0);

  const plasterTex = useMemo(() => createPlasterTexture(), []);

  useEffect(() => {
    return () => {
      plasterTex.dispose();
    };
  }, [plasterTex]);

  const railTotalLength = Math.max(12, products.length * RAIL_SPACING + 9.5);
  const leftEndX = -RAIL_SPACING * 2.2;
  const rightEndX = products.length * RAIL_SPACING + 2.4;

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.04);
    const carriage = carriageRef.current;
    if (!carriage) return;

    // Active garment rests slightly right-of-center so editorial title has calm plaster space on left
    const heroOffset = 0.28;
    const targetX = -activeIndex * RAIL_SPACING + heroOffset + dragOffsetRef.current;
    const prevX = currentXRef.current;
    const smoothing = reducedMotion ? 1 : 1 - Math.exp(-6.2 * dt);
    currentXRef.current = THREE.MathUtils.lerp(currentXRef.current, targetX, smoothing);

    const instantVel = dt > 0.0001 ? (currentXRef.current - prevX) / dt : 0;
    railVelocityRef.current = THREE.MathUtils.lerp(railVelocityRef.current, instantVel, 0.25);

    carriage.position.x = currentXRef.current;

    // Gentle parallax breathing based on pointer position + aspect-aware framing
    const aspect = state.size.width / Math.max(1, state.size.height);
    const baseZ = aspect < 0.7 ? 10.6 : aspect < 1.2 ? 8.5 : 6.9;
    const baseY = aspect < 0.7 ? 0.14 : 0.34;
    const lookX = aspect < 0.7 ? 0.22 : 0.26;
    const lookY = aspect < 0.7 ? -0.1 : 0.12;

    if (!reducedMotion) {
      const targetCamX = state.pointer.x * 0.14;
      const targetCamY = baseY + state.pointer.y * 0.06;
      state.camera.position.x = THREE.MathUtils.lerp(state.camera.position.x, targetCamX, 0.05);
      state.camera.position.y = THREE.MathUtils.lerp(state.camera.position.y, targetCamY, 0.05);
      state.camera.position.z = THREE.MathUtils.lerp(state.camera.position.z, baseZ, 0.08);
    } else {
      state.camera.position.set(0, baseY, baseZ);
    }
    state.camera.lookAt(lookX, lookY, 0);
  });

  return (
    <>
      <color attach="background" args={['#efeae1']} />
      <fog attach="fog" args={['#ebe5da', 10, 22]} />

      {/* Warm north-window studio lighting */}
      <hemisphereLight args={['#fbf8f3', '#cdc2b2', 1.45]} />
      <directionalLight
        position={[-4.8, 5.4, 5.8]}
        intensity={1.75}
        color="#fffaf2"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-6.5}
        shadow-camera-right={6.5}
        shadow-camera-top={4.5}
        shadow-camera-bottom={-4.5}
        shadow-camera-near={1}
        shadow-camera-far={20}
        shadow-bias={-0.0004}
        shadow-radius={4}
      />
      <directionalLight position={[4.5, 2.2, 3.2]} intensity={0.45} color="#efe3d2" />

      {/* Limewash plaster back wall receiving crisp soft garment shadows */}
      <mesh position={[0.4, 0.4, -2.6]} receiveShadow>
        <planeGeometry args={[28, 14]} />
        <meshStandardMaterial
          map={plasterTex}
          color="#f3eee6"
          roughness={0.96}
          metalness={0}
        />
      </mesh>

      {/* Honed travertine floor plane far beneath rail */}
      <mesh position={[0, -2.35, -0.5]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[30, 14]} />
        <meshStandardMaterial color="#e4ddd0" roughness={0.9} metalness={0.01} />
      </mesh>

      {/* Diagonal perspective physical garment rail (HINA-inspired architectural layout) */}
      <group rotation={[0, -0.26, 0]} position={[0, 0, -0.15]}>
        {/* Main brushed blackened-brass tubular rail bar */}
        <mesh position={[1.2, RAIL_Y, 0]} rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
          <cylinderGeometry args={[RAIL_RADIUS, RAIL_RADIUS, railTotalLength + 8, 28]} />
          <meshStandardMaterial
            color="#352d25"
            metalness={0.84}
            roughness={0.28}
          />
        </mesh>

        {/* Subtle brass highlight sleeve rings */}
        <mesh position={[-5.4, RAIL_Y, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[RAIL_RADIUS + 0.009, RAIL_RADIUS + 0.009, 0.08, 20]} />
          <meshStandardMaterial color="#8f7653" metalness={0.88} roughness={0.24} />
        </mesh>
        <mesh position={[7.4, RAIL_Y, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[RAIL_RADIUS + 0.009, RAIL_RADIUS + 0.009, 0.08, 20]} />
          <meshStandardMaterial color="#8f7653" metalness={0.88} roughness={0.24} />
        </mesh>

        {/* Architectural ceiling suspension drop rods positioned clear of header nav links */}
        <mesh position={[-5.4, RAIL_Y + 1.55, 0]} castShadow>
          <cylinderGeometry args={[0.014, 0.014, 3.1, 14]} />
          <meshStandardMaterial color="#2f2820" metalness={0.82} roughness={0.32} />
        </mesh>
        <mesh position={[7.4, RAIL_Y + 1.55, 0]} castShadow>
          <cylinderGeometry args={[0.014, 0.014, 3.1, 14]} />
          <meshStandardMaterial color="#2f2820" metalness={0.82} roughness={0.32} />
        </mesh>

        {/* Sliding rail carriage holding real garments anchored on the rail */}
        <group ref={carriageRef} position={[0, RAIL_Y, 0]}>
          {/* Subtle brass end-stop markers mounted beyond first & last hangers */}
          <mesh position={[leftEndX * 0.45, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.036, 0.036, 0.04, 16]} />
            <meshStandardMaterial color="#8f7653" metalness={0.86} roughness={0.25} />
          </mesh>
          <mesh position={[rightEndX - 1.5, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.036, 0.036, 0.04, 16]} />
            <meshStandardMaterial color="#8f7653" metalness={0.86} roughness={0.25} />
          </mesh>

          <Suspense fallback={null}>
            {products.map((product, index) => (
              <HangingGarment3D
                key={product.id}
                product={product}
                index={index}
                activeIndex={activeIndex}
                railVelocityRef={railVelocityRef}
                hoveredIndex={hoveredIndex}
                onHover={onHover}
                onSelect={onSelect}
                spacing={RAIL_SPACING}
                reducedMotion={reducedMotion}
              />
            ))}
          </Suspense>
        </group>
      </group>
    </>
  );
}
