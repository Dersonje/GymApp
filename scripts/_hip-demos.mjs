// Two-frame demo illustrations for the custom hip exercises.
//
// free-exercise-db has no photos for these (that's why they're custom — see
// _hip-exercises.mjs), so they shipped with `images: []` and the player showed
// a 🏋️ placeholder: no way to see the movement mid-set. These are drawn here
// as SVG instead — start position and end position, the same 0/1 pair the
// player animates for every photographed exercise — with the target muscle
// tinted and the direction of travel arrowed.
//
// Used by scripts/library-install.mjs.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NEAR = '#2b2f36', FAR = '#a3a9b2', ACCENT = '#e4572e', KIT = '#5b6068', FLOOR_Y = 272;

const line = (pts, color = NEAR, w = 12) =>
  `<polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const head = ([x, y], color = NEAR) => `<circle cx="${x}" cy="${y}" r="15" fill="${color}"/>`;
const muscle = ([x, y], rx, ry, rot = 0, op = 0.6) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${x} ${y})" fill="${ACCENT}" opacity="${op}"/>`;
const arrow = (d) => `<path d="${d}" fill="none" stroke="${ACCENT}" stroke-width="3.5" stroke-linecap="round" marker-end="url(#ah)"/>`;
// a dumbbell held vertically in front of the chest
const gobletDb = ([x, y]) =>
  `<rect x="${x - 3}" y="${y - 12}" width="6" height="24" fill="${KIT}"/>` +
  `<rect x="${x - 12}" y="${y - 17}" width="24" height="9" rx="2" fill="${KIT}"/>` +
  `<rect x="${x - 12}" y="${y + 8}" width="24" height="9" rx="2" fill="${KIT}"/>`;
// a dumbbell hanging at the side, neutral grip — seen end-on from the front
const sideDb = ([x, y]) => `<circle cx="${x}" cy="${y + 4}" r="10" fill="${KIT}"/><circle cx="${x}" cy="${y + 4}" r="4" fill="#fff"/>`;

