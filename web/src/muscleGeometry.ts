// Body-map geometry for the Trends muscle diagram.
//
// Front view is centred on x=55, back view on x=165; both run y=7..216 inside a
// 220x224 viewBox. Every path is authored for the viewer's LEFT half only and
// drawn twice — once as-is, once mirrored about the view's centre (front 110,
// back 330) — so a pair can never drift out of symmetry and there's half as
// much path data to get wrong.
//
// BODY is a neutral under-layer of overlapping torso/limb blocks. They share a
// fill, so they union visually, and they sit beneath the muscles to fill the
// gaps between bellies (ribs, joints, tendons) — without it those gaps read as
// holes punched through the figure rather than as a body.
//
// Shapes are stylised rather than medical: each region has to be big enough to
// hit with a thumb on a phone, and has to stay recognisable at ~170px tall.
//
// Import-free so scripts/muscle-map.test.mjs can load it straight under node.

export type View = 'front' | 'back';
/** [view, path, mirrored?] */
export type Shape = [View, string, boolean?];
/** [muscle, view, path, mirrored?] */
export type Region = [string, View, string, boolean?];

export const VIEWBOX = { w: 220, h: 224 };
export const MIRROR_AXIS: Record<View, number> = { front: 110, back: 330 };

export const BODY: Shape[] = [
  ['front', 'M38,42 C34,58 33,80 35,100 L37,120 L73,120 L75,100 C77,80 76,58 72,42 Z'],
  ['front', 'M24,50 C20,60 19,76 21,91 L32,91 C33,76 33,60 31,48 Z', true],
  ['front', 'M19,86 C16,97 15,110 16,119 L27,121 C29,110 30,97 29,86 Z', true],
  ['front', 'M36,103 L74,103 L73,124 C66,131 60,134 55,134 C50,134 44,131 37,124 Z'],
  ['front', 'M36,110 C34,126 34,146 36,160 C37,168 39,172 44,173 L52,173 C53,160 53,130 52,110 Z', true],
  ['front', 'M38,170 C36,182 36,196 38,207 L50,207 C52,196 52,182 50,170 Z', true],
  ['back',  'M148,42 C142,48 138,58 139,70 C140,84 144,100 146,120 L184,120 C186,100 190,84 191,70 C192,58 188,48 182,42 Z'],
  ['back',  'M134,50 C130,60 129,76 131,91 L142,91 C143,76 143,60 141,48 Z', true],
  ['back',  'M129,86 C126,97 125,110 126,119 L137,121 C139,110 140,97 139,86 Z', true],
  ['back',  'M146,103 L184,103 L183,124 C176,131 170,134 165,134 C160,134 154,131 147,124 Z'],
  ['back',  'M146,110 C144,126 144,146 146,160 C147,168 149,172 154,173 L162,173 C163,160 163,130 162,110 Z', true],
  ['back',  'M148,170 C146,182 146,196 148,207 L160,207 C162,196 162,182 160,170 Z', true],
];

export const NEUTRAL: Shape[] = [
  ['front', 'M55,7 C62,7 66,13 66,20 C66,28 61,33 55,33 C49,33 44,28 44,20 C44,13 48,7 55,7 Z'],
  ['front', 'M16,117 C12,122 12,131 16,134 C21,136 26,132 26,126 L25,118 Z', true],
  ['front', 'M36,163 C40,160 49,160 53,163 C55,167 55,173 53,176 C48,178 41,178 36,176 C34,173 34,167 36,163 Z', true],
  ['front', 'M37,203 L50,203 L51,215 L35,215 Z', true],
  ['back',  'M165,7 C172,7 176,13 176,20 C176,28 171,33 165,33 C159,33 154,28 154,20 C154,13 158,7 165,7 Z'],
  ['back',  'M126,117 C122,122 122,131 126,134 C131,136 136,132 136,126 L135,118 Z', true],
  ['back',  'M146,163 C150,160 159,160 163,163 C165,167 165,173 163,176 C158,178 151,178 146,176 C144,173 144,167 146,163 Z', true],
  ['back',  'M147,203 L160,203 L161,215 L145,215 Z', true],
];

