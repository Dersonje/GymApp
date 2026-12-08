// Hip abductor / adductor work, added 2026-10-15.
//
// WHY THESE EXIST AS CUSTOM ENTRIES: the seeded library filters free-exercise-db
// down to barbell / dumbbell / body-only / e-z curl / other. Every one of the
// eight abductor-primary exercises in that dataset is lost to the filter — six
// are classed as stretching, and the only two real strength movements need a
// band (Monster Walk) or a machine (Thigh Abductor). Adductors survive with
// four, all of them lateral plyometrics, none loaded.
//
// That gap is an artefact of the dataset, not of the equipment: side-lying hip
// abduction needs nothing at all. So rather than teach the body map to show the
// abductors as permanently untrainable, the library gets the entries it should
// have had.
//
// Installed by scripts/library-install.mjs, so the definitions live in exactly one place.

export const HIP_EXERCISES = [
  {
    id: 'Custom_Side_Lying_Hip_Abduction', name: 'Side-Lying Hip Abduction',
    equipment: 'body only', category: 'strength',
    primary: ['abductors'], secondary: ['glutes'], cardio: 0,
    instructions: [
      'Lie on one side with the hips stacked vertically, bottom knee bent for balance, top leg straight.',
      'Rotate the top leg a few degrees toes-down before you lift — that keeps glute medius leading instead of TFL and hip flexor.',
      'Raise the top leg to about 30-45 degrees without letting the pelvis roll backward.',
      'Lower under control and stop just short of resting the leg down between reps.',
      'Once 20 clean reps are easy, hold a dumbbell just above the knee.'],
  },
  {
    id: 'Custom_Standing_Hip_Abduction', name: 'Standing Hip Abduction',
    equipment: 'body only', category: 'strength',
    primary: ['abductors'], secondary: ['glutes', 'abdominals'], cardio: 0,
    instructions: [
      'Stand tall beside a wall or rack, hand resting on it for balance only — not for support.',
      'Keep both legs straight and the pelvis level; do not lean away from the working leg.',
      'Sweep the outside leg out to roughly 30 degrees, leading with the heel.',
      'Lower slowly. The standing leg is working too — its glute medius is holding you level the whole set.',
      'Load it by holding a dumbbell in the opposite hand.'],
  },
  {
    id: 'Custom_Dumbbell_Cossack_Squat', name: 'Dumbbell Cossack Squat',
    equipment: 'dumbbell', category: 'strength',
    primary: ['adductors'], secondary: ['quadriceps', 'glutes', 'hamstrings'], cardio: 0,
    instructions: [
      'Stand wide with the toes turned slightly out, holding one dumbbell at chest height as a counterbalance.',
      'Shift into one hip, bending that knee while the other leg stays straight with the toes lifted.',
      'Descend until the straight leg’s inner thigh is under a deep stretch, keeping the torso as upright as you can.',
      'Drive back to centre through the bent leg’s heel, then alternate sides.',
      'Keep both heels down; only let one rise if ankle mobility leaves no choice.'],
  },
  {
    id: 'Custom_Dumbbell_Lateral_Lunge', name: 'Dumbbell Lateral Lunge',
    equipment: 'dumbbell', category: 'strength',
    primary: ['adductors'], secondary: ['quadriceps', 'glutes'], cardio: 0,
    instructions: [
      'Start standing with feet together, a dumbbell in each hand or one held at the chest.',
      'Take a wide step directly out to the side and sit back into that hip, keeping the trailing leg straight.',
      'Keep the stepping foot flat and the knee tracking over the toes; the stretch belongs in the trailing inner thigh.',
      'Push off the stepping leg to return to the start. Finish all reps on one side or alternate.',
      'Step further out to bias the adductors harder.'],
  },
  {
    id: 'Custom_Copenhagen_Plank', name: 'Copenhagen Plank',
    equipment: 'body only', category: 'strength',
    primary: ['adductors'], secondary: ['abdominals', 'glutes'], cardio: 0,
    instructions: [
      'Lie on your side with the top leg’s inner knee (short lever) or ankle (long lever) resting on a bench.',
      'Support yourself on the bottom forearm with the elbow directly under the shoulder.',
      'Lift the hips until shoulder, hip and ankle line up, squeezing the bench with the top leg’s adductor.',
      'Start with the knee on the bench and progress to the ankle before adding time.',
      'Hold for time, keeping the bottom leg off the floor once you are strong enough.'],
  },
];