const frame = (caption, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 300" width="850" height="510">
<defs><marker id="ah" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${ACCENT}"/></marker></defs>
<rect width="500" height="300" fill="#fff"/>
<line x1="20" y1="${FLOOR_Y}" x2="480" y2="${FLOOR_Y}" stroke="#d9dce0" stroke-width="3"/>
${body}
<text x="250" y="293" text-anchor="middle" font-family="-apple-system,system-ui,sans-serif" font-size="15" fill="#555">${caption}</text>
</svg>
`;

// --- frontal standing figure parts, shared by the three standing moves ---
const torso = (hip, neck) => line([hip, neck], NEAR, 34);

const DEMOS = {
  Custom_Side_Lying_Hip_Abduction: [false, true].map((up) => {
    // camera faces the lifter's front; leg rises in the image plane
    const H = [275, 250];
    const a = up ? (35 * Math.PI) / 180 : 0;
    const at = (len) => [Math.round(H[0] + len * Math.cos(a)), Math.round(H[1] - len * Math.sin(a))];
    const knee = at(63), ankle = at(123);
    const toe = [Math.round(ankle[0] - 13 * Math.sin(a)), Math.round(ankle[1] - 13 * Math.cos(a))];
    return frame(up ? 'Lift to ~35° — hips stay stacked, no rolling back' : 'Start — top leg straight, toes turned slightly down',
      line([[150, 256], [118, 266], [104, 256]], FAR) +                      // bottom arm, cradling the head
      line([[275, 258], [340, 262], [400, 265], [404, 252]], FAR) +          // bottom leg
      line([[150, 256], [275, 256]], NEAR, 26) + head([110, 240]) +
      line([[150, 250], [175, 262], [205, 266]]) +                           // top arm, hand on the floor
      line([H, knee, ankle, toe]) +
      muscle([278, 240], 17, 9) +                                            // glute medius
      (up ? arrow('M 400 160 Q 425 205 418 236') : arrow('M 418 236 Q 428 200 400 168')));
  }),

  Custom_Standing_Hip_Abduction: [false, true].map((out) => {
    const H = [262, 165];
    const a = out ? (30 * Math.PI) / 180 : 0;
    const at = (len) => [Math.round(H[0] + len * Math.sin(a)), Math.round(H[1] + len * Math.cos(a))];
    const knee = at(53), ankle = at(99);
    return frame(out ? 'Sweep out ~30°, heel leading — pelvis stays level' : 'Start — stand tall, hand on the rack for balance only',
      `<rect x="120" y="30" width="12" height="242" fill="#c9ccd1"/>` +       // rack upright
      torso([250, 160], [250, 74]) + head([250, 50]) + line([[238, 162], [262, 162]], NEAR, 20) +
      line([[226, 84], [190, 112], [136, 118]]) +                            // hand on the rack
      line([[274, 84], [281, 128], [284, 168]]) +
      line([[238, 165], [238, 218], [238, 264]]) + line([[230, 268], [246, 268]], NEAR, 8) +
      line([H, knee, ankle]) + line([[ankle[0] - 7, ankle[1] + 4], [ankle[0] + 8, ankle[1] + 2]], NEAR, 8) +
      muscle([272, 158], 9, 15) + muscle([228, 158], 9, 15, 0, 0.3) +       // standing side's glute med works too
      (out ? arrow('M 345 215 Q 350 245 330 262') : arrow('M 290 255 Q 318 248 328 226')));
  }),

  Custom_Dumbbell_Cossack_Squat: [
    frame('Start — wide stance, toes out, dumbbell at the chest',
      torso([250, 150], [250, 74]) + head([250, 50]) + line([[238, 150], [262, 150]], NEAR, 20) +
      line([[238, 152], [195, 208], [155, 262]]) + line([[140, 268], [160, 265]], NEAR, 8) +
      line([[262, 152], [305, 208], [345, 262]]) + line([[340, 265], [360, 268]], NEAR, 8) +
      line([[226, 84], [232, 124], [246, 104]]) + line([[274, 84], [268, 124], [254, 104]]) +
      gobletDb([250, 104]) + muscle([300, 198], 28, 7, 52, 0.3) +
      arrow('M 212 122 Q 172 138 166 182')),
    frame('Sit into one hip — straight leg’s toes up, heels down',
      line([[188, 224], [138, 206], [155, 262]]) + line([[140, 268], [162, 265]], NEAR, 8) +
      line([[212, 224], [280, 243], [345, 262]]) + line([[342, 266], [352, 248]], NEAR, 8) +
      torso([200, 220], [208, 146]) + head([210, 124]) + line([[188, 222], [212, 222]], NEAR, 20) +
      line([[184, 156], [192, 196], [204, 176]]) + line([[232, 156], [224, 196], [212, 176]]) +
      gobletDb([208, 176]) + muscle([250, 236], 30, 7, 16) +                // straight leg's adductors
      arrow('M 240 190 Q 270 160 300 140')),
  ],

  Custom_Dumbbell_Lateral_Lunge: [
    frame('Start — feet together, a dumbbell in each hand',
      torso([250, 150], [250, 74]) + head([250, 50]) + line([[240, 150], [260, 150]], NEAR, 20) +
      line([[242, 152], [242, 208], [242, 262]]) + line([[234, 268], [248, 268]], NEAR, 8) +
      line([[258, 152], [258, 208], [258, 262]]) + line([[252, 268], [266, 268]], NEAR, 8) +
      line([[226, 84], [218, 126], [214, 166]]) + line([[274, 84], [282, 126], [286, 166]]) +
      sideDb([214, 166]) + sideDb([286, 166]) +
      arrow('M 225 250 Q 190 245 160 258')),
    frame('Step wide, sit back into that hip — trailing leg straight',
      line([[194, 207], [150, 198], [142, 262]]) + line([[132, 268], [150, 266]], NEAR, 8) +
      line([[216, 207], [255, 235], [293, 262]]) + line([[285, 268], [303, 266]], NEAR, 8) +
      torso([205, 203], [198, 130]) + head([196, 108]) + line([[194, 205], [216, 205]], NEAR, 20) +
      line([[175, 140], [170, 180], [168, 214]]) + line([[221, 140], [214, 182], [210, 218]]) +
      sideDb([168, 214]) + sideDb([210, 218]) + muscle([255, 234], 26, 7, 35) + // trailing leg's adductors
      arrow('M 250 185 Q 280 160 305 158')),
  ],

  Custom_Copenhagen_Plank: [
    frame('Start — top knee on the bench, elbow under the shoulder',
      `<rect x="262" y="212" width="150" height="12" rx="3" fill="#c9ccd1"/><rect x="272" y="224" width="9" height="48" fill="#c9ccd1"/><rect x="393" y="224" width="9" height="48" fill="#c9ccd1"/>` +
      line([[225, 244], [280, 262], [340, 265]], FAR) +                      // bottom leg on the floor
      line([[113, 222], [113, 262], [135, 266]], FAR) +                      // supporting forearm
      line([[113, 222], [225, 240]], NEAR, 26) + head([86, 218]) +
      line([[225, 240], [275, 205], [335, 205]]) +
      line([[120, 216], [165, 220], [210, 232]]) +                           // top arm on the hip
      muscle([250, 226], 22, 6, -35) +
      arrow('M 205 214 L 205 176')),
    frame('Hold — shoulder, hip and knee in one line; squeeze the bench',
      `<rect x="262" y="212" width="150" height="12" rx="3" fill="#c9ccd1"/><rect x="272" y="224" width="9" height="48" fill="#c9ccd1"/><rect x="393" y="224" width="9" height="48" fill="#c9ccd1"/>` +
      line([[213, 212], [262, 236], [318, 248]], FAR) +                      // bottom leg hangs, off the floor
      line([[100, 218], [100, 262], [122, 266]], FAR) +
      line([[100, 218], [213, 210]], NEAR, 26) + head([73, 220]) +
      line([[213, 210], [275, 205], [335, 205]]) +
      line([[108, 212], [155, 204], [200, 202]]) +
      muscle([244, 213], 24, 6, -4)),
  ],
};

// Write every frame under data/exercise-images/<id>/ and point the library
// rows at them. Only rows still on the empty placeholder are updated, so an
// image someone sets by hand is never clobbered.
export function installHipDemos(db, imgDir) {
  const upd = db.prepare(`UPDATE exercises SET images = ? WHERE id = ? AND images = '[]'`);
  let set = 0;
  for (const [id, frames] of Object.entries(DEMOS)) {
    mkdirSync(join(imgDir, id), { recursive: true });
    const rels = frames.map((svg, i) => {
      writeFileSync(join(imgDir, id, `${i}.svg`), svg);
      return `${id}/${i}.svg`;
    });
    set += upd.run(JSON.stringify(rels), id).changes;
  }
  return set;
}