export const REGIONS: Region[] = [
  // ---------- front ----------
  ['neck',        'front', 'M48,29 L62,29 L62,36 C62,40 59,42 55,42 C51,42 48,40 48,36 Z'],
  ['traps',       'front', 'M50,33 L38,43 L34,50 L49,43 C50,40 50,36 50,33 Z', true],
  // The cap is split down its length: the inner band is the anterior head you
  // see from the front, the outer band the lateral head wrapping the joint.
  ['front delt',  'front', 'M38,43 C35,44 32,47 31,52 C30,58 30,64 32,70 C35,69 38,63 39,56 C39,50 40,46 38,43 Z', true],
  ['side delt',   'front', 'M35,44 C29,46 24,51 23,60 C22,67 25,71 30,70 C31,70 32,70 32,70 C30,64 30,58 31,52 C32,47 33,45 35,44 Z', true],
  ['chest',       'front', 'M41,46 C47,45 52,48 54,51 L54,71 C46,74 41,71 39,64 C37,56 38,50 41,46 Z', true],
  ['biceps',      'front', 'M26,61 C22,66 21,75 22,84 C23,90 28,92 31,88 C33,82 32,72 31,65 C30,61 28,59 26,61 Z', true],
  ['forearms',    'front', 'M21,87 C18,95 16,106 16,114 C16,120 21,122 24,118 C27,111 29,99 29,89 C27,85 23,84 21,87 Z', true],
  ['abdominals',  'front', 'M44,73 L54,73 L54,113 C48,113 44,107 43,100 C42,90 42,81 44,73 Z', true],
  ['abductors',   'front', 'M36,101 C32,107 31,119 34,128 L43,125 C41,117 41,108 42,101 Z', true],
  ['quadriceps',  'front', 'M40,111 C35,118 34,132 35,146 C36,157 39,164 44,165 C48,164 50,158 50,148 L50,115 C47,111 43,110 40,111 Z', true],
  ['adductors',   'front', 'M46,115 L53,115 L53,147 C49,146 46,140 45,131 C45,123 45,119 46,115 Z', true],
  ['calves',      'front', 'M38,174 C36,182 36,194 38,201 C41,205 47,205 50,201 C52,194 52,182 50,174 Z', true],
  // ---------- back ----------
  ['neck',        'back',  'M158,28 L172,28 L172,34 C172,38 169,40 165,40 C161,40 158,38 158,34 Z'],
  // slope from the neck out over each shoulder, then the upper-back triangle
  ['traps',       'back',  'M158,40 L147,43 L142,49 L151,54 L157,62 L162,72 L165,72 L165,40 Z', true],
  ['rear delt',   'back',  'M147,43 C144,44 141,47 140,52 C139,58 139,64 141,70 C145,69 148,63 149,56 C149,50 149,46 147,43 Z', true],
  ['side delt',   'back',  'M144,44 C138,46 134,51 133,60 C132,67 135,71 140,70 C141,70 141,70 141,70 C139,64 139,58 140,52 C141,47 142,45 144,44 Z', true],
  // rhomboid / rear-delt country between the shoulder blades
  ['middle back', 'back',  'M154,66 L165,76 L165,90 L156,86 C153,80 153,71 154,66 Z', true],
  // the wings: armpit, flaring wide, tapering into the waist
  ['lats',        'back',  'M149,64 C142,69 138,76 137,86 C138,96 144,104 152,102 L155,84 L152,68 Z', true],
  ['triceps',     'back',  'M136,61 C132,66 131,75 132,84 C133,90 138,92 141,88 C143,82 142,72 141,65 C140,61 138,59 136,61 Z', true],
  ['forearms',    'back',  'M131,87 C128,95 126,106 126,114 C126,120 131,122 134,118 C137,111 139,99 139,89 C137,85 133,84 131,87 Z', true],
  ['lower back',  'back',  'M155,88 L165,92 L165,110 L156,107 C153,101 153,94 155,88 Z', true],
  ['glutes',      'back',  'M153,106 C147,111 145,121 149,130 C153,137 159,139 165,136 L165,108 Z', true],
  ['abductors',   'back',  'M147,103 C142,108 142,119 146,126 L152,123 C150,116 150,108 151,103 Z', true],
  ['hamstrings',  'back',  'M150,137 C146,145 145,156 147,165 C149,171 153,167 158,167 C161,167 163,160 163,150 L163,137 Z', true],
  ['calves',      'back',  'M148,174 C146,182 146,194 148,201 C151,205 157,205 160,201 C162,194 162,182 160,174 Z', true],
];

