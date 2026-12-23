import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// One recliner, facing the screen (towards -z). White parts take the seat's colour;
// the dark parts keep their own.
function part(width, height, depth, radius, [x, y, z], tilt, shade) {
  const geometry = new RoundedBoxGeometry(width, height, depth, 3, radius);
  geometry.rotateX(tilt);
  geometry.translate(x, y, z);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3).fill(shade);
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export function seatGeometry(footrest) {
  const parts = [
    part(0.52, 0.17, 0.5, 0.06, [0, 0.4, -0.02], 0, 1),
    part(0.52, 0.86, 0.14, 0.06, [0, 0.86, 0.26], 0.14, 1),
    part(0.34, 0.2, 0.1, 0.045, [0, 1.3, 0.35], 0.14, 1),
    part(0.07, 0.12, 0.5, 0.03, [-0.295, 0.63, -0.02], 0, 0.3),
    part(0.07, 0.12, 0.5, 0.03, [0.295, 0.63, -0.02], 0, 0.3),
    part(0.05, 0.34, 0.3, 0.02, [-0.295, 0.45, 0.02], 0, 0.22),
    part(0.05, 0.34, 0.3, 0.02, [0.295, 0.45, 0.02], 0, 0.22),
    part(0.34, 0.3, 0.38, 0.04, [0, 0.15, 0.05], 0, 0.24),
  ];
  // Side bolsters on the back, a plump headrest, and a cup holder sunk into the armrest.
  parts.push(
    part(0.08, 0.8, 0.2, 0.04, [-0.27, 0.9, 0.22], 0.14, 0.92),
    part(0.08, 0.8, 0.2, 0.04, [0.27, 0.9, 0.22], 0.14, 0.92),
    part(0.4, 0.26, 0.14, 0.07, [0, 1.32, 0.34], 0.14, 1),
    part(0.2, 0.02, 0.2, 0.01, [0.295, 0.7, -0.12], 0, 0.04),
  );
  const cup = new THREE.TorusGeometry(0.052, 0.012, 8, 18);
  cup.rotateX(Math.PI / 2);
  cup.translate(0.295, 0.715, -0.12);
  cup.setAttribute("color", new THREE.BufferAttribute(new Float32Array(cup.attributes.position.count * 3).fill(0.55), 3));
  const well = new THREE.CylinderGeometry(0.045, 0.04, 0.012, 16);
  well.translate(0.295, 0.712, -0.12);
  well.setAttribute("color", new THREE.BufferAttribute(new Float32Array(well.attributes.position.count * 3).fill(0.02), 3));
  parts.push(cup, well);
  if (footrest) parts.push(part(0.44, 0.1, 0.36, 0.04, [0, 0.24, -0.5], -0.28, 0.9));
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
  merged.scale(1, 0.86, 1); // low enough to see over from the row behind
  return merged;
}

export function personGeometry() {
  const head = new THREE.SphereGeometry(0.115, 12, 10);
  head.translate(0, 1.07, 0.1);
  const shoulders = new THREE.CapsuleGeometry(0.13, 0.2, 4, 10);
  shoulders.rotateZ(Math.PI / 2);
  shoulders.translate(0, 0.88, 0.2);
  return mergeGeometries([head, shoulders]);
}

// A moulded stadium seat: a tilted back, a shallow pan, two thin arms and a stem. Faces -z like the recliner.
export function stadiumSeatGeometry() {
  const parts = [
    part(0.44, 0.045, 0.42, 0.02, [0, 0.43, -0.02], 0.02, 1),
    part(0.44, 0.5, 0.05, 0.022, [0, 0.74, 0.2], 0.14, 1),
    part(0.46, 0.06, 0.07, 0.028, [0, 1.0, 0.25], 0.14, 1),
    part(0.035, 0.05, 0.36, 0.012, [-0.24, 0.62, 0.02], 0, 0.2),
    part(0.035, 0.05, 0.36, 0.012, [0.24, 0.62, 0.02], 0, 0.2),
    part(0.035, 0.2, 0.05, 0.012, [-0.24, 0.52, 0.18], 0, 0.2),
    part(0.035, 0.2, 0.05, 0.012, [0.24, 0.52, 0.18], 0, 0.2),
    part(0.12, 0.4, 0.1, 0.03, [0, 0.2, 0.16], 0, 0.16),
    part(0.3, 0.022, 0.03, 0.008, [0, 0.6, 0.175], 0.14, 0.55), // a groove across the back
    part(0.3, 0.022, 0.03, 0.008, [0, 0.8, 0.205], 0.14, 0.55),
  ];
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}

