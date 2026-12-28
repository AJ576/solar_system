import * as THREE from 'three';
import { SHIP_SCALE } from '../utils/scale.js';

// Point lights fall off with distance², so shrinking the ship needs S² less intensity
const LIGHT_INTENSITY_SCALE = SHIP_SCALE * SHIP_SCALE;

/**
 * Generates a subtle equirectangular deep-space reflection map in pure JS
 * so flat-shaded low-poly facets catch clean rim highlights and stay legible
 * on shadowed sides without affecting the rest of the scene.
 */
function createSpaceEnvMap() {
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const v = 1 - y / (h - 1);
    const phi = (1 - v) * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const theta = u * Math.PI * 2;
      const dx = sinPhi * Math.cos(theta);
      const dy = cosPhi;
      const dz = sinPhi * Math.sin(theta);

      const bandCoord = dy * 0.82 + dx * 0.42 - dz * 0.38;
      const band = Math.exp(-bandCoord * bandCoord * 8.0);
      const keyDot = Math.max(0, dx * 0.45 + dy * 0.72 + dz * 0.52);
      const rimDot = Math.max(0, -dx * 0.6 + dy * 0.35 - dz * 0.72);
      const keyLobe = Math.pow(keyDot, 10.0) * 150;
      const rimLobe = Math.pow(rimDot, 4.0) * 55;

      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, 10 + band * 24 + keyLobe * 0.96 + rimLobe * 0.48);
      data[idx + 1] = Math.min(255, 15 + band * 34 + keyLobe * 0.98 + rimLobe * 0.72);
      data[idx + 2] = Math.min(255, 26 + band * 56 + keyLobe * 1.0 + rimLobe * 1.0);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Mirrors a +X half cross-section (top-center to bottom-keel) into a closed ring
 * (CW in XY viewed from +Z looking forward) for symmetric low-poly lofting.
 */
function createSymmetricRing(halfPoints) {
  const ring = [];
  for (let i = 0; i < halfPoints.length; i++) {
    ring.push({ x: halfPoints[i].x, y: halfPoints[i].y });
  }
  for (let i = halfPoints.length - 1; i >= 0; i--) {
    if (halfPoints[i].x <= 1e-6) continue;
    ring.push({ x: -halfPoints[i].x, y: halfPoints[i].y });
  }
  return ring;
}

/**
 * Builds a clean faceted low-poly lofted BufferGeometry across Z stations.
 */
function buildLoftedHullGeometry(sections, { capFront = true, capBack = true } = {}) {
  const sCount = sections.length;
  const n = sections[0].ring.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  const pushVertex = (x, y, z, u, v) => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(u, v);
    return idx;
  };

  for (let s = 0; s < sCount - 1; s++) {
    const s0 = sections[s];
    const s1 = sections[s + 1];
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const a = pushVertex(s0.ring[i].x, s0.ring[i].y, s0.z, i / n, s / (sCount - 1));
      const b = pushVertex(s0.ring[next].x, s0.ring[next].y, s0.z, (i + 1) / n, s / (sCount - 1));
      const c = pushVertex(s1.ring[next].x, s1.ring[next].y, s1.z, (i + 1) / n, (s + 1) / (sCount - 1));
      const d = pushVertex(s1.ring[i].x, s1.ring[i].y, s1.z, i / n, (s + 1) / (sCount - 1));
      indices.push(a, d, c);
      indices.push(a, c, b);
    }
  }

  const addCap = (section, flip) => {
    const { z, ring } = section;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      cx += ring[i].x;
      cy += ring[i].y;
    }
    cx /= n;
    cy /= n;
    const centerIdx = pushVertex(cx, cy, z, 0.5, 0.5);
    const ringIdx = ring.map((p) => pushVertex(p.x, p.y, z, 0.5 + p.x * 0.4, 0.5 + p.y * 0.4));
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      if (flip) indices.push(centerIdx, ringIdx[next], ringIdx[i]);
      else indices.push(centerIdx, ringIdx[i], ringIdx[next]);
    }
  };

  if (capFront) addCap(sections[0], false);
  if (capBack) addCap(sections[sCount - 1], true);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds an extruded 2D silhouette in the YZ plane, centered on X = 0.
 */
