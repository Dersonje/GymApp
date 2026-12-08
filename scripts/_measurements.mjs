// Tape measurements, run through the ordinary workout player.
//
// A "Measurements" session is a template like any other: each slot is a tape
// site (an `exercises` row with category 'measurement'), each logged set is one
// reading in inches (workout_sets.measure_in), and a bilateral site has two sets
// — set 1 is the LEFT side, set 2 the RIGHT. That way the session can be started
// whenever from the Today page, lands in the calendar and history like a lift,
// and the Trends page charts every site over time with no second data model.
//
// The sites carry no muscles, so they contribute nothing to the volume
// accounting or the body map, and the player never prescribes a starting load
// for them (log_mode 'measure' prefills from the previous reading).
//
// Each site gets a single SVG diagram showing where the tape goes — the dataset
// has nothing for these, so they are drawn here the way _hip-demos.mjs draws its
// frames: same 500×300 frame, same ink, the tape in the accent colour.
//
// Used by scripts/library-install.mjs (sites) and scripts/seed.mjs (the template).

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TEMPLATE_NAME = 'Measurements';
export const TEMPLATE_NOTES =
  'Tape girths in inches. Same conditions every time: morning, before training and before a big meal, tape level and snug but not digging in. '
  + 'Bilateral sites log two readings — set 1 is LEFT, set 2 is RIGHT. Every 3–4 weeks is plenty.';

const NEAR = '#2b2f36', ACCENT = '#e4572e', INK = '#555';

// --- the figure ---------------------------------------------------------------
// A front-facing pictogram silhouette (viewer's left = subject's right arm).
// Limbs are tapered polygons built from a centreline and a width at each
// joint, so a tape can be placed by limb and fraction along it, and the torso
// is one smooth outline. Nothing is stroked over anything else, which is what
// made the first draft look like a balloon animal.
const J = {
  headC: [250, 40], headR: 17,
  // arms start just inside the deltoid and hang ~25° out, clear of the torso
  rSho: [210, 101], rElb: [180, 146], rWri: [172, 192],
  lSho: [290, 101], lElb: [320, 146], lWri: [328, 192],
  // the flexed right arm: upper arm out at shoulder height, forearm straight
  // up, fist clenched — the classic biceps pose
  rElbFlex: [158, 101], rWriFlex: [163, 58],
  rHip: [232, 178], rKnee: [230, 224], rAnk: [229, 262],
  lHip: [268, 178], lKnee: [270, 224], lAnk: [271, 262],
};

// A tapered limb: polygon from the centreline `pts` offset by half of `widths`
// along each joint's normal (averaged where two segments meet).
function limb(pts, widths) {
  const n = pts.length;
  const normals = pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  });
  const left = pts.map((p, i) => [p[0] + normals[i][0] * widths[i] / 2, p[1] + normals[i][1] * widths[i] / 2]);
  const right = pts.map((p, i) => [p[0] - normals[i][0] * widths[i] / 2, p[1] - normals[i][1] * widths[i] / 2]);
  const ring = [...left, ...right.reverse()].map((p) => p.map((v) => Math.round(v * 10) / 10).join(',')).join(' ');
  // joints are rounded with a circle each, so no flat polygon end ever pokes
  // out of the outline (the first draft grew horns at the shoulders)
  const caps = pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="${widths[i] / 2}" fill="${NEAR}"/>`).join('');
  return `<polygon points="${ring}" fill="${NEAR}" stroke="${NEAR}" stroke-width="2" stroke-linejoin="round"/>` + caps;
}
const dot = ([x, y], r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${NEAR}"/>`;
const foot = ([x, y], dir) => `<rect x="${x - 13 + dir * 4}" y="${y - 3}" width="27" height="12" rx="5" fill="${NEAR}"/>`;
// neck, trapezius slope, deltoid caps, chest to waist, hips — right half then
// the mirror image, so the two sides are identical by construction
const TORSO = 'M 250 56 L 242 56 L 242 68 C 242 72 230 73 217 78 C 208 82 203 90 204 99 C 206 116 210 128 215 142 C 218 150 219 158 218 168 C 217 178 222 186 232 187 L 250 188 '
  + 'L 268 187 C 278 186 283 178 282 168 C 281 158 282 150 285 142 C 290 128 294 116 296 99 C 297 90 292 82 283 78 C 270 73 258 72 258 68 L 258 56 Z';