// A person in the next seat: torso, arms and head as separate meshes so clothes and skin can differ.
export function crowdGeometry() {
  const ni = (g) => (g.index ? g.toNonIndexed() : g);
  const torso = new THREE.CapsuleGeometry(0.15, 0.26, 4, 10);
  torso.scale(1.35, 1, 0.8);
  torso.translate(0, 0.78, 0.17);
  const neck = new THREE.CylinderGeometry(0.045, 0.05, 0.08, 8);
  neck.translate(0, 1.0, 0.16);
  // seated: thighs forward over the seat, shins down
  const legs = [];
  for (const s of [-1, 1]) {
    const thigh = new THREE.CapsuleGeometry(0.075, 0.3, 3, 8);
    thigh.rotateX(Math.PI / 2);
    thigh.translate(s * 0.1, 0.52, -0.08);
    const shin = new THREE.CapsuleGeometry(0.06, 0.28, 3, 8);
    shin.translate(s * 0.1, 0.3, -0.3);
    legs.push(thigh, shin);
  }
  const arms = (up) => {
    const out = [];
    for (const s of [-1, 1]) {
      const arm = new THREE.CapsuleGeometry(0.05, 0.3, 3, 6);
      if (up) {
        arm.rotateZ(-s * 0.3);
        arm.translate(s * 0.28, 1.12, 0.12);
      } else {
        arm.rotateX(-0.9);
        arm.translate(s * 0.25, 0.7, 0.02);
      }
      out.push(arm);
    }
    return out;
  };
  const body = mergeGeometries([torso, neck, ...legs, ...arms(false)].map(ni));
  const cheer = mergeGeometries([torso, neck, ...legs, ...arms(true)].map(ni));
  const head = new THREE.SphereGeometry(0.12, 14, 12);
  head.scale(0.92, 1.08, 1);
  head.translate(0, 1.1, 0.16);
  const hair = new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  hair.scale(0.92, 1.08, 1);
  hair.rotateX(-0.25);
  hair.translate(0, 1.115, 0.18);
  return { body, cheer, head, hair };
}

