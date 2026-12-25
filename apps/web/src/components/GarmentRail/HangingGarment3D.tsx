'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import type { ProductDetail } from '@offhour/shared';
import { getCuratedMedia } from '@/lib/imagery';

interface HangingGarment3DProps {
  product: ProductDetail;
  index: number;
  activeIndex: number;
  railVelocityRef: React.MutableRefObject<number>;
  hoveredIndex: number | null;
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
  spacing: number;
  reducedMotion: boolean;
}

const SEG_X = 20;
const SEG_Y = 30;
const RAIL_RADIUS = 0.028;

/**
 * Generates a subtle procedural travertine vein texture for the shoe valet shelf.
 */
function createTravertineTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ddd5c8';
    ctx.fillRect(0, 0, 256, 128);
    for (let y = 0; y < 128; y += 2) {
      const wave = Math.sin(y * 0.19) * 6 + Math.cos(y * 0.07) * 4;
      ctx.fillStyle =
        y % 6 === 0
          ? 'rgba(176, 165, 148, 0.28)'
          : 'rgba(246, 241, 232, 0.22)';
      ctx.fillRect(0, y + (wave % 2), 256, 1.5);
    }
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle =
        i % 2 === 0 ? 'rgba(120, 110, 96, 0.08)' : 'rgba(255, 252, 246, 0.12)';
      const x = (i * 73) % 256;
      const y = (i * 41) % 128;
      ctx.fillRect(x, y, 3, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Generates a soft radial contact shadow texture for grounding footwear on travertine.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 128);
    const g1 = ctx.createRadialGradient(110, 74, 8, 110, 74, 72);
    g1.addColorStop(0, 'rgba(30, 24, 18, 0.32)');
    g1.addColorStop(1, 'rgba(30, 24, 18, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, 256, 128);

    const g2 = ctx.createRadialGradient(156, 54, 8, 156, 54, 62);
    g2.addColorStop(0, 'rgba(30, 24, 18, 0.24)');
    g2.addColorStop(1, 'rgba(30, 24, 18, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, 256, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function HangingGarment3D({
  product,
  index,
  activeIndex,
  railVelocityRef,
  hoveredIndex,
  onHover,
  onSelect,
  spacing,
  reducedMotion,
}: HangingGarment3DProps) {
  const media = useMemo(() => getCuratedMedia(product.slug, index), [product.slug, index]);
  const texture = useTexture(media.cutoutSrc);

  useEffect(() => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
  }, [texture]);

  const travertineTex = useMemo(() => {
    if (media.displayType !== 'plinth-shoes') return null;
    return createTravertineTexture();
  }, [media.displayType]);

  const contactShadowTex = useMemo(() => {
    if (media.displayType !== 'plinth-shoes') return null;
    return createContactShadowTexture();
  }, [media.displayType]);

  useEffect(() => {
    return () => {
      travertineTex?.dispose();
      contactShadowTex?.dispose();
    };
  }, [travertineTex, contactShadowTex]);

  const pivotRef = useRef<THREE.Group>(null);
  const clothMeshRef = useRef<THREE.Mesh>(null);
  const swingAngleRef = useRef(0);
  const swingVelRef = useRef(0);
  const pullRef = useRef(0);
  const yawRef = useRef(0);

  // Build sculpted cloth geometry centered so texture aligns cleanly
  const { geometry, basePositions } = useMemo(() => {
    const geom = new THREE.PlaneGeometry(media.worldWidth, media.worldHeight, SEG_X, SEG_Y);
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const base = new Float32Array(pos.array.length);

    const isShoes = media.displayType === 'plinth-shoes';
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const nx = x / (media.worldWidth * 0.5); // -1..1
      const ny = (y + media.worldHeight * 0.5) / media.worldHeight; // 0 bottom .. 1 top

      if (!isShoes) {
        // Gentle architectural drape volume: slight outward bow across torso + vertical pleat wave
        const torsoBow = (1 - nx * nx) * 0.065 * Math.sin(ny * Math.PI);
        const pleat = Math.sin(nx * Math.PI * 3.2) * 0.018 * (1 - ny * 0.72);
        const shoulderCurve = -Math.pow(Math.abs(nx), 2.2) * 0.04;
        pos.setZ(i, torsoBow + pleat + shoulderCurve);
      } else {
        // Subtle gallery tilt volume for the leather loafers silhouette
        pos.setZ(i, (1 - nx * nx) * 0.02);
      }
    }

    geom.computeVertexNormals();
    base.set(pos.array);
    return { geometry: geom, basePositions: base };
  }, [media.worldWidth, media.worldHeight, media.displayType]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const isActive = index === activeIndex;
  const isHovered = index === hoveredIndex;
  const relIndex = index - activeIndex;

  // Compute exact vertical placement so brass hook sits cleanly around rail bar
  // and loafer soles rest directly onto the travertine valet shelf top (y = -1.7325)
  const clothOffsetY =
    media.displayType === 'plinth-shoes'
      ? -1.748 + (media.anchorFracY - 0.5) * media.worldHeight
      : -(0.5 - media.anchorFracY) * media.worldHeight + RAIL_RADIUS * 0.85;

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.04);
    const pivot = pivotRef.current;
    if (!pivot) return;

    // 1. Damped pendulum physics driven by rail velocity
    const velDrive = reducedMotion ? 0 : -railVelocityRef.current * (0.28 / media.mass);
    const springK = 14.0 / media.mass;
    const damping = 3.2 + media.mass * 0.6;
    const accel = velDrive - springK * swingAngleRef.current - damping * swingVelRef.current;
    swingVelRef.current += accel * dt;
    swingAngleRef.current += swingVelRef.current * dt;

    // Clamp natural swing angle
    swingAngleRef.current = THREE.MathUtils.clamp(swingAngleRef.current, -0.18, 0.18);

    // Subtle ambient air draft
    const t = state.clock.elapsedTime;
    const breeze = reducedMotion
      ? 0
      : Math.sin(t * 0.72 + index * 1.4) * (0.008 / media.mass);

    // 2. Smooth pull-out & turn toward camera when active or hovered (HINA lift!)
    const targetPull = isHovered ? 0.34 : isActive ? 0.18 : Math.max(-0.28, -Math.abs(relIndex) * 0.1);
    const targetLift = isHovered ? 0.06 : isActive ? 0.025 : 0;
    const targetYaw = isHovered
      ? 0.22
      : isActive
      ? 0.24
      : relIndex > 0
      ? 0.44
      : 0.34;

    pullRef.current = THREE.MathUtils.lerp(pullRef.current, targetPull, 1 - Math.exp(-7 * dt));
    yawRef.current = THREE.MathUtils.lerp(yawRef.current, targetYaw, 1 - Math.exp(-6.5 * dt));

    // Slight vertical stagger gives authentic layered showroom depth
    const baseZ = -Math.abs(relIndex) * 0.04;
    pivot.position.set(index * spacing, targetLift, baseZ + pullRef.current);
    pivot.rotation.z = swingAngleRef.current + breeze;
    pivot.rotation.y = yawRef.current;
    pivot.rotation.x = THREE.MathUtils.lerp(
      pivot.rotation.x,
      isHovered ? -0.025 : 0,
      1 - Math.exp(-6 * dt)
    );

    // 3. Subtle cloth vertex hem sway (pinned rigid at top collar/hook)
    if (!reducedMotion && media.displayType !== 'plinth-shoes' && clothMeshRef.current) {
      const posAttr = geometry.attributes.position as THREE.BufferAttribute;
      const swayForce = swingVelRef.current * 0.042 + Math.sin(t * 1.05 + index * 1.8) * 0.009;
      for (let i = 0; i < posAttr.count; i++) {
        const bi = i * 3;
        const bx = basePositions[bi];
        const by = basePositions[bi + 1];
        const bz = basePositions[bi + 2];
        const vNorm = 1 - (by + media.worldHeight * 0.5) / media.worldHeight; // 0 top .. 1 hem
        const weight = Math.pow(Math.max(0, vNorm), 1.85);
        const ripple = Math.sin(bx * 2.8 + t * 1.2 + index) * 0.012 * weight;
        posAttr.setXYZ(i, bx + swayForce * 0.5 * weight, by, bz + swayForce * weight + ripple);
      }
      posAttr.needsUpdate = true;
    }
  });

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    onHover(index);
    document.body.style.cursor = 'pointer';
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    onHover(null);
    document.body.style.cursor = '';
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(index);
  };

  return (
    <group
      ref={pivotRef}
      position={[index * spacing, 0, 0]}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleClick}
    >
      {media.displayType === 'plinth-shoes' ? (
        // Architectural suspended travertine valet shelf connected to the brass rail
        <group>
          {/* Twin brushed-brass hook rings wrapping the rail bar */}
          <mesh position={[-0.68, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <torusGeometry args={[RAIL_RADIUS + 0.01, 0.009, 10, 24]} />
            <meshStandardMaterial color="#8f7653" metalness={0.86} roughness={0.28} />
          </mesh>
          <mesh position={[0.68, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <torusGeometry args={[RAIL_RADIUS + 0.01, 0.009, 10, 24]} />
            <meshStandardMaterial color="#8f7653" metalness={0.86} roughness={0.28} />
          </mesh>

          {/* Slender blackened-brass suspension rods down to valet shelf */}
          <mesh position={[-0.68, -0.87, 0]} castShadow>
            <cylinderGeometry args={[0.008, 0.008, 1.74, 12]} />
            <meshStandardMaterial color="#2f2922" metalness={0.8} roughness={0.34} />
          </mesh>
          <mesh position={[0.68, -0.87, 0]} castShadow>
            <cylinderGeometry args={[0.008, 0.008, 1.74, 12]} />
            <meshStandardMaterial color="#2f2922" metalness={0.8} roughness={0.34} />
          </mesh>

          {/* Honed travertine display slab */}
          <mesh position={[0, -1.78, 0.06]} castShadow receiveShadow>
            <boxGeometry args={[1.76, 0.095, 0.78]} />
            <meshStandardMaterial
              map={travertineTex ?? undefined}
              color="#dfd7ca"
              roughness={0.82}
              metalness={0.02}
            />
          </mesh>

          {/* Grounded contact shadow on travertine surface beneath loafers */}
          {contactShadowTex && (
            <mesh position={[0, -1.73, 0.06]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[1.5, 0.62]} />
              <meshBasicMaterial
                map={contactShadowTex}
                transparent
                depthWrite={false}
              />
            </mesh>
          )}

          {/* Brass underside cradle bar */}
          <mesh position={[0, -1.835, 0]} castShadow>
            <boxGeometry args={[1.52, 0.016, 0.06]} />
            <meshStandardMaterial color="#2a241e" metalness={0.78} roughness={0.36} />
          </mesh>

          {/* Handcrafted black calfskin loafers sitting flush on travertine */}
          <mesh
            ref={clothMeshRef}
            geometry={geometry}
            position={[0, clothOffsetY, 0.06]}
            castShadow
            receiveShadow
          >
            <meshPhysicalMaterial
              map={texture}
              alphaTest={0.32}
              side={THREE.DoubleSide}
              roughness={0.56}
              metalness={0.04}
              sheen={media.sheenStrength}
              sheenColor={media.sheenColor}
              sheenRoughness={0.48}
            />
          </mesh>
        </group>
      ) : (
        // Real hanging garment — walnut hanger + brass hook seated around the tubular bar
        <mesh
          ref={clothMeshRef}
          geometry={geometry}
          position={[0, clothOffsetY, 0]}
          castShadow
          receiveShadow
        >
          <meshPhysicalMaterial
            map={texture}
            alphaTest={0.35}
            side={THREE.DoubleSide}
            roughness={0.88}
            metalness={0.01}
            sheen={media.sheenStrength}
            sheenColor={media.sheenColor}
            sheenRoughness={0.76}
          />
        </mesh>
      )}
    </group>
  );
}