function createProfileFinGeometry(zyPoints, thickness = 0.06, bevel = 0.014) {
  const shape = new THREE.Shape();
  shape.moveTo(-zyPoints[0][0], zyPoints[0][1]);
  for (let i = 1; i < zyPoints.length; i++) {
    shape.lineTo(-zyPoints[i][0], zyPoints[i][1]);
  }
  shape.closePath();

  const depth = Math.max(0.005, thickness - bevel * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSegments: 1,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geom.translate(0, 0, -depth / 2);
  geom.rotateY(Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a horizontal extruded wing/panel plate from [x, z] points (+X side, cleanly mirrored when mirrorX is true).
 */
function createWingPlateGeometry(xzPoints, extrudeOptions, mirrorX = false) {
  const shape = new THREE.Shape();
  if (!mirrorX) {
    shape.moveTo(xzPoints[0][0], -xzPoints[0][1]);
    for (let i = 1; i < xzPoints.length; i++) {
      shape.lineTo(xzPoints[i][0], -xzPoints[i][1]);
    }
  } else {
    const last = xzPoints.length - 1;
    shape.moveTo(-xzPoints[last][0], -xzPoints[last][1]);
    for (let i = last - 1; i >= 0; i--) {
      shape.lineTo(-xzPoints[i][0], -xzPoints[i][1]);
    }
  }
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, extrudeOptions);
  geom.rotateX(-Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Procedural low-poly 3D composite spaceship using Three.js faceted geometry.
 * Aerodynamic sci-fi interceptor facing -Z (standard Three.js forward).
 *
 * @returns {{
 *   mesh: THREE.Group,
 *   thrusterGlows: THREE.Mesh[],
 *   thrusterLight: THREE.PointLight,
 *   setThrusterIntensity: (throttle: number) => void,
 *   setHeadlights: (level: number) => void
 * }}
 */
export function createSpaceship() {
  const shipGroup = new THREE.Group();
  shipGroup.name = 'Spaceship';
  const masterScale = 0.5 * SHIP_SCALE;
  shipGroup.scale.set(masterScale, masterScale, masterScale);

  const spaceEnvMap = createSpaceEnvMap();

  // --- Materials (crisp low-poly flat shading) ---
  const hullDarkMat = new THREE.MeshStandardMaterial({
    color: 0x2c3648,
    metalness: 0.62,
    roughness: 0.40,
    flatShading: true,
    envMap: spaceEnvMap,
    envMapIntensity: 0.65,
  });

  const hullLightMat = new THREE.MeshStandardMaterial({
    color: 0xdde5ef,
    metalness: 0.28,
    roughness: 0.34,
    flatShading: true,
    envMap: spaceEnvMap,
    envMapIntensity: 0.42,
  });

  const hullAccentMat = new THREE.MeshStandardMaterial({
    color: 0x6e7d94,
    metalness: 0.78,
    roughness: 0.30,
    flatShading: true,
    envMap: spaceEnvMap,
    envMapIntensity: 0.55,
  });

  const liveryMat = new THREE.MeshStandardMaterial({
    color: 0xe37c32,
    metalness: 0.20,
    roughness: 0.38,
    flatShading: true,
    envMap: spaceEnvMap,
    envMapIntensity: 0.30,
  });

  const intakeCavityMat = new THREE.MeshStandardMaterial({
    color: 0x0b0f17,
    metalness: 0.15,
    roughness: 0.85,
    flatShading: true,
  });

  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x154266,
    metalness: 0.35,
    roughness: 0.12,
    flatShading: true,
    transparent: true,
    opacity: 0.78,
    envMap: spaceEnvMap,
    envMapIntensity: 1.15,
  });

  const cockpitInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x141922,
    roughness: 0.75,
    flatShading: true,
  });

  const engineBellMat = new THREE.MeshStandardMaterial({
    color: 0x333c4d,
    metalness: 0.88,
    roughness: 0.30,
    flatShading: true,
    side: THREE.DoubleSide,
    envMap: spaceEnvMap,
    envMapIntensity: 0.70,
  });

  const engineCoreMat = new THREE.MeshStandardMaterial({
    color: 0x2b3b57,
    emissive: 0x92bbff,
    emissiveIntensity: 1.0,
    roughness: 0.25,
    metalness: 0.4,
    flatShading: true,
  });

  const headlightLensMat = new THREE.MeshStandardMaterial({
    color: 0x232c3a,
    emissive: 0xfff2dc,
    emissiveIntensity: 0,
    roughness: 0.2,
    flatShading: true,
  });

  const navLeftMat = new THREE.MeshBasicMaterial({ color: 0xff1744 });
  const navRightMat = new THREE.MeshBasicMaterial({ color: 0x00e676 });

  // Exhaust plume: additive, fades from nozzle to tip and silhouette edges
  function createFlareMaterial(color) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: 0.8 },
      },
      vertexShader: /* glsl */`
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying float vAlong;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vAlong = uv.y;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: /* glsl */`
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vAlong;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          #include <logdepthbuf_fragment>
          float t = clamp(vAlong, 0.0, 1.0);
          float lengthFade = pow(1.0 - t, 1.6);
          float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.5);
          float a = lengthFade * edgeFade * uOpacity;
          gl_FragColor = vec4(uColor * a, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  const flareOuterMat = createFlareMaterial(0x6f9dff);
  const flareInnerMat = createFlareMaterial(0xdfe9ff);

  function addMirroredPair(createMesh) {
    for (const side of [-1, 1]) {
      shipGroup.add(createMesh(side));
    }
  }

  // --- 1. Faceted Low-Poly Fuselage ---
  const fuselageSpec = [
    { z: -2.88, topY: -0.02, deckW: 0.02, deckY: -0.03, chineW: 0.04, chineY: -0.045, botW: 0.02, botY: -0.065 },
    { z: -1.75, topY:  0.17, deckW: 0.19, deckY:  0.14, chineW: 0.35, chineY:  0.02,  botW: 0.14, botY: -0.16 },
    { z: -0.85, topY:  0.26, deckW: 0.28, deckY:  0.23, chineW: 0.58, chineY:  0.04,  botW: 0.28, botY: -0.24 },
    { z:  0.40, topY:  0.30, deckW: 0.33, deckY:  0.26, chineW: 0.62, chineY:  0.04,  botW: 0.30, botY: -0.25 },
    { z:  1.45, topY:  0.16, deckW: 0.14, deckY:  0.13, chineW: 0.26, chineY:  0.02,  botW: 0.12, botY: -0.14 },
  ];
  const fuselageGeom = buildLoftedHullGeometry(
    fuselageSpec.map((s) => ({
      z: s.z,
      ring: createSymmetricRing([
        { x: 0, y: s.topY },
        { x: s.deckW, y: s.deckY },
        { x: s.chineW, y: s.chineY },
        { x: s.botW, y: s.botY },
      ]),
    }))
  );
  shipGroup.add(new THREE.Mesh(fuselageGeom, hullDarkMat));

  // --- 2. Clean Upper Armor Panels & Dorsal Spine ---
  const noseCowlGeom = buildLoftedHullGeometry([
    {
      z: -2.35,
      ring: createSymmetricRing([
        { x: 0, y: 0.095 },
        { x: 0.11, y: 0.075 },
        { x: 0.15, y: 0.03 },
        { x: 0, y: 0.01 },
      ]),
    },
    {
      z: -1.16,
      ring: createSymmetricRing([
        { x: 0, y: 0.255 },
        { x: 0.24, y: 0.23 },
        { x: 0.36, y: 0.13 },
        { x: 0, y: 0.11 },
      ]),
    },
  ]);
  shipGroup.add(new THREE.Mesh(noseCowlGeom, hullLightMat));

  // Flush nose tactical stripe
  const noseStripeGeom = createProfileFinGeometry(
    [
      [-2.20, 0.105],
      [-2.14, 0.128],
      [-1.34, 0.242],
      [-1.30, 0.218],
    ],
    0.055,
    0.004
  );
  shipGroup.add(new THREE.Mesh(noseStripeGeom, liveryMat));

  // Aft upper hull spine running cleanly between the twin nacelles
  const aftDeckGeom = buildLoftedHullGeometry([
    {
      z: 0.00,
      ring: createSymmetricRing([
        { x: 0, y: 0.325 },
        { x: 0.19, y: 0.29 },
        { x: 0.27, y: 0.21 },
        { x: 0, y: 0.17 },
      ]),
    },
    {
      z: 1.34,
      ring: createSymmetricRing([
        { x: 0, y: 0.21 },
        { x: 0.11, y: 0.18 },
        { x: 0.17, y: 0.10 },
        { x: 0, y: 0.07 },
      ]),
    },
  ]);
  shipGroup.add(new THREE.Mesh(aftDeckGeom, hullLightMat));

  const dorsalSpineGeom = createProfileFinGeometry(
    [
      [0.02, 0.26],
      [0.36, 0.35],
      [1.36, 0.23],
      [1.36, 0.16],
      [0.02, 0.20],
    ],
    0.12,
    0.018
  );
  shipGroup.add(new THREE.Mesh(dorsalSpineGeom, hullAccentMat));

  // --- 3. Faceted Low-Poly Canopy ---
  const canopySpec = [
    { z: -1.14, topY: 0.255, sideW: 0.12, sideY: 0.23 },
    { z: -0.78, topY: 0.435, sideW: 0.23, sideY: 0.25 },
    { z: -0.30, topY: 0.455, sideW: 0.23, sideY: 0.26 },
    { z:  0.04, topY: 0.315, sideW: 0.13, sideY: 0.26 },
  ];
  const canopyGeom = buildLoftedHullGeometry(
    canopySpec.map((s) => ({
      z: s.z,
      ring: createSymmetricRing([
        { x: 0, y: s.topY },
        { x: s.sideW * 0.68, y: (s.topY + s.sideY) * 0.56 },
        { x: s.sideW, y: s.sideY },
        { x: 0, y: s.sideY - 0.03 },
      ]),
    }))
  );
  shipGroup.add(new THREE.Mesh(canopyGeom, canopyMat));

  const cockpitSeat = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.36), cockpitInteriorMat);
  cockpitSeat.position.set(0, 0.28, -0.54);
  shipGroup.add(cockpitSeat);

  // --- 4. Swept Side Intakes (flowing into the engine nacelles) ---
  addMirroredPair((side) => {
    const group = new THREE.Group();
    const intakeGeom = buildLoftedHullGeometry([
      {
        z: -0.72,
        ring: [
          { x: side * 0.62, y: 0.18 },
          { x: side * 0.62 + 0.18, y: 0.08 },
          { x: side * 0.62 + 0.16, y: -0.10 },
          { x: side * 0.62, y: -0.16 },
          { x: side * 0.62 - 0.16, y: -0.10 },
          { x: side * 0.62 - 0.18, y: 0.08 },
        ],
      },
      {
        z: 0.52,
        ring: [
          { x: side * 0.56, y: 0.28 },
          { x: side * 0.56 + 0.26, y: 0.13 },
          { x: side * 0.56 + 0.24, y: -0.14 },
          { x: side * 0.56, y: -0.24 },
          { x: side * 0.56 - 0.24, y: -0.14 },
          { x: side * 0.56 - 0.26, y: 0.13 },
        ],
      },
    ]);
    group.add(new THREE.Mesh(intakeGeom, hullDarkMat));

    const throat = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.20, 0.08), intakeCavityMat);
    throat.position.set(side * 0.62, 0.01, -0.70);
    group.add(throat);

    return group;
  });

  // --- 5. Swept Delta Wings & Tactical Stripe ---
  const wingExtrudeOpts = {
    depth: 0.06,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: 0.02,
    bevelThickness: 0.02,
  };
  const mainWingPts = [
    [0.64, -0.52],
    [2.48,  0.74],
    [2.48,  1.30],
    [0.98,  1.22],
    [0.64,  1.30],
  ];
  addMirroredPair((side) => {
    const wingGeom = createWingPlateGeometry(mainWingPts, wingExtrudeOpts, side < 0);
    const wing = new THREE.Mesh(wingGeom, hullLightMat);
    wing.position.y = -0.025;
    return wing;
  });

  const stripeOpts = { depth: 0.012, bevelEnabled: false };
  const wingStripePts = [
    [0.96, -0.14],
    [2.28,  0.76],
    [2.28,  0.86],
    [0.96, -0.04],
  ];
  addMirroredPair((side) => {
    const geom = createWingPlateGeometry(wingStripePts, stripeOpts, side < 0);
    const stripe = new THREE.Mesh(geom, liveryMat);
    stripe.position.y = 0.044;
    return stripe;
  });

  // --- 6. Swept Canted Wingtip Fins & Nav Lights ---
  const wingletGeom = createProfileFinGeometry(
    [
      [0.72, 0.00],
      [1.16, 0.56],
      [1.50, 0.54],
      [1.38, 0.00],
    ],
    0.055,
    0.012
  );
  const wingletCapGeom = createProfileFinGeometry(
    [
      [1.06, 0.46],
      [1.16, 0.56],
      [1.50, 0.54],
      [1.46, 0.45],
    ],
    0.058,
    0.008
  );

  addMirroredPair((side) => {
    const group = new THREE.Group();
    const fin = new THREE.Mesh(wingletGeom, hullDarkMat);
    fin.position.set(side * 2.48, 0.01, 0);
    fin.rotation.z = -side * 0.28;
    group.add(fin);

    const cap = new THREE.Mesh(wingletCapGeom, liveryMat);
    cap.position.set(side * 2.48, 0.01, 0);
    cap.rotation.z = -side * 0.28;
    group.add(cap);
    return group;
  });

  // Port Red / Starboard Green faceted nav gems
  const navSphereGeom = new THREE.OctahedronGeometry(0.06, 0);
  const navLeftMesh = new THREE.Mesh(navSphereGeom, navLeftMat);
  navLeftMesh.position.set(-2.52, 0.025, 0.96);
  shipGroup.add(navLeftMesh);

  const navLeftLight = new THREE.PointLight(0xff1744, 0.12 * LIGHT_INTENSITY_SCALE, 1.2 * SHIP_SCALE);
  navLeftLight.position.set(-2.60, 0.025, 0.96);
  shipGroup.add(navLeftLight);

  const navRightMesh = new THREE.Mesh(navSphereGeom, navRightMat);
  navRightMesh.position.set(2.52, 0.025, 0.96);
  shipGroup.add(navRightMesh);

  const navRightLight = new THREE.PointLight(0x00e676, 0.12 * LIGHT_INTENSITY_SCALE, 1.2 * SHIP_SCALE);
  navRightLight.position.set(2.60, 0.025, 0.96);
  shipGroup.add(navRightLight);

  // --- 7. Swept Dorsal Tail Fin & Ventral Strakes ---
  const dorsalFinGeom = createProfileFinGeometry(
    [
      [0.44, 0.28],
      [1.18, 0.98],
      [1.60, 0.96],
      [1.46, 0.14],
    ],
    0.07,
    0.016
  );
  shipGroup.add(new THREE.Mesh(dorsalFinGeom, hullDarkMat));

  const dorsalCapGeom = createProfileFinGeometry(
    [
      [1.06, 0.86],
      [1.18, 0.98],
      [1.60, 0.96],
      [1.56, 0.85],
    ],
    0.074,
    0.008
  );
  shipGroup.add(new THREE.Mesh(dorsalCapGeom, liveryMat));

  const ventralStrakeGeom = createProfileFinGeometry(
    [
      [0.34, -0.20],
      [0.54, -0.43],
      [1.12, -0.43],
      [1.22, -0.20],
    ],
    0.05,
    0.01
  );
  addMirroredPair((side) => {
    const strake = new THREE.Mesh(ventralStrakeGeom, hullDarkMat);
    strake.position.set(side * 0.54, 0, 0);
    strake.rotation.z = side * 0.16;
    return strake;
  });

  // --- 8. Octagonal Twin Engine Nacelles, Bells & Plasma Plumes ---
  const engineX = 0.56;
  const engineY = 0.01;
  const engineZ = 0.96;

  const nacelleGeom = new THREE.CylinderGeometry(0.32, 0.34, 0.96, 8);
  nacelleGeom.rotateX(Math.PI / 2);

  const bellGeom = new THREE.CylinderGeometry(0.30, 0.39, 0.42, 8, 1, true);
  bellGeom.rotateX(Math.PI / 2);

  const ringGeom = new THREE.TorusGeometry(0.22, 0.042, 6, 8);
  const coreDiscGeom = new THREE.CircleGeometry(0.21, 8);

  addMirroredPair((side) => {
    const x = side * engineX;
    const group = new THREE.Group();

    const nacelle = new THREE.Mesh(nacelleGeom, hullDarkMat);
    nacelle.position.set(x, engineY, engineZ);
    nacelle.rotation.z = Math.PI / 8;
    group.add(nacelle);

    const bell = new THREE.Mesh(bellGeom, engineBellMat);
    bell.position.set(x, engineY, engineZ + 0.62);
    bell.rotation.z = Math.PI / 8;
    group.add(bell);

    const ring = new THREE.Mesh(ringGeom, engineCoreMat);
    ring.position.set(x, engineY, engineZ + 0.66);
    ring.rotation.z = Math.PI / 8;
    group.add(ring);

    const core = new THREE.Mesh(coreDiscGeom, engineCoreMat);
    core.position.set(x, engineY, engineZ + 0.50);
    core.rotation.z = Math.PI / 8;
    group.add(core);

    return group;
  });

  // --- Thruster Plasma Flare Cones ---
  function createFlareGeometry(radius, length) {
    const geom = new THREE.ConeGeometry(radius, length, 12, 1, true);
    geom.translate(0, length / 2, 0);
    geom.rotateX(Math.PI / 2);
    return geom;
  }

  const flareZ = engineZ + 0.72;
  const outerRadius = 0.33;
  const outerLength = 1.8;
  const innerRadius = 0.18;
  const innerLength = 1.28;

  const leftFlareOuter = new THREE.Mesh(createFlareGeometry(outerRadius, outerLength), flareOuterMat.clone());
  leftFlareOuter.position.set(-engineX, engineY, flareZ);
  shipGroup.add(leftFlareOuter);

  const leftFlareInner = new THREE.Mesh(createFlareGeometry(innerRadius, innerLength), flareInnerMat.clone());
  leftFlareInner.position.set(-engineX, engineY, flareZ);
  shipGroup.add(leftFlareInner);

  const rightFlareOuter = new THREE.Mesh(createFlareGeometry(outerRadius, outerLength), flareOuterMat.clone());
  rightFlareOuter.position.set(engineX, engineY, flareZ);
  shipGroup.add(rightFlareOuter);

  const rightFlareInner = new THREE.Mesh(createFlareGeometry(innerRadius, innerLength), flareInnerMat.clone());
  rightFlareInner.position.set(engineX, engineY, flareZ);
  shipGroup.add(rightFlareInner);

  const thrusterLight = new THREE.PointLight(0x8fb4ff, 1.8, 6.0);
  thrusterLight.position.set(0, 0.02, engineZ + 0.9);
  shipGroup.add(thrusterLight);

  const thrusterGlows = [leftFlareOuter, rightFlareOuter];

  // --- 9. Headlights (Visible Nose Lenses + SpotLight) ---
  const lensGeom = new THREE.BoxGeometry(0.08, 0.045, 0.04);
  addMirroredPair((side) => {
    const lens = new THREE.Mesh(lensGeom, headlightLensMat);
    lens.position.set(side * 0.19, -0.075, -1.96);
    lens.rotation.y = side * -0.18;
    return lens;
  });

  const headlight = new THREE.SpotLight(0xfff2dc, 0, 0, 0.75, 0.85, 1);
  headlight.name = 'ShipHeadlight';
  headlight.position.set(0, -0.12, -2.55);
  headlight.target.position.set(0, -1.6, -12);
  shipGroup.add(headlight);
  shipGroup.add(headlight.target);

  /** @param {number} level 0 (off) .. 1 (full) */
  function setHeadlights(level) {
    const l = Math.max(0, Number(level) || 0);
    headlight.intensity = l * 0.35;
    headlightLensMat.emissiveIntensity = Math.min(1, l) * 2.2;
  }

  /**
   * Scales flame cones, core glow & light intensity based on throttle 0..1 (or >1 when boosting).
   * @param {number} throttle 0 (idle) to 1.0 (cruise), or 2.5 (afterburner boost)
   */
  const _boostOuter = new THREE.Color(0xa9c4ff);
  const _boostInner = new THREE.Color(0xffffff);
  const _coreIdle = new THREE.Color(0x6f9dff);
  const _coreBoost = new THREE.Color(0xdbe9ff);

  const flares = [leftFlareOuter, rightFlareOuter, leftFlareInner, rightFlareInner];

  function setThrusterIntensity(throttle) {
    const off = !(Number(throttle) > 0);
    for (const flare of flares) flare.visible = !off;
    if (off) {
      thrusterLight.intensity = 0;
      engineCoreMat.emissiveIntensity = 0;
      return;
    }
    const t = Math.max(0.04, Number(throttle) || 0);

    const zScale = 0.25 + t * 1.0;
    const xyScale = 0.65 + Math.min(t, 2.0) * 0.35;

    leftFlareOuter.scale.set(xyScale, xyScale, zScale);
    rightFlareOuter.scale.set(xyScale, xyScale, zScale);

    const innerZScale = 0.2 + t * 0.85;
    const innerXYScale = 0.55 + Math.min(t, 2.0) * 0.3;

    leftFlareInner.scale.set(innerXYScale, innerXYScale, innerZScale);
    rightFlareInner.scale.set(innerXYScale, innerXYScale, innerZScale);

    const boost = THREE.MathUtils.clamp((t - 1.2) / 1.0, 0, 1);
    const outerOpacity = Math.min(1.0, 0.2 + t * 0.35);
    const innerOpacity = Math.min(1.0, 0.3 + t * 0.4);

    for (const flare of [leftFlareOuter, rightFlareOuter]) {
      flare.material.uniforms.uOpacity.value = outerOpacity;
      flare.material.uniforms.uColor.value.setHex(0x6f9dff).lerp(_boostOuter, boost);
    }
    for (const flare of [leftFlareInner, rightFlareInner]) {
      flare.material.uniforms.uOpacity.value = innerOpacity;
      flare.material.uniforms.uColor.value.setHex(0xdfe9ff).lerp(_boostInner, boost);
    }

    engineCoreMat.emissive.copy(_coreIdle).lerp(_coreBoost, boost);
    engineCoreMat.emissiveIntensity = 0.7 + Math.min(t, 2.5) * 1.05;

    thrusterLight.color.setHex(0x8fb4ff);
    thrusterLight.intensity = (0.6 + t * 1.6) * LIGHT_INTENSITY_SCALE;
    thrusterLight.distance = (10 + t * 6) * 0.5 * SHIP_SCALE;
  }

  setThrusterIntensity(0.1);

  return {
    mesh: shipGroup,
    thrusterGlows,
    thrusterLight,
    setThrusterIntensity,
    setHeadlights,
  };
}

export default createSpaceship;