// One cricketer, about 1.78 m tall with feet on the ground, split into the parts that are coloured
// differently: the shirt (team colour), trousers, skin and the cap or helmet.
// Poses: "stand", "ready" (knees bent, leaning in, for the keeper, slips and batters), "bowl" (arm overhead,
// mid-delivery) and "throw" (one arm back, a long stride).
export function playerGeometry(pose = "stand") {
  const ni = (g) => (g.index ? g.toNonIndexed() : g);
  const V = THREE.Vector3;
  // A capsule running from point a to point b.
  const limb = (a, b, r) => {
    const len = a.distanceTo(b);
    const g = new THREE.CapsuleGeometry(r, Math.max(len - 2 * r, 0.01), 3, 8);
    const q = new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), b.clone().sub(a).normalize());
    g.applyQuaternion(q);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    return g;
  };
  const ready = pose === "ready";
  const throwing = pose === "throw";
  const hipY = ready ? 0.72 : 0.9;
  const lean = ready ? 0.62 : throwing ? 0.2 : pose === "bowl" ? -0.12 : 0.03;
  const stride = throwing ? 0.38 : pose === "bowl" ? 0.3 : 0;

  // upper body, built standing with the hips at the origin, then leaned about the hips
  const up = { shirt: [], skin: [], hat: [] };
  const torso = new THREE.CapsuleGeometry(0.15, 0.34, 4, 10);
  torso.scale(1.3, 1, 0.8);
  torso.translate(0, 0.32, 0);
  up.shirt.push(torso);
  const shoulderL = new V(-0.25, 0.56, 0);
  const shoulderR = new V(0.25, 0.56, 0);
  const arm = (shoulder, hand) => {
    up.shirt.push(limb(shoulder, hand.clone().lerp(shoulder, 0.25), 0.052));
    const h = new THREE.SphereGeometry(0.042, 8, 6);
    h.translate(hand.x, hand.y, hand.z);
    up.skin.push(h);
  };
  if (pose === "bowl") {
    arm(shoulderR, new V(0.2, 1.3, 0.05)); // bowling arm straight up
    arm(shoulderL, new V(-0.45, 0.5, 0.35)); // front arm pointing down the pitch
  } else if (throwing) {
    arm(shoulderR, new V(0.3, 0.75, -0.42)); // arm cocked behind
    arm(shoulderL, new V(-0.3, 0.55, 0.38));
  } else if (ready) {
    arm(shoulderL, new V(-0.2, 0.05, 0.3)); // hands low, ready to take it
    arm(shoulderR, new V(0.2, 0.05, 0.3));
  } else {
    arm(shoulderL, new V(-0.3, -0.05, 0.08));
    arm(shoulderR, new V(0.3, -0.05, 0.08));
  }
  const neck = new THREE.CylinderGeometry(0.04, 0.045, 0.09, 8);
  neck.translate(0, 0.66, 0.02);
  up.skin.push(neck);
  const head = new THREE.SphereGeometry(0.105, 14, 12);
  head.scale(0.92, 1.1, 1);
  head.translate(0, 0.76, 0.04);
  up.skin.push(head);
  const hat = new THREE.SphereGeometry(0.115, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  hat.translate(0, 0.78, 0.04);
  const brim = new THREE.CylinderGeometry(0.06, 0.07, 0.01, 12, 1, false, 0, Math.PI);
  brim.rotateY(Math.PI);
  brim.translate(0, 0.785, 0.13);
  up.hat.push(hat, brim);
  const place = (g) => {
    g.rotateX(lean);
    g.translate(0, hipY, ready ? 0.12 : 0);
    return g;
  };
  for (const k of Object.keys(up)) up[k] = up[k].map(place);

  // legs: hips to knee to foot
  const pants = [];
  for (const s of [-1, 1]) {
    const front = s > 0 ? 1 : -1;
    const hip = new V(s * 0.09, hipY, 0);
    const ankle = new V(s * 0.1, 0.04, stride * (front > 0 ? 1 : -1));
    const knee = ready
      ? new V(s * 0.12, hipY * 0.55, 0.2)
      : hip.clone().lerp(ankle, 0.5).add(new V(0, 0, stride ? 0.04 : 0));
    pants.push(limb(hip, knee, 0.078), limb(knee, ankle, 0.062));
    const shoe = new THREE.BoxGeometry(0.11, 0.07, 0.26);
    shoe.translate(ankle.x, 0.035, ankle.z + 0.05);
    pants.push(shoe);
  }
  const pelvis = new THREE.CapsuleGeometry(0.15, 0.06, 4, 8);
  pelvis.scale(1.2, 1, 0.8);
  pelvis.translate(0, hipY, 0);
  pants.push(pelvis);
  if (ready) {
    // pads on the shins and a bat resting in front, as a batter or keeper stands
    for (const s of [-1, 1]) pants.push(limb(new V(s * 0.12, 0.1, 0.2), new V(s * 0.12, hipY * 0.55 + 0.05, 0.2), 0.09));
    const bat = new THREE.BoxGeometry(0.1, 0.85, 0.045);
    bat.rotateX(-0.25);
    bat.translate(0.1, 0.42, 0.38);
    pants.push(bat);
  }
  return {
    shirt: mergeGeometries(up.shirt.map(ni)),
    pants: mergeGeometries(pants.map(ni)),
    skin: mergeGeometries(up.skin.map(ni)),
    hat: mergeGeometries(up.hat.map(ni)),
  };
}