function figure({ flexRight = false } = {}) {
  const parts = [
    dot(J.headC, J.headR),
    `<path d="${TORSO}" fill="${NEAR}"/>`,
    limb([J.lSho, J.lElb, J.lWri], [18, 15, 11]), dot(J.lWri, 8),
    limb([J.rHip, J.rKnee, J.rAnk], [28, 19, 13]), foot(J.rAnk, -1),
    limb([J.lHip, J.lKnee, J.lAnk], [28, 19, 13]), foot(J.lAnk, 1),
  ];
  if (flexRight) {
    // the biceps bulges: a wider mid-point on the upper arm
    const mid = along(J.rSho, J.rElbFlex, 0.5);
    parts.push(limb([J.rSho, [mid[0], mid[1] - 2], J.rElbFlex], [18, 26, 18]));
    parts.push(limb([J.rElbFlex, J.rWriFlex], [17, 13]), dot(J.rWriFlex, 9.5));
  } else {
    parts.push(limb([J.rSho, J.rElb, J.rWri], [18, 15, 11]), dot(J.rWri, 8));
  }
  return parts.join('');
}

// A point `t` of the way from a to b, and the angle a tape wrapped there needs
// so its long axis sits perpendicular to the limb.
function along(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
const limbAngle = (a, b) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI - 90;

// The tape: an ellipse around the limb with a little free end hanging off it,
// so it reads as a tape measure rather than a highlight.
function tape([cx, cy], rx, ry, rot = 0) {
  const x = Math.round(cx * 10) / 10, y = Math.round(cy * 10) / 10;
  return `<g transform="rotate(${Math.round(rot * 10) / 10} ${x} ${y})">`
    + `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${ACCENT}" fill-opacity="0.28" stroke="${ACCENT}" stroke-width="4"/>`
    + `<path d="M ${x + rx} ${y} l 12 6" stroke="${ACCENT}" stroke-width="4" stroke-linecap="round" fill="none"/>`
    + `</g>`;
}

// A two-line label with a dashed leader to the tape. Labels sit INSIDE the
// frame and clear of the figure: a left label starts at x=16, a right one at
// x=348 (past the hanging left arm, whose wrist reaches x≈336), and the leader
// is sized from an estimate of the text width so it never runs through the
// words — it may cross the arm, which is fine, the words may not. `drop` routes the leader down first (for a tape with a limb in
// the way of a straight leader).
const FONT = 'font-family="-apple-system,system-ui,sans-serif"';
const textW = (title, sub) => Math.max(title.length * 8.4, sub.length * 7.2);
function label([tx, ty], rx, title, sub, side = 'right', drop = 0) {
  const y = ty + drop;
  const w = textW(title, sub);
  let x, leader;
  if (side === 'left') {
    x = 16;
    leader = drop
      ? `M ${tx} ${ty + 8} L ${tx} ${y} L ${x + w + 6} ${y}`
      : `M ${tx - rx} ${y} L ${x + w + 6} ${y}`;
  } else {
    x = 348;
    leader = `M ${tx + rx + 4} ${y} L ${x - 6} ${y}`;
  }
  return `<path d="${leader}" stroke="${ACCENT}" stroke-width="2" stroke-dasharray="4 3" fill="none"/>`
    + `<text x="${x}" y="${y + 5}" ${FONT} font-size="15" font-weight="600" fill="${ACCENT}">${title}</text>`
    + `<text x="${x}" y="${y + 23}" ${FONT} font-size="13" fill="${INK}">${sub}</text>`;
}

const frame = (caption, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 300" width="850" height="510">
<rect width="500" height="300" fill="#fff"/>
<line x1="20" y1="272" x2="480" y2="272" stroke="#d9dce0" stroke-width="3"/>
${body}
<text x="250" y="293" text-anchor="middle" ${FONT} font-size="15" fill="${INK}">${caption}</text>
</svg>
`;

// --- the sites -----------------------------------------------------------------
// Order is the order of the session, top of the body to the bottom. `sides: 2`
// logs left then right. Landmarks follow the usual anthropometric conventions
// (ISAK / ACSM girth sites), simplified to what one person can find on
// themselves in a mirror.
export const SITES = [
  {
    id: 'Custom_Tape_Neck', name: 'Neck girth', sides: 1,
    note: 'Just below the Adam’s apple, tape level.',
    instructions: [
      'Stand tall, look straight ahead, shoulders relaxed.',
      'Wrap the tape just below the Adam’s apple, perpendicular to the neck — not sloping down the back.',
      'Snug, not compressing. Read at the end of a normal exhale.',
    ],
    draw: () => figure() + tape([250, 62], 10, 3.5) + label([250, 62], 10, 'Neck', 'below the larynx'),
  },
  {
    id: 'Custom_Tape_Shoulders', name: 'Shoulder girth', sides: 1,
    note: 'Widest point of the delts, arms relaxed at your sides.',
    instructions: [
      'Arms hanging relaxed at your sides, no shrug.',
      'Tape around the widest point of the deltoids, level all the way round — this is the one site a mirror really helps with.',
      'Read at the end of a normal exhale.',
    ],
    draw: () => figure() + tape([250, 88], 53, 7) + label([250, 88], 53, 'Shoulders', 'across the delts'),
  },
  {
    id: 'Custom_Tape_Chest', name: 'Chest girth', sides: 1,
    note: 'Nipple line, under the arms, end of a normal breath out.',
    instructions: [
      'Arms down and relaxed; lift them only to pass the tape under the armpits, then lower them before reading.',
      'Tape level across the nipple line, snug.',
      'Read at the end of a normal exhale — don’t puff the chest up.',
    ],
    draw: () => figure() + tape([250, 110], 44, 7) + label([250, 110], 44, 'Chest', 'at the nipple line'),
  },
  {
    id: 'Custom_Tape_Upper_Arm_Relaxed', name: 'Upper arm (relaxed)', sides: 2,
    note: 'Arm hanging, midway between shoulder tip and elbow point. Set 1 left, set 2 right.',
    instructions: [
      'Let the arm hang relaxed at your side.',
      'Find the midpoint between the bony tip of the shoulder and the point of the elbow; wrap the tape there, perpendicular to the arm.',
      'Set 1 is the LEFT arm, set 2 the RIGHT.',
    ],
    draw: () => {
      const p = along(J.rSho, J.rElb, 0.5);
      return figure() + tape(p, 12, 4, limbAngle(J.rSho, J.rElb)) + label(p, 12, 'Upper arm, relaxed', 'mid shoulder–elbow', 'left');
    },
  },
  {
    id: 'Custom_Tape_Upper_Arm_Flexed', name: 'Upper arm (flexed)', sides: 2,
    note: 'Elbow at 90°, fist clenched, biceps flexed hard — tape over the peak. Set 1 left, set 2 right.',
    instructions: [
      'Raise the upper arm to shoulder height, bend the elbow to 90°, clench the fist and flex the biceps as hard as you can.',
      'Wrap the tape over the highest point of the biceps peak, perpendicular to the arm.',
      'Set 1 is the LEFT arm, set 2 the RIGHT.',
    ],
    draw: () => {
      const p = along(J.rSho, J.rElbFlex, 0.5);
      // the limb is horizontal and the forearm stands beside it, so the leader
      // drops below the arm before heading for the label
      return figure({ flexRight: true }) + tape(p, 15, 5, limbAngle(J.rSho, J.rElbFlex)) + label(p, 15, 'Upper arm, flexed', 'over the biceps peak', 'left', 36);
    },
  },
  {
    id: 'Custom_Tape_Forearm', name: 'Forearm girth', sides: 2,
    note: 'Elbow straight, hand relaxed — the largest girth, just below the elbow. Set 1 left, set 2 right.',
    instructions: [
      'Elbow straight, hand relaxed and open, palm facing forward.',
      'Wrap the tape around the thickest part of the forearm — usually an inch or two below the elbow crease — perpendicular to the arm.',
      'Set 1 is the LEFT arm, set 2 the RIGHT.',
    ],
    draw: () => {
      const p = along(J.rElb, J.rWri, 0.3);
      return figure() + tape(p, 10, 3.5, limbAngle(J.rElb, J.rWri)) + label(p, 10, 'Forearm', 'thickest point', 'left');
    },
  },
  {
    id: 'Custom_Tape_Waist', name: 'Waist girth', sides: 1,
    note: 'At the navel, relaxed, end of a normal exhale. Don’t suck in.',
    instructions: [
      'Stand relaxed, feet together, weight even.',
      'Tape level at the navel, snug.',
      'Read at the end of a normal exhale — no sucking in, no pushing out.',
    ],
    draw: () => figure() + tape([250, 150], 35, 6) + label([250, 150], 35, 'Waist', 'at the navel'),
  },
  {
    id: 'Custom_Tape_Hips', name: 'Hip girth', sides: 1,
    note: 'Feet together, widest point of the glutes, tape level.',
    instructions: [
      'Feet together, standing relaxed.',
      'Tape around the widest point of the glutes, level all the way round (check it in a mirror from the side).',
    ],
    draw: () => figure() + tape([250, 178], 38, 7) + label([250, 178], 38, 'Hips', 'widest point'),
  },
  {
    id: 'Custom_Tape_Thigh', name: 'Thigh girth', sides: 2,
    note: 'Standing, weight even — halfway between the hip crease and the top of the kneecap. Set 1 left, set 2 right.',
    instructions: [
      'Stand with feet slightly apart and weight even on both legs; muscles relaxed.',
      'Find the midpoint between the crease at the top of the thigh and the top of the kneecap; wrap the tape there, level.',
      'Set 1 is the LEFT leg, set 2 the RIGHT.',
    ],
    draw: () => {
      const p = along(J.rHip, J.rKnee, 0.5);
      return figure() + tape(p, 15, 5, limbAngle(J.rHip, J.rKnee)) + label(p, 15, 'Mid-thigh', 'halfway hip crease–kneecap', 'left');
    },
  },
  {
    id: 'Custom_Tape_Calf', name: 'Calf girth', sides: 2,
    note: 'Standing, weight even — the largest girth of the calf. Set 1 left, set 2 right.',
    instructions: [
      'Stand with feet slightly apart and weight even on both legs.',
      'Wrap the tape around the thickest part of the calf, level; slide it up and down a little to find the largest reading.',
      'Set 1 is the LEFT leg, set 2 the RIGHT.',
    ],
    draw: () => {
      const p = along(J.rKnee, J.rAnk, 0.35);
      return figure() + tape(p, 11, 4, limbAngle(J.rKnee, J.rAnk)) + label(p, 11, 'Calf', 'thickest point', 'left');
    },
  },
];

export const diagramFor = (site) =>
  frame(site.sides === 2 ? `${site.name} — each side, left first` : site.name, site.draw());

/**
 * Install the sites in the library (idempotent), (re)draw their diagrams, and
 * give the profile a Measurements template if it has none. Pass userId null to
 * install only the library part (bin/gym library-install). Returns counts.
 */
export function installMeasurements(db, userId, imgDir) {
  const insEx = db.prepare(`INSERT OR IGNORE INTO exercises
    (id, name, equipment, category, primary_muscles, secondary_muscles, instructions, images, is_cardio, is_custom)
    VALUES (?, ?, 'tape', 'measurement', '[]', '[]', ?, '[]', 0, 1)`);
  const setImg = db.prepare('UPDATE exercises SET images = ? WHERE id = ?');
  let added = 0;
  for (const s of SITES) {
    if (insEx.run(s.id, s.name, JSON.stringify(s.instructions)).changes) added++;
    // Diagrams are rewritten every run so drawing fixes ship on a re-run — under
    // a content-hashed name, because the PWA caches exercise images
    // cache-first and would otherwise show the old drawing forever.
    const svg = diagramFor(s);
    const name = `${createHash('sha1').update(svg).digest('hex').slice(0, 8)}.svg`;
    const dir = join(imgDir, s.id);
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) if (f !== name) rmSync(join(dir, f));
    writeFileSync(join(dir, name), svg);
    setImg.run(JSON.stringify([`${s.id}/${name}`]), s.id);
  }

  if (userId == null) return { added, templateId: null, created: false };
  let template = db.prepare('SELECT id FROM session_templates WHERE user_id = ? AND name = ?').get(userId, TEMPLATE_NAME);
  let created = false;
  if (!template) {
    const id = db.prepare('INSERT INTO session_templates (user_id, name, notes) VALUES (?, ?, ?)')
      .run(userId, TEMPLATE_NAME, TEMPLATE_NOTES).lastInsertRowid;
    const ins = db.prepare(`INSERT INTO template_exercises
      (user_id, template_id, exercise_id, position, target_sets, rep_low, rep_high, rest_seconds, log_mode, notes)
      VALUES (?, ?, ?, ?, ?, NULL, NULL, 0, 'measure', ?)`);
    SITES.forEach((s, i) => ins.run(userId, id, s.id, i, s.sides, s.note));
    template = { id };
    created = true;
  }
  return { added, templateId: template.id, created };
}
