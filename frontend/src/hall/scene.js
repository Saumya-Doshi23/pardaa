// The 3D hall. Everything is built from the layout the server sends, so the seats you see are
// exactly the seats that can be booked. The screen is at z = 0 and the audience sits at positive z.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { makeFilm } from "./film.js";
import { personGeometry, seatGeometry } from "./seats.js";

const COLORS = {
  free: "#7f93b8",
  best: "#5fd6b4",
  sold: "#1b1d26",
  held: "#8a6fb0",
  mine: "#f0c36a",
  paid: "#2fb59b",
  hover: "#d6e4ff",
};
const SCREEN_RADIUS = 26;
const HALL_HEIGHT = 13;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function glowTexture(inner, outer) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// A cone of light on the wall: bright at the lamp, fading as it spreads up and down.
function lampTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 256;
  const g = c.getContext("2d");
  const up = g.createLinearGradient(0, 128, 0, 0);
  up.addColorStop(0, "rgba(255,196,120,0.9)");
  up.addColorStop(1, "rgba(255,196,120,0)");
  g.fillStyle = up;
  g.beginPath();
  g.moveTo(24, 128);
  g.lineTo(40, 128);
  g.lineTo(62, 0);
  g.lineTo(2, 0);
  g.fill();
  const down = g.createLinearGradient(0, 128, 0, 256);
  down.addColorStop(0, "rgba(255,196,120,0.6)");
  down.addColorStop(1, "rgba(255,196,120,0)");
  g.fillStyle = down;
  g.beginPath();
  g.moveTo(24, 128);
  g.lineTo(40, 128);
  g.lineTo(54, 256);
  g.lineTo(10, 256);
  g.fill();
  g.fillStyle = "#fff1d6";
  g.fillRect(26, 124, 12, 8);
  return new THREE.CanvasTexture(c);
}

function wallTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#1c1620";
  g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 64) {
    g.fillStyle = "#282030";
    g.fillRect(x, 0, 3, 256);
    g.fillStyle = "#120d15";
    g.fillRect(x + 3, 0, 2, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function carpetTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = "#16171f";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = Math.random() > 0.5 ? "#1d1f29" : "#101118";
    g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function labelSprite(text, { size = 64, font = 38, pill = false, color = "#f7efe6", width = size }) {
  const c = document.createElement("canvas");
  c.width = width * 2;
  c.height = size * 2;
  const g = c.getContext("2d");
  if (pill) {
    g.fillStyle = "rgba(20,8,13,0.78)";
    g.beginPath();
    g.roundRect(4, 20, c.width - 8, c.height - 40, 30);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.3)";
    g.lineWidth = 3;
    g.stroke();
  }
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `700 ${font * 2}px "Manrope Variable", system-ui, sans-serif`;
  g.fillText(text, c.width / 2, c.height / 2 + 3);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(width / 40, size / 40, 1);
  return sprite;
}

export function createHall(container, { layout, palette, title, preview = false, onPick, onHover, onMode }) {
  const touch = matchMedia("(pointer: coarse)").matches;
  // Canvas text only uses a web font once it has been asked for.
  document.fonts?.load('700 72px "Syne Variable"');
  document.fonts?.load('700 30px "Manrope Variable"');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, touch ? 2 : 2.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = preview ? "auto" : "none";
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#090407");
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 120);

  // ------------------------------------------------------------------ measurements
  const seats = layout.seats;
  const rows = layout.rows;
  const byId = new Map(seats.map((s, i) => [s.id, { ...s, index: i }]));
  const firstZ = rows[0].z;
  const lastZ = rows[rows.length - 1].z;
  const lastY = rows[rows.length - 1].y;
  const widthM = layout.width_m;
  const rowHalf = (layout.seats_per_row * 0.66 + (layout.aisle_after ? 1.1 : 0)) / 2;
  const hallHalf = Math.max(widthM / 2 + 1.5, rowHalf + 3.9);
  const backZ = lastZ + 3.2;
  const screenH = widthM / 2.35;
  const screenBottom = 1.1;
  const screenMid = screenBottom + screenH / 2;

  // ------------------------------------------------------------------ light
  // A soft room reflection so the leather and the floor catch light like real materials.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.3;
  renderer.shadowMap.enabled = !touch; // phones skip shadows to stay smooth
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.add(new THREE.HemisphereLight("#8a7aa8", "#2a1220", 0.8));
  scene.add(new THREE.AmbientLight("#6a5680", 0.8));
  const rear = new THREE.DirectionalLight("#cdd6ff", 2.2);
  rear.position.set(0, 12, lastZ + 8);
  rear.target.position.set(0, 0, firstZ);
  rear.castShadow = true;
  rear.shadow.mapSize.set(2048, 2048);
  Object.assign(rear.shadow.camera, { left: -hallHalf - 1, right: hallHalf + 1, top: 18, bottom: -18, near: 1, far: 70 });
  rear.shadow.bias = -0.0006;
  rear.shadow.normalBias = 0.03;
  scene.add(rear, rear.target);
  const screenLight = new THREE.PointLight(palette[1], 110, 34, 2);
  screenLight.position.set(0, screenMid, 3.5);
  scene.add(screenLight);
  const fillLight = new THREE.PointLight("#a9b8e8", 90, 30, 2);
  fillLight.position.set(0, 9, (firstZ + lastZ) / 2);
  scene.add(fillLight);

  // ------------------------------------------------------------------ shell
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.9, side: THREE.FrontSide });
  wallMat.map.repeat.set(Math.ceil((backZ + 2) / 3), 4);
  const wallLength = backZ + 3;
  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(wallLength, HALL_HEIGHT), wallMat);
    wall.rotation.y = -side * Math.PI / 2;
    wall.position.set(side * hallHalf, HALL_HEIGHT / 2 - 0.5, (backZ - 3) / 2);
    scene.add(wall);
  }
  const backWall = new THREE.Mesh(
    new THREE.PlaneGeometry(hallHalf * 2, HALL_HEIGHT),
    new THREE.MeshStandardMaterial({ color: "#150f19", roughness: 1 }),
  );
  backWall.rotation.y = Math.PI;
  backWall.position.set(0, HALL_HEIGHT / 2 - 0.5, backZ);
  scene.add(backWall);
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(hallHalf * 2, wallLength),
    new THREE.MeshStandardMaterial({ color: "#0d0709", roughness: 1 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, HALL_HEIGHT - 0.5, (backZ - 3) / 2);
  scene.add(ceiling);
  const stageFace = new THREE.Mesh(
    new THREE.PlaneGeometry(hallHalf * 2, HALL_HEIGHT),
    new THREE.MeshStandardMaterial({ color: "#0e080c", roughness: 1 }),
  );
  stageFace.position.set(0, HALL_HEIGHT / 2 - 0.5, -0.5);
  scene.add(stageFace);

  // Floor: one step per row, with a thin light along each step's edge.
  const carpet = carpetTexture();
  carpet.repeat.set(hallHalf * 2 * 1.5, 1.2);
  const floorMat = new THREE.MeshStandardMaterial({ map: carpet, roughness: 1 });
  const edgeMat = new THREE.MeshBasicMaterial({ color: "#4d63ff" });
  const steps = [];
  const edges = [];
  const apron = new THREE.BoxGeometry(hallHalf * 2, 0.4, firstZ - 0.2);
  apron.translate(0, -0.2, (firstZ - 0.2) / 2 - 0.4);
  steps.push(apron);
  rows.forEach((row, i) => {
    const next = i + 1 < rows.length ? rows[i + 1].z : backZ;
    const prev = i === 0 ? firstZ - 0.8 : row.z - 0.01;
    const box = new THREE.BoxGeometry(hallHalf * 2, row.y + 0.4, next - prev);
    box.translate(0, (row.y - 0.4) / 2 + 0.0, (prev + next) / 2);
    steps.push(box);
    const strip = new THREE.BoxGeometry(hallHalf * 2 - 0.2, 0.035, 0.05);
    strip.translate(0, row.y + 0.02, prev + 0.03);
    edges.push(strip);
  });
  const merged = mergeGeometries(steps);
  const floor = new THREE.Mesh(merged, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);
  for (const strip of edges) scene.add(new THREE.Mesh(strip, edgeMat));

  // Wall lamps and the light they throw.
  const lamp = lampTexture();
  const lampMat = new THREE.MeshBasicMaterial({
    map: lamp,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (const side of [-1, 1]) {
    for (let z = firstZ - 1; z < backZ - 1; z += 3.4) {
      const y = rows.reduce((best, r) => (Math.abs(r.z - z) < Math.abs(best.z - z) ? r : best), rows[0]).y + 3.3;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 4.4), lampMat);
      m.position.set(side * (hallHalf - 0.03), y + 0.3, z);
      m.rotation.y = -side * Math.PI / 2;
      scene.add(m);
    }
  }
  for (const side of [-1, 1]) {
    const light = new THREE.PointLight("#ffc890", 28, 12, 2);
    light.position.set(side * (hallHalf - 1.2), lastY / 2 + 4, (firstZ + lastZ) / 2);
    scene.add(light);
  }

  // ------------------------------------------------------------------ screen
  const film = makeFilm(palette, title);
  const filmTexture = new THREE.CanvasTexture(film.canvas);
  filmTexture.colorSpace = THREE.SRGBColorSpace;
  filmTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  filmTexture.wrapS = THREE.RepeatWrapping;
  filmTexture.repeat.x = -1; // seen from inside the curve, so flip it back
  const theta = widthM / SCREEN_RADIUS;
  const screenGeo = new THREE.CylinderGeometry(SCREEN_RADIUS, SCREEN_RADIUS, screenH, 40, 1, true, Math.PI - theta / 2, theta);
  const screen = new THREE.Mesh(screenGeo, new THREE.MeshBasicMaterial({ map: filmTexture, side: THREE.BackSide, toneMapped: false }));
  screen.position.set(0, screenMid, SCREEN_RADIUS);
  scene.add(screen);
  const screenFrame = new THREE.Mesh(
    new THREE.PlaneGeometry(widthM + 1.6, screenH + 1.2),
    new THREE.MeshBasicMaterial({ color: "#050204" }),
  );
  screenFrame.position.set(0, screenMid, -0.15);
  scene.add(screenFrame);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(widthM * 1.9, screenH * 2.6),
    new THREE.MeshBasicMaterial({
      map: glowTexture("rgba(255,255,255,0.5)", "rgba(255,255,255,0)"),
      color: palette[1],
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.5,
    }),
  );
  glow.position.set(0, screenMid, 0.4);
  scene.add(glow);

  // The projector beam: a faint pyramid of light from the back wall to the picture.
  const beamGeo = new THREE.BufferGeometry();
  const apex = new THREE.Vector3(0, HALL_HEIGHT - 2.2, backZ - 0.4);
  const corners = [
    new THREE.Vector3(-widthM / 2, screenBottom, 0.05),
    new THREE.Vector3(widthM / 2, screenBottom, 0.05),
    new THREE.Vector3(widthM / 2, screenBottom + screenH, 0.05),
    new THREE.Vector3(-widthM / 2, screenBottom + screenH, 0.05),
  ];
  const tris = [];
  for (let i = 0; i < 4; i++) tris.push(apex, corners[i], corners[(i + 1) % 4]);
  beamGeo.setFromPoints(tris);
  const beam = new THREE.Mesh(
    beamGeo,
    new THREE.MeshBasicMaterial({
      color: "#fff0dc",
      transparent: true,
      opacity: 0.02,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  scene.add(beam);
  let dust = null;
  if (!touch) {
    const count = 260;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const k = Math.random();
      const z = backZ - 0.4 - k * (backZ - 0.4);
      const spread = k;
      arr[i * 3] = (Math.random() - 0.5) * widthM * (1 - spread) + (Math.random() - 0.5) * 0.4;
      arr[i * 3 + 1] = apex.y + (screenMid - apex.y) * (1 - spread) + (Math.random() - 0.5) * screenH * (1 - spread) - 0.1;
      arr[i * 3 + 2] = z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    dust = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: "#ffe9c4", size: 0.07, map: glowTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)"), transparent: true, opacity: 0.55, depthWrite: false }),
    );
    scene.add(dust);
  }

  // ------------------------------------------------------------------ seats
  const standard = [];
  const recliner = [];
  seats.forEach((s, i) => (s.tier === "Recliner" ? recliner : standard).push(i));
  const grain = document.createElement("canvas");
  grain.width = grain.height = 128;
  const gg = grain.getContext("2d");
  gg.fillStyle = "#808080";
  gg.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2600; i++) {
    const v = 110 + Math.random() * 50;
    gg.fillStyle = `rgb(${v},${v},${v})`;
    gg.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const leather = new THREE.CanvasTexture(grain);
  leather.wrapS = leather.wrapT = THREE.RepeatWrapping;
  leather.repeat.set(3, 3);
  const seatMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.0,
    clearcoat: 0.3,
    clearcoatRoughness: 0.45,
    bumpMap: leather,
    bumpScale: 0.6,
  });
  const makeSet = (indices, footrest) => {
    const mesh = new THREE.InstancedMesh(seatGeometry(footrest), seatMat, Math.max(indices.length, 1));
    mesh.count = indices.length;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    indices.forEach((seatIndex, k) => {
      const s = seats[seatIndex];
      matrix.makeTranslation(s.x, s.y, s.z);
      mesh.setMatrixAt(k, matrix);
      mesh.setColorAt(k, new THREE.Color(COLORS.free));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
    return { mesh, indices };
  };
  const sets = [makeSet(standard, false), makeSet(recliner, true)];
  const where = new Map(); // seat id -> [set, slot]
  sets.forEach((set, si) => set.indices.forEach((seatIndex, k) => where.set(seats[seatIndex].id, [si, k])));

  const people = new THREE.InstancedMesh(
    personGeometry(),
    new THREE.MeshStandardMaterial({ color: "#150b10", roughness: 1 }),
    seats.length,
  );
  people.count = 0;
  scene.add(people);

  // Row letters and tier names.
  rows.forEach((row) => {
    for (const side of [-1, 1]) {
      const letter = labelSprite(row.row, { size: 36, font: 22, color: "#8e96ad" });
      letter.position.set(side * (rowHalf + 0.75), row.y + 0.55, row.z);
      scene.add(letter);
    }
  });
  const tierLabels = [];
  for (const tier of layout.tiers) {
    const tierRows = rows.filter((r) => r.tier === tier.name);
    const mid = tierRows[Math.floor(tierRows.length / 2)];
    const price = `₹${(tier.price / 100).toLocaleString("en-IN")}`;
    const label = labelSprite(`${tier.name}  ${price}`, { size: 46, font: 18, pill: true, width: 150 });
    label.position.set(-(rowHalf + 1.45), mid.y + 1.7, mid.z);
    label.visible = !preview;
    scene.add(label);
    tierLabels.push(label);
  }

  const halos = [];
  const haloTexture = glowTexture("rgba(255,190,80,0.95)", "rgba(255,190,80,0)");
  for (let i = 0; i < 8; i++) {
    const h = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: haloTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    h.scale.set(1.5, 1.5, 1);
    h.visible = false;
    scene.add(h);
    halos.push(h);
  }

  // ------------------------------------------------------------------ state
  let state = { sold: [], held: [], mine: [], minePaid: [], selected: [], showBest: false };
  let hovered = null;
  let hiddenSeat = null; // the seat the camera sits in
  const tmpMatrix = new THREE.Matrix4();
  const tmpColor = new THREE.Color();

  function colorOf(id) {
    const seat = byId.get(id);
    if (state.selected.includes(id) || state.mine.includes(id)) return COLORS.mine;
    if (state.minePaid.includes(id)) return COLORS.paid;
    if (state.sold.includes(id)) return COLORS.sold;
    if (state.held.includes(id)) return COLORS.held;
    if (id === hovered && !preview) return COLORS.hover;
    return state.showBest && seat.best ? COLORS.best : COLORS.free;
  }

  function paint() {
    seats.forEach((s) => {
      const [si, k] = where.get(s.id);
      sets[si].mesh.setColorAt(k, tmpColor.set(colorOf(s.id)));
    });
    sets.forEach((s) => (s.mesh.instanceColor.needsUpdate = true));
    // Silhouettes of the people already sitting down.
    let n = 0;
    for (const id of [...state.sold, ...state.held]) {
      const s = byId.get(id);
      if (!s || id === hiddenSeat) continue;
      tmpMatrix.makeTranslation(s.x, s.y, s.z);
      people.setMatrixAt(n++, tmpMatrix);
    }
    people.count = n;
    people.instanceMatrix.needsUpdate = true;
    const lit = [...new Set([...state.selected, ...state.mine])].slice(0, halos.length);
    halos.forEach((h, i) => {
      const s = byId.get(lit[i]);
      h.visible = Boolean(s) && s.id !== hiddenSeat;
      if (s) h.position.set(s.x, s.y + 0.75, s.z - 0.05);
    });
    rerender();
  }

  function setSeatHidden(seatId) {
    for (const [sid, [si, k]] of where) {
      sets[si].mesh.getMatrixAt(k, tmpMatrix);
      const s = byId.get(sid);
      const scale = sid === seatId ? 0.0001 : 1;
      tmpMatrix.makeScale(scale, scale, scale).setPosition(s.x, s.y, s.z);
      sets[si].mesh.setMatrixAt(k, tmpMatrix);
    }
    sets.forEach((s) => (s.mesh.instanceMatrix.needsUpdate = true));
    hiddenSeat = seatId;
    paint();
  }

  // ------------------------------------------------------------------ camera
  const target = new THREE.Vector3(0, 3.4, (firstZ + lastZ) / 2 - 2.5);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minPolarAngle = 0.55;
  controls.maxPolarAngle = 1.38;
  controls.minAzimuthAngle = -0.75;
  controls.maxAzimuthAngle = 0.75;
  controls.target.copy(target);
  controls.enabled = !preview;
  controls.rotateSpeed = 0.6;

  let mode = "map";
  let aspect = 1.6;
  const overviewPose = () => {
    const vfov = (camera.fov * Math.PI) / 180;
    const needWide = (hallHalf * 2 + 1) / 2 / (Math.tan(vfov / 2) * aspect);
    const needDeep = ((lastZ - firstZ) * 0.55 + screenH + 5) / 2 / Math.tan(vfov / 2);
    const portrait = aspect < 1;
    const dist = portrait ? Math.max(needWide * 0.74, needDeep * 0.8) * 1.12 : Math.max(needWide * 1.0, needDeep) * 1.08;
    const dir = (portrait ? new THREE.Vector3(0, 0.9, 0.42) : new THREE.Vector3(0, 0.72, 0.62)).normalize();
    const focus = target.clone().add(new THREE.Vector3(0, 0, 1.7));
    return { pos: focus.clone().addScaledVector(dir, dist), look: focus, fov: 45 };
  };

  let tween = null;
  let look = { yaw: 0, pitch: 0 };
  let seatEye = null;

  function flyTo(pose, seconds, lift = 0) {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = { pos: camera.position.clone(), look: seatEye ? seatEye.look.clone() : controls.target.clone(), fov: camera.fov };
    if (reduce || seconds <= 0) {
      apply(pose.pos, pose.look, pose.fov);
      tween = null;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      tween = { from, to: pose, start: performance.now(), seconds, lift, resolve };
    });
  }
  function apply(pos, lookAt, fov) {
    camera.position.copy(pos);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(lookAt);
  }

  function seatPose(seat) {
    const pos = new THREE.Vector3(seat.x, seat.y + layout.eye_height, seat.z + 0.05);
    return { pos, look: new THREE.Vector3(0, screenMid - 0.3, 0), fov: aspect < 1 ? 84 : 54 };
  }

  function setMode(next) {
    if (mode !== next) {
      mode = next;
      lampMat.opacity = next === "seat" ? 0.12 : 0.55; // the wall lamps would blow out the view from a seat
      onMode?.(next);
    }
  }

  async function viewFrom(seatId) {
    const seat = byId.get(seatId);
    if (!seat) return;
    const coming = mode === "map";
    controls.enabled = false;
    const eyeFrom = seatEye;
    look = { yaw: 0, pitch: 0 };
    setMode("seat");
    tierLabels.forEach((l) => (l.visible = false));
    if (coming) {
      // Dive to the recliner first (the close-up in the reel), then sit down and look at the screen.
      const close = {
        pos: new THREE.Vector3(seat.x + 0.35, seat.y + 1.55, seat.z + 2.1),
        look: new THREE.Vector3(seat.x, seat.y + 0.45, seat.z),
        fov: 52,
      };
      const first = flyTo(close, 1.5, 0); // reads the starting look before seatEye exists
      seatEye = { id: seatId, look: close.look.clone() };
      await first;
      if (seatEye?.id !== seatId) return;
      await flyTo(seatPose(seat), 1.3, 0);
      setSeatHidden(seatId);
    } else {
      seatEye = eyeFrom ?? { id: seatId, look: new THREE.Vector3(0, screenMid - 0.3, 0) };
      seatEye.id = seatId;
      setSeatHidden(seatId);
      await flyTo(seatPose(seat), 0.7, 0.2);
    }
    onMode?.("seat", seatId);
  }

  async function overview() {
    if (mode === "map") return;
    setSeatHidden(null);
    const from = overviewPose();
    const flight = flyTo(from, 1.5, 2.5);
    seatEye = null;
    setMode("map");
    await flight;
    controls.target.copy(target);
    controls.enabled = !preview;
    tierLabels.forEach((l) => (l.visible = !preview));
  }

  // ------------------------------------------------------------------ pointer
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let down = null;
  let dragLook = null;

  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    let best = null;
    sets.forEach((set, si) => {
      const hit = raycaster.intersectObject(set.mesh, false)[0];
      if (hit && (!best || hit.distance < best.distance)) best = { distance: hit.distance, id: seats[set.indices[hit.instanceId]].id };
    });
    return best?.id ?? null;
  }

  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (mode === "seat") dragLook = { x: e.clientX, y: e.clientY, yaw: look.yaw, pitch: look.pitch };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (preview) return;
    if (mode === "seat" && dragLook && e.buttons) {
      look.yaw = Math.max(-0.75, Math.min(0.75, dragLook.yaw - (e.clientX - dragLook.x) * 0.004));
      look.pitch = Math.max(-0.3, Math.min(0.35, dragLook.pitch + (e.clientY - dragLook.y) * 0.003));
      rerender();
      return;
    }
    if (mode !== "map" || e.pointerType === "touch") return;
    const id = pick(e.clientX, e.clientY);
    if (id !== hovered) {
      hovered = id;
      canvas.style.cursor = id ? "pointer" : "grab";
      paint();
    }
    onHover?.(id ? byId.get(id) : null, e.clientX, e.clientY);
  });
  canvas.addEventListener("pointerleave", () => {
    if (hovered) {
      hovered = null;
      paint();
      onHover?.(null);
    }
  });
  canvas.addEventListener("pointerup", (e) => {
    dragLook = null;
    if (!down || preview || mode !== "map") return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved < 7 && performance.now() - down.t < 600) {
      const id = pick(e.clientX, e.clientY);
      if (id) onPick?.(byId.get(id));
    }
    down = null;
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (mode !== "seat") return;
      e.preventDefault();
      camera.fov = Math.max(34, Math.min(76, camera.fov + e.deltaY * 0.03));
      camera.updateProjectionMatrix();
      rerender();
    },
    { passive: false },
  );

  // ------------------------------------------------------------------ loop
  let raf = 0;
  let visible = true;
  let paused = false;
  let last = 0;
  let needsRender = true;
  let clock = 0;
  function rerender() {
    needsRender = true;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (paused || !visible || document.hidden) return;
    const interval = touch ? 1000 / 30 : 1000 / 60;
    if (now - last < interval - 1) return;
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0.016;
    last = now;
    clock += dt;
    step(dt);
    paint3d();
  }

  function step(dt) {
    film.draw(clock);
    filmTexture.needsUpdate = true;
    screenLight.intensity = 100 + Math.sin(clock * 1.7) * 10 + Math.sin(clock * 5.3) * 4;
    if (dust) dust.rotation.y = Math.sin(clock * 0.1) * 0.01;
    if (tween) {
      const t = Math.min((performance.now() - tween.start) / (tween.seconds * 1000), 1);
      const e = ease(t);
      const pos = tween.from.pos.clone().lerp(tween.to.pos, e);
      pos.y += Math.sin(Math.PI * e) * tween.lift;
      const lookAt = tween.from.look.clone().lerp(tween.to.look, e);
      const fov = tween.from.fov + (tween.to.fov - tween.from.fov) * e;
      apply(pos, lookAt, fov);
      if (seatEye) seatEye.look.copy(lookAt);
      if (t >= 1) {
        const done = tween.resolve;
        tween = null;
        done();
      }
    } else if (mode === "seat" && seatEye) {
      const seat = byId.get(seatEye.id);
      const base = seatPose(seat);
      const dir = base.look.clone().sub(base.pos).normalize();
      const yawed = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), look.yaw);
      const right = new THREE.Vector3().crossVectors(yawed, new THREE.Vector3(0, 1, 0)).normalize();
      yawed.applyAxisAngle(right, look.pitch);
      camera.position.copy(base.pos);
      camera.lookAt(base.pos.clone().add(yawed.multiplyScalar(10)));
    } else if (mode === "map") {
      if (preview) {
        const pose = overviewPose();
        const sway = Math.sin(clock * 0.18) * 0.34;
        const dir = pose.pos.clone().sub(target);
        dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), sway);
        dir.y += Math.sin(clock * 0.13) * 0.6;
        camera.position.copy(target).add(dir);
        camera.lookAt(target);
      } else {
        controls.update();
      }
    }
    needsRender = false;
  }

  // A soft glow around the screen and the step lights, like the reel. Phones skip it to stay smooth.
  let composer = null;
  if (!touch && !preview) {
    const size = renderer.getSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x || 800, size.y || 500, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, target);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(size.x || 800, size.y || 500);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(size.x || 800, size.y || 500), 0.22, 0.5, 1.05));
    composer.addPass(new OutputPass());
  }
  function paint3d() {
    if (composer) composer.render();
    else renderer.render(scene, camera);
  }

  function resize() {
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 500;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    aspect = w / h;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    if (mode === "map" && !tween && !preview) {
      const pose = overviewPose();
      camera.position.copy(pose.pos);
      controls.target.copy(target);
      controls.update();
    }
    rerender();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  const seen = new IntersectionObserver((entries) => (visible = entries[0].isIntersecting));
  seen.observe(container);
  resize();
  const start = overviewPose();
  camera.position.copy(start.pos);
  camera.lookAt(target);
  paint();
  raf = requestAnimationFrame(frame);

  // Opening shot, as in the reel: straight down over the whole hall, then the camera tilts to the seats.
  function intro() {
    const end = overviewPose();
    const topDown = {
      pos: end.look.clone().add(new THREE.Vector3(0, end.pos.distanceTo(end.look) * 1.05, 0.5)),
      look: end.look.clone(),
      fov: 45,
    };
    controls.enabled = false;
    apply(topDown.pos, topDown.look, topDown.fov);
    flyTo(end, 2.8).then(() => {
      if (mode === "map") {
        controls.target.copy(target);
        controls.enabled = !preview;
      }
    });
  }
  if (!preview) intro();

  const controller = {
    update(next) {
      state = { ...state, ...next };
      paint();
    },
    viewFrom,
    overview,
    neighbour(seatId, dx, dz) {
      const s = byId.get(seatId);
      if (!s) return null;
      const rowIndex = rows.findIndex((r) => r.row === s.row) + dz;
      if (rowIndex < 0 || rowIndex >= rows.length) return null;
      const row = rows[rowIndex].row;
      if (dz === 0) {
        const n = s.number + dx;
        return byId.has(`${row}${n}`) ? `${row}${n}` : null;
      }
      let best = null;
      for (const c of seats) if (c.row === row && (!best || Math.abs(c.x - s.x) < Math.abs(best.x - s.x))) best = c;
      return best?.id ?? null;
    },
    get mode() {
      return mode;
    },
    setTicket(data) {
      film.setTicket(data);
    },
    // Where a seat is on the page right now. Used by the browser tests to click on it.
    project(seatId) {
      const s = byId.get(seatId);
      const v = new THREE.Vector3(s.x, s.y + 0.8, s.z).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    // For tests and screenshots: stop the loop and draw exactly one frame at a chosen moment.
    freeze(on = true) {
      paused = on;
    },
    renderAt(seconds) {
      clock = seconds;
      tween = null;
      step(0);
      paint3d();
    },
    finishFlight() {
      if (tween) {
        const done = tween.resolve;
        apply(tween.to.pos, tween.to.look, tween.to.fov);
        if (seatEye) seatEye.look.copy(tween.to.look);
        tween = null;
        done();
      }
    },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      seen.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const m = o.material;
        if (m) [].concat(m).forEach((x) => (x.map?.dispose?.(), x.dispose()));
      });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
  return controller;
}
