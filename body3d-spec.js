// Pure description of the 3D body (no three.js import, so it can be unit-tested in node).
// Units are metres-ish, y up, the body faces +z, height about 1.8. Parts with mirror:true are drawn at +x and -x.
// It is a stylised figure built from ellipsoids, not an anatomical model: a muscle is "where a lifter would
// point to it", good enough to see which regions are being trained.

export const MUSCLE_IDS = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Abs', 'Forearms'];

// kind 'ell' = ellipsoid (rx, ry, rz); 'cap' = capsule (radius, length) along y. rot = [x, y, z] radians.
const E = (muscle, pos, size, mirror = true, rot = [0, 0, 0]) => ({ kind: 'ell', muscle, pos, size, mirror, rot });
const K = (pos, size, mirror = true, rot = [0, 0, 0]) => ({ kind: 'cap', muscle: null, pos, size, mirror, rot });

export const PARTS = [
  // ---- core shell (not selectable) ----
  E(null, [0, 1.71, 0.005], [0.085, 0.105, 0.095], false),            // head
  K([0, 1.6, 0], [0.055, 0.08], false),                                // neck
  E(null, [0, 1.38, 0], [0.2, 0.2, 0.11], false),                      // ribcage
  E(null, [0, 1.15, 0], [0.135, 0.12, 0.09], false),                   // waist
  E(null, [0, 0.98, -0.005], [0.16, 0.095, 0.1], false),               // pelvis
  K([0.3, 1.32, 0], [0.043, 0.2], true, [0, 0, 0.05]),                 // upper arm
  E(null, [0.31, 1.19, -0.005], [0.045, 0.045, 0.045]),                // elbow
  K([0.325, 1.04, 0.01], [0.036, 0.21], true, [0, 0, 0.06]),           // forearm
  E(null, [0.34, 0.87, 0.02], [0.033, 0.06, 0.028]),                   // hand
  K([0.105, 0.73, 0], [0.08, 0.28]),                                   // thigh
  E(null, [0.105, 0.5, 0.012], [0.058, 0.055, 0.058]),                 // knee
  K([0.1, 0.33, 0], [0.05, 0.3]),                                      // shin
  E(null, [0.1, 0.04, 0.05], [0.042, 0.036, 0.1]),                     // foot
  // ---- muscles ----
  E('Shoulders', [0.255, 1.47, 0], [0.085, 0.095, 0.085]),
  E('Chest', [0.098, 1.395, 0.085], [0.108, 0.07, 0.048], true, [-0.14, 0, 0.16]),
  E('Abs', [0.038, 1.28, 0.088], [0.036, 0.034, 0.024]),
  E('Abs', [0.038, 1.205, 0.09], [0.036, 0.034, 0.024]),
  E('Abs', [0.038, 1.13, 0.088], [0.036, 0.034, 0.024]),
  E('Back', [0, 1.52, -0.075], [0.15, 0.075, 0.045], false),           // traps
  E('Back', [0.118, 1.33, -0.08], [0.085, 0.15, 0.048], true, [0, 0, -0.1]), // lats
  E('Back', [0, 1.13, -0.075], [0.09, 0.06, 0.04], false),             // lower back
  E('Biceps', [0.305, 1.34, 0.03], [0.046, 0.105, 0.04]),
  E('Triceps', [0.305, 1.33, -0.035], [0.047, 0.11, 0.04]),
  E('Forearms', [0.325, 1.07, 0.005], [0.043, 0.115, 0.04]),
  E('Glutes', [0.088, 0.955, -0.085], [0.095, 0.09, 0.08]),
  E('Quads', [0.108, 0.745, 0.04], [0.082, 0.21, 0.07]),
  E('Hamstrings', [0.108, 0.735, -0.045], [0.08, 0.2, 0.065]),
  E('Calves', [0.1, 0.36, -0.04], [0.058, 0.14, 0.055]),
];

// Camera azimuth (radians) per named view. 0 = looking at the front, PI = the back, +PI/2 = the body's +x side.
export const VIEW_ANGLES = { front: 0, left: Math.PI / 2, back: Math.PI, right: -Math.PI / 2 };

// Where to look when a muscle is selected: its centre height, depth and the side to face.
export function focusFor(muscle) {
  const ps = PARTS.filter((p) => p.muscle === muscle);
  if (!ps.length) return null;
  const y = ps.reduce((a, p) => a + p.pos[1], 0) / ps.length;
  const z = ps.reduce((a, p) => a + p.pos[2], 0) / ps.length;
  return { y, z, az: z >= 0 ? 0 : Math.PI };
}

// Shortest signed angle from a to b, so the camera turns the near way round.
export function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Colours for levels 0..4 in 3D. Level 0 is lighter than the 2D swatch so an untrained muscle is still visible.
export const LEVEL_3D = ['#4a6a8e', '#3b82d6', '#2dd4bf', '#ffb02e', '#ff5d73'];
