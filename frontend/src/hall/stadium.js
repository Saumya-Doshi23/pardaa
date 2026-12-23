// The stadium: a cricket match at the Narendra Modi Stadium. It has the same
// controller as the cinema hall (hall/scene.js), so the booking page does not care which one it holds.
// The pitch is at the centre and every seat faces it.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { makeFilm } from "./film.js";
import { crowdGeometry, playerGeometry, stadiumSeatGeometry } from "./seats.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

const COLORS = {
  free: "#4a5fd0",
  best: "#5fd6b4",
  sold: "#1d2130",
  held: "#c9705a",
  mine: "#f0c36a",
  paid: "#2fb59b",
  hover: "#e4edff",
};
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10); // smootherstep: no jolt at either end
const lateEase = (t) => ease(Math.max(0, Math.min(1, (t - 0.25) / 0.75))); // the view turns toward the stage near the end
const UP = new THREE.Vector3(0, 1, 0);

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

function labelSprite(text, { size = 40, font = 24, color = "#dfe6f7", width = 90, pill = true }) {
  const c = document.createElement("canvas");
  c.width = width * 2;
  c.height = size * 2;
  const g = c.getContext("2d");
  if (pill) {
    g.fillStyle = "rgba(8,10,18,0.78)";
    g.beginPath();
    g.roundRect(4, 14, c.width - 8, c.height - 28, 26);
    g.fill();
    g.strokeStyle = "rgba(255,255,255,0.28)";
    g.lineWidth = 3;
    g.stroke();
  }
  g.fillStyle = color;
  g.font = `700 ${font * 2}px "Manrope Variable", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, c.width / 2, c.height / 2 + 3);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false }));
  sprite.scale.set(width / 14, size / 14, 1);
  sprite.renderOrder = 10;
  return sprite;
}

// A band of stepped terracing round the oval, between angles a0 and a1 (degrees from +z).
function terrace(bowl, base, rows, y0, rake, a0, a1, rowDepth = 1.5) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const steps = Math.ceil((a1 - a0) / 3);
  const ring = (r, y, extra) => {
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const th = THREE.MathUtils.degToRad(a0 + ((a1 - a0) * i) / steps);
      out.push([(bowl.ax + base + r * rowDepth + extra) * Math.sin(th), y, (bowl.az + base + r * rowDepth + extra) * Math.cos(th)]);
    }
    return out;
  };
  const strip = (from, to) => {
    const start = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      positions.push(...from[i], ...to[i]);
      uvs.push(i * 1.3, 0, i * 1.3, 0.4);
    }
    for (let i = 0; i < steps; i++) {
      const k = start + i * 2;
      indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  };
  for (let r = 0; r < rows; r++) {
    const y = y0 + r * rake - 0.18;
    strip(ring(r, y, -0.7), ring(r, y, 0.8)); // the tread
    strip(ring(r, y - rake, -0.7), ring(r, y, -0.7)); // the riser
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export function createStadium(container, { layout, palette, title, preview = false, onPick, onHover, onMode }) {
  const touch = matchMedia("(pointer: coarse)").matches;
  document.fonts?.load('700 72px "Syne Variable"');
  document.fonts?.load('700 30px "Manrope Variable"');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, touch ? 2 : 2.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.touchAction = preview ? "auto" : "none";
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#2a3556");
  scene.fog = new THREE.Fog("#3a4568", 320, 640);
  // A night sky: deep blue overhead, a warm city glow at the horizon, and stars.
  {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 512;
    const g = c.getContext("2d");
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, "#1c2a4a");
    gr.addColorStop(0.5, "#3a4f7a");
    gr.addColorStop(0.78, "#7d86a8");
    gr.addColorStop(0.9, "#d29a86");
    gr.addColorStop(1, "#f0b07a");
    g.fillStyle = gr;
    g.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 40; i++) {
      const a = 0.15 + Math.random() * 0.75;
      g.fillStyle = `rgba(255,255,255,${a})`;
      const r = Math.random() < 0.06 ? 1.6 : 0.8;
      g.fillRect(Math.random() * 1024, Math.random() * 270, r, r);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(540, 32, 16),
      new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false, color: "#b8bccc" }),
    );
    dome.renderOrder = -10;
    scene.add(dome);
  }

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 600);

  const seats = layout.seats;
  const byId = new Map(seats.map((s, i) => [s.id, { ...s, index: i }]));
  const bowl = layout.bowl;
  const stage = layout.stage;
  const SCALE = layout.seat_scale ?? 1.7;
  const rowsOf = new Map();
  seats.forEach((s) => {
    if (!rowsOf.has(s.row)) rowsOf.set(s.row, []);
    rowsOf.get(s.row).push(s.id);
  });
  const stageTarget = new THREE.Vector3(0, 0.8, 0);

  // ------------------------------------------------------------------ light
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.25;
  scene.add(new THREE.HemisphereLight("#8fa0d4", "#1d2336", 1.35));
  scene.add(new THREE.AmbientLight("#56628a", 1.25));
  const key = new THREE.DirectionalLight("#9fb2ff", 1.1);
  key.position.set(40, 120, 90);
  scene.add(key);

  // ------------------------------------------------------------------ the bowl
  // Poured concrete: speckle, aggregate and faint stains, tiled every few metres.
  const concreteMap = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#9a9a9c";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const v = 120 + Math.random() * 90;
      g.fillStyle = `rgba(${v},${v},${v + 4},${0.25 + Math.random() * 0.35})`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * 256, y = Math.random() * 256, r = 18 + Math.random() * 50;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(60,58,56,${0.08 + Math.random() * 0.1})`);
      gr.addColorStop(1, "rgba(60,58,56,0)");
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.strokeStyle = "rgba(40,40,44,0.5)";
    g.lineWidth = 2;
    g.strokeRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    // The real thing: swap in a patch of concrete cut from a photo of the stands once it has loaded.
    new THREE.ImageLoader().load(`${import.meta.env.BASE_URL}venue/concrete.jpg`, (img) => {
      t.image = img;
      t.needsUpdate = true;
    });
    return t;
  })();
  const concrete = new THREE.MeshStandardMaterial({ color: "#8a8da0", roughness: 0.93, map: concreteMap, bumpMap: concreteMap, bumpScale: 2 });
  const half = bowl.span / 2;
  const lower = new THREE.Mesh(terrace(bowl, bowl.base_lower, bowl.rows, 2.0, 0.85, -half, half), concrete);
  const upper = new THREE.Mesh(terrace(bowl, bowl.base_upper, bowl.rows, 11.0, 1.1, -half, half), concrete);
  concrete.side = THREE.DoubleSide;
  scene.add(lower, upper);

  // The wall between the tiers, the outer wall, and the white roof ring that makes the real stadium famous.
  function wall(base, y0, y1, color) {
    const steps = 96;
    const pos = [];
    const wuv = [];
    const idx = [];
    for (let i = 0; i <= steps; i++) {
      const th = THREE.MathUtils.degToRad(-half + (bowl.span * i) / steps);
      const x = (bowl.ax + base) * Math.sin(th);
      const z = (bowl.az + base) * Math.cos(th);
      pos.push(x, y0, z, x, y1, z);
      wuv.push(i * 0.9, 0, i * 0.9, (y1 - y0) / 4);
    }
    for (let i = 0; i < steps; i++) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(wuv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.92, map: concreteMap, bumpMap: concreteMap, bumpScale: 2, side: THREE.DoubleSide }));
    scene.add(m);
    return m;
  }
  const lowerEnd = bowl.base_lower + (bowl.rows - 1) * 1.5 + 0.8;
  const upperEnd = bowl.base_upper + (bowl.rows - 1) * 1.5 + 0.8;
  wall(bowl.base_upper - 0.9, 2.0, 11.4, "#1d2230"); // the front of the upper tier
  wall(upperEnd, 0, 11 + (bowl.rows - 1) * 1.1 + 6, "#12151f"); // outer wall
  const roofY = 11 + (bowl.rows - 1) * 1.1 + 9;
  const roofGeo = new THREE.BufferGeometry();
  {
    const steps = 96;
    const pos = [];
    const idx = [];
    for (let i = 0; i <= steps; i++) {
      const th = THREE.MathUtils.degToRad(-half + (bowl.span * i) / steps);
      const s = Math.sin(th);
      const c = Math.cos(th);
      pos.push((bowl.ax + upperEnd - 2) * s, roofY, (bowl.az + upperEnd - 2) * c);
      pos.push((bowl.ax + upperEnd + 3) * s, roofY + 1.6, (bowl.az + upperEnd + 3) * c);
    }
    for (let i = 0; i < steps; i++) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    roofGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    roofGeo.setIndex(idx);
    roofGeo.computeVertexNormals();
  }
  scene.add(new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: "#8c95ab", roughness: 0.7, side: THREE.DoubleSide })));
  // light strip along the underside of the roof, so the ring glows (bloom picks it up)
  {
    const steps = 160;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const th = THREE.MathUtils.degToRad(-half + (bowl.span * i) / steps);
      pts.push(new THREE.Vector3((bowl.ax + upperEnd - 2.2) * Math.sin(th), roofY - 0.2, (bowl.az + upperEnd - 2.2) * Math.cos(th)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, steps, 0.35, 6), new THREE.MeshBasicMaterial({ color: "#cfe0ff", toneMapped: false })));
  }

  // ------------------------------------------------------------------ the ground
  const palettes = palette.map((c) => new THREE.Color(c));
  const teamA = palettes[1];
  const teamB = palettes[2];
  const rx = bowl.ax - 1.5;
  const rz = bowl.az - 1.5;

  // Outfield: mown in broad bands, a little lighter in the middle.
  const grassMap = (() => {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 1024;
    const g = c.getContext("2d");
    for (let i = 0; i < 16; i++) {
      g.fillStyle = i % 2 ? "#2f7a34" : "#2a6e2f";
      g.fillRect(0, (i * 1024) / 16, 1024, 1024 / 16 + 1);
    }
    for (let i = 0; i < 26000; i++) {
      const v = Math.random();
      g.fillStyle = v < 0.5 ? "rgba(20,70,25,0.18)" : "rgba(120,190,90,0.12)";
      g.fillRect(Math.random() * 1024, Math.random() * 1024, 1 + Math.random() * 2, 2 + Math.random() * 4);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  })();
  const turf = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshStandardMaterial({ map: grassMap, roughness: 1, metalness: 0 }));
  turf.rotation.x = -Math.PI / 2;
  turf.scale.set(bowl.ax + 2, bowl.az + 2, 1);
  turf.position.y = -0.02;
  scene.add(turf);

  // The square: a worn strip of pitch with its creases.
  const stripMap = (() => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = "#b9a46d";
    g.fillRect(0, 0, 128, 512);
    for (let i = 0; i < 3000; i++) {
      g.fillStyle = `rgba(${90 + Math.random() * 70},${75 + Math.random() * 50},${40},0.15)`;
      g.fillRect(Math.random() * 128, Math.random() * 512, 1 + Math.random() * 3, 1 + Math.random() * 3);
    }
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = 3;
    for (const y of [62, 450]) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(128, y);
      g.stroke();
    }
    for (const y of [44, 468]) {
      g.beginPath();
      g.moveTo(14, y);
      g.lineTo(114, y);
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(3.05, 20.12), new THREE.MeshStandardMaterial({ map: stripMap, roughness: 1 }));
  strip.rotation.x = -Math.PI / 2;
  strip.position.y = 0.02;
  scene.add(strip);
  for (const end of [-1, 1]) {
    for (const dx of [-0.11, 0, 0.11]) {
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.72, 6), new THREE.MeshStandardMaterial({ color: "#f3ecd6" }));
      stump.position.set(dx, 0.38, end * 8.9);
      scene.add(stump);
    }
  }

  // The boundary: a rope, and advertising boards in front of the stands.
  const ringPoints = (ax, az, y, n = 160) => Array.from({ length: n + 1 }, (_, i) => {
    const th = (i / n) * Math.PI * 2;
    return new THREE.Vector3(ax * Math.sin(th), y, az * Math.cos(th));
  });
  scene.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ringPoints(rx - 4, rz - 4, 0.06), true), 240, 0.1, 5, true),
      new THREE.MeshBasicMaterial({ color: "#f2f2f2" }),
    ),
  );
  const boards = (() => {
    const c = document.createElement("canvas");
    c.width = 2048;
    c.height = 64;
    const g = c.getContext("2d");
    const hues = ["#e0267a", "#2f6df6", "#f2a900", "#12b5b0", "#7c5cff", "#e5483c"];
    for (let i = 0; i < 16; i++) {
      const x = (i * 2048) / 16;
      g.fillStyle = hues[i % hues.length];
      g.fillRect(x, 0, 2048 / 16 - 3, 64);
      g.fillStyle = "rgba(255,255,255,0.9)";
      g.fillRect(x + 22, 24, 2048 / 16 - 60, 16);
      g.fillStyle = "rgba(0,0,0,0.25)";
      g.fillRect(x + 46, 10, 2048 / 16 - 108, 8);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    return t;
  })();
  {
    const n = 160;
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= n; i++) {
      const th = (i / n) * Math.PI * 2;
      const x = (rx + 0.4) * Math.sin(th);
      const z = (rz + 0.4) * Math.cos(th);
      pos.push(x, 0, z, x, 1.1, z);
      uv.push(i / n, 0, i / n, 1);
    }
    for (let i = 0; i < n; i++) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: boards, side: THREE.DoubleSide, toneMapped: false })));
  }

  // Players: nine fielders, the bowler, two batters and an umpire, each a small person in kit and in
  // their own stance.
  {
    const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
    const kit = [teamA, teamB, new THREE.Color("#e8e8e0"), new THREE.Color("#1f2430")];
    const skinTones = ["#b98563", "#a1694a", "#c99877", "#8d5a3c"];
    // [x, z, who (0 fielding side, 1 batting side, 2 umpire, 3 umpire in black)], pose
    const cast = [
      [[0, 6.5, 0], "ready"], [[-1.4, 10.5, 0], "ready"], [[-11, 22, 0], "stand"], [[16, 20, 0], "throw"],
      [[-34, 9, 0], "stand"], [[34, -4, 0], "stand"], [[-24, -26, 0], "throw"], [[26, -32, 0], "stand"],
      [[4, -44, 0], "stand"], [[0.2, -9.2, 0], "bowl"], [[0.4, 9.6, 1], "ready"], [[-0.2, -10.2, 1], "ready"],
      [[2.4, -9.0, 3], "stand"],
    ];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let seed = 0;
    for (const pose of ["stand", "ready", "bowl", "throw"]) {
      const group = cast.filter((c) => c[1] === pose);
      if (!group.length) continue;
      const parts = playerGeometry(pose);
      const meshes = {
        shirt: new THREE.InstancedMesh(parts.shirt, mat("#ffffff"), group.length),
        pants: new THREE.InstancedMesh(parts.pants, mat("#ffffff"), group.length),
        skin: new THREE.InstancedMesh(parts.skin, mat("#ffffff"), group.length),
        hat: new THREE.InstancedMesh(parts.hat, mat("#ffffff"), group.length),
      };
      group.forEach(([[x, z, who]], i) => {
        const px = who === 0 && Math.abs(z) > 12 ? x * 0.95 : x;
        const pz = who === 0 && Math.abs(z) > 12 ? z * 0.95 : z;
        // batters and the keeper face the bowler; everyone else faces the batter
        const facing = who === 1 ? (pz > 0 ? Math.PI : 0) : pose === "bowl" ? (pz < 0 ? 0 : Math.PI) : Math.atan2(-px, 9.6 - pz);
        q.setFromAxisAngle(up, facing);
        m.compose(new THREE.Vector3(px, 0, pz), q, new THREE.Vector3(1, 1, 1));
        for (const k of Object.keys(meshes)) meshes[k].setMatrixAt(i, m);
        meshes.shirt.setColorAt(i, kit[who]);
        meshes.hat.setColorAt(i, who === 3 ? new THREE.Color("#111111") : kit[who === 2 ? 1 : who]);
        meshes.pants.setColorAt(i, who === 3 ? new THREE.Color("#222222") : new THREE.Color("#f4f2ec"));
        meshes.skin.setColorAt(i, new THREE.Color(skinTones[seed++ % 4]));
      });
      for (const mesh of Object.values(meshes)) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        scene.add(mesh);
      }
    }
  }

  // ------------------------------------------------------------------ the scoreboards
  const film = makeFilm(palette, title, "match");
  const wallTexture = new THREE.CanvasTexture(film.canvas);
  wallTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  wallTexture.colorSpace = THREE.SRGBColorSpace;
  const wallMat = new THREE.MeshBasicMaterial({ map: wallTexture, toneMapped: false });
  for (const a of [88, -88]) {
    const th = THREE.MathUtils.degToRad(a);
    const r = bowl.ax + upperEnd - 3;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(stage.wall_w, stage.wall_h), wallMat);
    board.position.set(r * Math.sin(th), roofY - 8, (bowl.az / bowl.ax) * r * Math.cos(th));
    board.lookAt(0, roofY - 14, 0);
    scene.add(board);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(stage.wall_w + 1.4, stage.wall_h + 1.4), new THREE.MeshBasicMaterial({ color: "#05060a" }));
    back.position.copy(board.position).addScaledVector(new THREE.Vector3(Math.sin(th), 0, Math.cos(th)).normalize(), 0.15);
    back.quaternion.copy(board.quaternion);
    scene.add(back);
  }
  const beams = [];
  const stageLight = new THREE.PointLight("#fff1dc", 1400, 260, 1.6);
  stageLight.position.set(0, 60, 0);
  scene.add(stageLight);
  const wash = new THREE.PointLight("#cfe0ff", 500, 200, 2);
  wash.position.set(0, 18, 0);
  scene.add(wash);
  // floodlight masts on the roof rim
  for (const a of [-150, -110, -70, -30, 30, 70, 110, 150]) {
    const th = THREE.MathUtils.degToRad(a);
    const px = (bowl.ax + upperEnd + 4) * Math.sin(th);
    const pz = (bowl.az + upperEnd + 4) * Math.cos(th);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(5, 2.4, 0.6), new THREE.MeshBasicMaterial({ color: "#f4f7ff", toneMapped: false }));
    lamp.position.set(px, roofY + 4, pz);
    lamp.lookAt(0, 0, 0);
    scene.add(lamp);
    const spot = new THREE.PointLight("#9ab0ff", 380, 220, 2);
    spot.position.set(px * 0.85, roofY - 4, pz * 0.85);
    scene.add(spot);
  }

  // Haze drifting in front of the stage, and glare round the floodlights.
  const hazes = [];
  {
    const tex = glowTexture("rgba(255,255,255,0.5)", "rgba(255,255,255,0)");
    for (let i = 0; i < 0; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: palettes[1 + (i % 2)], transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      sp.scale.setScalar(46 + (i % 3) * 16);
      sp.position.set(stage.x + (i - 4) * 7, stage.height + 6 + (i % 3) * 5, stage.z + 10 + (i % 4) * 4);
      scene.add(sp);
      hazes.push({ sp, phase: i * 1.7, x: sp.position.x, y: sp.position.y });
    }
    const flare = glowTexture("rgba(255,255,255,0.9)", "rgba(170,195,255,0)");
    for (const a of [-150, -110, -70, -30, 30, 70, 110, 150]) {
      const th = THREE.MathUtils.degToRad(a);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: flare, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.scale.setScalar(8);
      sp.position.set((bowl.ax + upperEnd + 4) * Math.sin(th), roofY + 4, (bowl.az + upperEnd + 4) * Math.cos(th));
      scene.add(sp);
    }
  }

  // ------------------------------------------------------------------ seats
  const grain = document.createElement("canvas");
  grain.width = grain.height = 64;
  const gg = grain.getContext("2d");
  gg.fillStyle = "#808080";
  gg.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 900; i++) {
    const v = 110 + Math.random() * 50;
    gg.fillStyle = `rgb(${v},${v},${v})`;
    gg.fillRect(Math.random() * 64, Math.random() * 64, 2, 2);
  }
  const leather = new THREE.CanvasTexture(grain);
  leather.wrapS = leather.wrapT = THREE.RepeatWrapping;
  const seatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.0, envMapIntensity: 0.9 });
  const mesh = new THREE.InstancedMesh(stadiumSeatGeometry(), seatMat, seats.length);
  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  seats.forEach((s, i) => {
    tmpQuat.setFromAxisAngle(UP, s.yaw);
    mesh.setMatrixAt(i, tmpMatrix.compose(tmpPos.set(s.x, s.y, s.z), tmpQuat, tmpScale.setScalar(SCALE)));
    mesh.setColorAt(i, tmpColor.set(COLORS.free));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  scene.add(mesh);
  // The crowd: bodies in everyday clothes, heads in a range of skin tones, and phone lights held up.
  const { body: bodyGeo, cheer: cheerGeo, head: headGeo, hair: hairGeo } = crowdGeometry();
  const clothes = ["#e8e6e1", "#1b1d24", "#27324d", "#d9731f", "#a52a2a", "#555a63", "#2b6f6a", "#c9b79c", "#6a3f8f", "#f2f2f2", "#16213a", "#7c8a3a"].map((c) => new THREE.Color(c));
  const skins = ["#f0c9a4", "#d9a577", "#c08a5e", "#a06c45", "#7d4e2f", "#5e3a22"].map((c) => new THREE.Color(c));
  const people = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.9 }), seats.length);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.7 }), seats.length);
  const cheering = new THREE.InstancedMesh(cheerGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.9 }), seats.length);
  const hairs = new THREE.InstancedMesh(hairGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.95 }), seats.length);
  const hairTones = ["#0d0b0a", "#17120e", "#2a1d14", "#3b2a1c", "#6d6d70", "#0d0b0a", "#0d0b0a"].map((c) => new THREE.Color(c));
  // Most of the crowd wears the colours of one of the two teams, and a few have a flag or a cap on.
  const jerseys = [teamA, teamB, teamA, teamB, teamA, teamB].map((c) => c.clone());
  const phones = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.09, 0.15),
    new THREE.MeshBasicMaterial({ color: "#fff3d6", toneMapped: false, side: THREE.DoubleSide }),
    seats.length,
  );
  for (const m of [people, heads, phones, cheering, hairs]) {
    m.count = 0;
    m.frustumCulled = false;
    scene.add(m);
  }
  const hashOf = (i) => {
    let h = Math.imul(i + 1, 2654435761) >>> 0;
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  };

  // Block names, seen from above.
  const blockLabels = layout.blocks.map((b) => {
    const label = labelSprite(b.id, { size: 34, font: 22, width: 64 });
    label.position.set(b.x, (b.y ?? 0) + 5, b.z);
    label.visible = !preview;
    scene.add(label);
    return label;
  });
  const stageLabel = labelSprite("PITCH", { size: 40, font: 26, width: 96, color: "#f0c36a" });
  stageLabel.position.set(0, 7, 0);
  stageLabel.visible = !preview;
  scene.add(stageLabel);

  const halos = [];
  const haloTexture = glowTexture("rgba(255,200,90,0.95)", "rgba(255,200,90,0)");
  for (let i = 0; i < 8; i++) {
    const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    h.scale.set(3.4, 3.4, 1);
    h.visible = false;
    scene.add(h);
    halos.push(h);
  }

  // ------------------------------------------------------------------ state
  let state = { sold: [], held: [], mine: [], minePaid: [], selected: [], showBest: false };
  let hovered = null;
  let hiddenSeat = null;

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
    const sold = new Set(state.sold);
    const held = new Set(state.held);
    const picked = new Set([...state.selected, ...state.mine]);
    const own = new Set(state.minePaid);
    seats.forEach((s, i) => {
      let c = state.showBest && s.best ? COLORS.best : COLORS.free;
      if (picked.has(s.id)) c = COLORS.mine;
      else if (own.has(s.id)) c = COLORS.paid;
      else if (sold.has(s.id)) c = COLORS.sold;
      else if (held.has(s.id)) c = COLORS.held;
      else if (s.id === hovered && !preview) c = COLORS.hover;
      mesh.setColorAt(i, tmpColor.set(c));
    });
    mesh.instanceColor.needsUpdate = true;
    let n = 0;
    let nc = 0;
    let np = 0;
    for (const id of [...state.sold, ...state.held]) {
      const s = byId.get(id);
      if (!s || id === hiddenSeat) continue;
      tmpQuat.setFromAxisAngle(UP, s.yaw);
      tmpMatrix.compose(tmpPos.set(s.x, s.y, s.z), tmpQuat, tmpScale.setScalar(SCALE * (0.94 + hashOf(s.index) * 0.14)));
      const cheer = !preview && hashOf(s.index + 41) < 0.12;
      const shirt = hashOf(s.index + 3) < 0.62
        ? jerseys[Math.floor(hashOf(s.index + 5) * jerseys.length)]
        : clothes[Math.floor(hashOf(s.index + 7) * clothes.length)];
      if (cheer) {
        cheering.setMatrixAt(nc, tmpMatrix);
        cheering.setColorAt(nc, shirt);
        nc++;
      } else {
        people.setMatrixAt(n, tmpMatrix);
        people.setColorAt(n, shirt);
        n++;
      }
      heads.setMatrixAt(n + nc - 1, tmpMatrix);
      heads.setColorAt(n + nc - 1, skins[Math.floor(hashOf(s.index + 13) * skins.length)]);
      hairs.setMatrixAt(n + nc - 1, tmpMatrix);
      hairs.setColorAt(n + nc - 1, hairTones[Math.floor(hashOf(s.index + 17) * hairTones.length)]);
      if (!preview && hashOf(s.index + 29) < 0.09 && !cheer) {
        // a phone held up in front of the face
        const hand = new THREE.Vector3(0, 1.12, -0.22).multiplyScalar(SCALE).applyQuaternion(tmpQuat).add(tmpPos.set(s.x, s.y, s.z));
        const face = new THREE.Quaternion().setFromAxisAngle(UP, s.yaw);
        phones.setMatrixAt(np++, tmpMatrix.compose(hand, face, tmpScale.setScalar(SCALE)));
      }
    }
    people.count = n;
    cheering.count = nc;
    heads.count = hairs.count = n + nc;
    phones.count = np;
    for (const m of [people, heads, phones, cheering, hairs]) m.instanceMatrix.needsUpdate = true;
    for (const m of [people, heads, cheering, hairs]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    const lit = [...picked].slice(0, halos.length);
    halos.forEach((h, i) => {
      const s = byId.get(lit[i]);
      h.visible = Boolean(s) && s.id !== hiddenSeat;
      if (s) h.position.set(s.x, s.y + 1.6, s.z);
    });
    rerender();
  }

  function setSeatHidden(seatId) {
    if (hiddenSeat !== null) {
      const old = byId.get(hiddenSeat);
      tmpQuat.setFromAxisAngle(UP, old.yaw);
      mesh.setMatrixAt(old.index, tmpMatrix.compose(tmpPos.set(old.x, old.y, old.z), tmpQuat, tmpScale.setScalar(SCALE)));
    }
    if (seatId) {
      const s = byId.get(seatId);
      mesh.setMatrixAt(s.index, tmpMatrix.makeScale(0.0001, 0.0001, 0.0001).setPosition(s.x, s.y, s.z));
    }
    mesh.instanceMatrix.needsUpdate = true;
    hiddenSeat = seatId;
    paint();
  }

  // ------------------------------------------------------------------ camera
  const target = new THREE.Vector3(0, 0, 6);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = 1.3;
  controls.minDistance = 60;
  controls.maxDistance = 330;
  controls.target.copy(target);
  controls.enabled = !preview;
  controls.rotateSpeed = 0.55;

  let mode = "map";
  let aspect = 1.6;
  const overviewPose = () => {
    const vfov = (camera.fov * Math.PI) / 180;
    const portrait = aspect < 1;
    const needWide = 160 / (Math.tan(vfov / 2) * aspect);
    const needDeep = 175 / (2 * Math.tan(vfov / 2));
    const dist = (portrait ? needWide * 0.8 : Math.max(needWide * 0.8, needDeep * 1.0)) * 1.05;
    const dir = (portrait ? new THREE.Vector3(0, 0.95, 0.5) : new THREE.Vector3(0, 0.82, 0.62)).normalize();
    return { pos: target.clone().addScaledVector(dir, preview ? dist * 0.72 : dist), look: target.clone(), fov: 45 };
  };

  const eyeOf = (s) => {
    const pos = new THREE.Vector3(s.x, s.y + layout.eye_height * SCALE * 1.2, s.z);
    const dist = Math.hypot(s.x - stage.x, s.z - stage.z);
    const base = Math.max(28, Math.min(58, 3600 / dist));
    const fov = aspect < 1 ? Math.min(base * 1.5, 86) : base;
    return { pos, look: stageTarget.clone(), fov };
  };

  let tween = null;
  let grainPass = null;
  let look = { yaw: 0, pitch: 0 };
  let seatEye = null;

  function apply(pos, lookAt, fov) {
    camera.position.copy(pos);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(lookAt);
  }

  function flyTo(pose, seconds, lift = 0, ctrl = null) {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = { pos: camera.position.clone(), look: seatEye ? seatEye.look.clone() : controls.target.clone(), fov: camera.fov };
    if (reduce || seconds <= 0) {
      apply(pose.pos, pose.look, pose.fov);
      tween = null;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      tween = { from, to: pose, start: performance.now(), seconds, lift, ctrl, resolve };
    });
  }

  function setMode(next) {
    if (mode !== next) {
      mode = next;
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
    blockLabels.forEach((l) => (l.visible = false));
    stageLabel.visible = false;
    if (coming) {
      // Dive to the seat first, then sit down and face the stage.
      const behind = new THREE.Vector3(Math.sin(seat.yaw), 0, Math.cos(seat.yaw)); // away from the stage
      const close = {
        pos: new THREE.Vector3(seat.x, seat.y + 3.2, seat.z).addScaledVector(behind, 4.6),
        look: new THREE.Vector3(seat.x, seat.y + 0.8, seat.z),
        fov: 52,
      };
      seatEye = { id: seatId, look: close.look.clone() };
      // One unbroken curve: down over the seat's back, then forward into the eye position.
      const eye = eyeOf(seat);
      await flyTo(eye, 3.6, 0, close.pos);
      if (seatEye?.id !== seatId) return;
      setSeatHidden(seatId);
    } else {
      seatEye = eyeFrom ?? { id: seatId, look: stageTarget.clone() };
      seatEye.id = seatId;
      setSeatHidden(seatId);
      await flyTo(eyeOf(seat), 1.1, 0.4);
    }
    onMode?.("seat", seatId);
  }

  async function overview() {
    if (mode === "map") return;
    setSeatHidden(null);
    const flight = flyTo(overviewPose(), 2.6, 30);
    seatEye = null;
    setMode("map");
    await flight;
    controls.target.copy(target);
    controls.enabled = !preview;
    blockLabels.forEach((l) => (l.visible = !preview));
    stageLabel.visible = !preview;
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
    const hit = raycaster.intersectObject(mesh, false)[0];
    return hit ? seats[hit.instanceId].id : null;
  }
  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (mode === "seat") dragLook = { x: e.clientX, y: e.clientY, yaw: look.yaw, pitch: look.pitch };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (preview) return;
    if (mode === "seat" && dragLook && e.buttons) {
      look.yaw = Math.max(-1.5, Math.min(1.5, dragLook.yaw - (e.clientX - dragLook.x) * 0.004));
      look.pitch = Math.max(-0.5, Math.min(0.5, dragLook.pitch + (e.clientY - dragLook.y) * 0.003));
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
      camera.fov = Math.max(14, Math.min(76, camera.fov + e.deltaY * 0.03));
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
  let clock = 0;
  function rerender() {}

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (paused || !visible || document.hidden) return;
    const interval = touch ? 1000 / 30 : 1000 / 60;
    if (now - last < interval - 1) return;
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0.016;
    last = now;
    clock += dt;
    step();
    paint3d();
  }

  function step() {
    film.draw(clock);
    wallTexture.needsUpdate = true;
    const beat = (Math.sin(clock * 4.2) * 0.5 + 0.5) ** 3;
    beams.forEach(({ beam, phase }, i) => {
      beam.rotation.z = Math.sin(clock * 0.8 + phase) * 0.5;
      beam.rotation.x = Math.cos(clock * 0.6 + phase) * 0.35 - 0.2;
      beam.material.opacity = 0.18 + beat * 0.14 + (i % 2) * 0.03;
    });
    hazes.forEach((h) => {
      h.sp.position.x = h.x + Math.sin(clock * 0.12 + h.phase) * 5;
      h.sp.position.y = h.y + Math.sin(clock * 0.2 + h.phase * 2) * 1.2;
      h.sp.material.opacity = 0.06 + beat * 0.04;
    });
    if (grainPass) grainPass.uniforms.t.value = clock;
    if (tween) {
      const t = Math.min((performance.now() - tween.start) / (tween.seconds * 1000), 1);
      const e = ease(t);
      const pos = tween.ctrl
        ? tween.from.pos.clone().multiplyScalar((1 - e) * (1 - e)).addScaledVector(tween.ctrl, 2 * (1 - e) * e).addScaledVector(tween.to.pos, e * e)
        : tween.from.pos.clone().lerp(tween.to.pos, e);
      pos.y += Math.sin(Math.PI * t) * tween.lift;
      const lookAt = tween.from.look.clone().lerp(tween.to.look, tween.ctrl ? lateEase(t) : e);
      apply(pos, lookAt, tween.from.fov + (tween.to.fov - tween.from.fov) * e);
      if (seatEye) seatEye.look.copy(lookAt);
      if (t >= 1) {
        const done = tween.resolve;
        tween = null;
        done();
      }
    } else if (mode === "seat" && seatEye) {
      const base = eyeOf(byId.get(seatEye.id));
      const dir = base.look.clone().sub(base.pos).normalize();
      const yawed = dir.clone().applyAxisAngle(UP, look.yaw);
      const right = new THREE.Vector3().crossVectors(yawed, UP).normalize();
      yawed.applyAxisAngle(right, look.pitch);
      camera.position.copy(base.pos);
      camera.lookAt(base.pos.clone().add(yawed.multiplyScalar(10)));
    } else if (mode === "map") {
      if (preview) {
        const pose = overviewPose();
        const dir = pose.pos.clone().sub(target);
        dir.applyAxisAngle(UP, Math.sin(clock * 0.15) * 0.5);
        camera.position.copy(target).add(dir);
        camera.lookAt(target);
      } else {
        controls.update();
      }
    }
  }

  let composer = null;
  if (!touch && !preview) {
    const size = renderer.getSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x || 800, size.y || 500, { type: THREE.HalfFloatType, samples: 4 });
    composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(size.x || 800, size.y || 500);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(size.x || 800, size.y || 500), 0.5, 0.7, 0.9));
    composer.addPass(new OutputPass());
    grainPass = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, t: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `uniform sampler2D tDiffuse; uniform float t; varying vec2 vUv;
        float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + t) * 43758.5453); }
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          vec2 d = vUv - 0.5;
          float vig = 1.0 - dot(d, d) * 0.85;
          c.rgb *= vig;
          c.rgb += (rnd(vUv * 1000.0) - 0.5) * 0.035;
          gl_FragColor = c;
        }`,
    });
    composer.addPass(grainPass);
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

  // Opening shot: straight down over the whole stadium, then the camera tilts to the stage.
  if (!preview) {
    const end = overviewPose();
    controls.enabled = false;
    apply(end.look.clone().add(new THREE.Vector3(0, end.pos.distanceTo(end.look) * 1.1, 0.5)), end.look, 45);
    flyTo(end, 3.2).then(() => {
      if (mode === "map") {
        controls.target.copy(target);
        controls.enabled = true;
      }
    });
  }

  return {
    update(next) {
      state = { ...state, ...next };
      paint();
    },
    viewFrom,
    overview,
    // Hop to the seat beside you (dx) or the row in front or behind (dz, negative is towards the stage).
    neighbour(seatId, dx, dz) {
      const s = byId.get(seatId);
      if (!s) return null;
      if (dz === 0) {
        const ids = rowsOf.get(s.row);
        return ids[ids.indexOf(seatId) + dx] ?? null;
      }
      const letter = s.row.split("-")[1];
      const next = `${s.block}-${String.fromCharCode(letter.charCodeAt(0) + dz)}`;
      const ids = rowsOf.get(next);
      if (!ids) return null;
      let best = null;
      for (const id of ids) {
        const c = byId.get(id);
        if (!best || Math.hypot(c.x - s.x, c.z - s.z) < Math.hypot(best.x - s.x, best.z - s.z)) best = c;
      }
      return best?.id ?? null;
    },
    get mode() {
      return mode;
    },
    setTicket(data) {
      film.setTicket(data);
    },
    project(seatId) {
      const s = byId.get(seatId);
      const v = new THREE.Vector3(s.x, s.y + 1.2, s.z).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    },
    debugCamera(pos, look, fov = 40) {
      paused = true;
      tween = null;
      apply(new THREE.Vector3(...pos), new THREE.Vector3(...look), fov);
      paint3d();
    },
    freeze(on = true) {
      paused = on;
    },
    renderAt(seconds) {
      clock = seconds;
      tween = null;
      step();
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
}
