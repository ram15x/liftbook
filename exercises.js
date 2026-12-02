// Starter library. Muscle assignments are the common textbook ones, not measurements.
// id is stable so templates and history survive renames.
// `needs` lists equipment TYPES (not brands) the exercise requires; a gym "has" a set of these.

export const SEED_V = 2; // bump when adding exercises: new ones are added once for existing users

export const EQUIPMENT = [
  { id: 'barbell', name: 'Barbell + rack' },
  { id: 'bench', name: 'Bench' },
  { id: 'dumbbell', name: 'Dumbbells' },
  { id: 'ezbar', name: 'EZ bar' },
  { id: 'cable', name: 'Cable machine' },
  { id: 'smith', name: 'Smith machine' },
  { id: 'pullup', name: 'Pull-up bar' },
  { id: 'dip', name: 'Dip bars' },
  { id: 'legpress', name: 'Leg press' },
  { id: 'hack', name: 'Hack squat' },
  { id: 'legext', name: 'Leg extension' },
  { id: 'legcurl', name: 'Leg curl' },
  { id: 'pecdeck', name: 'Pec deck' },
  { id: 'latpd', name: 'Lat pulldown' },
  { id: 'seatedrow', name: 'Machine row' },
  { id: 'chestpress', name: 'Chest press machine' },
  { id: 'shpress', name: 'Shoulder press machine' },
  { id: 'calfm', name: 'Calf raise machine' },
  { id: 'hyper', name: 'Back extension bench' },
];

// Free weights and bodyweight kit weigh the same everywhere, so strength trends carry across gyms.
// Machines and cables differ by brand and stack ratio, so their trends are kept per gym.
export const PORTABLE = new Set(['barbell', 'bench', 'dumbbell', 'ezbar', 'pullup', 'dip']);

const E = (id, name, primary, secondary = [], needs = []) => ({ id, name, primary, secondary, needs });

export const SEED_EXERCISES = [
  // Chest
  E('bench', 'Bench Press (Barbell)', 'Chest', ['Triceps', 'Shoulders'], ['barbell', 'bench']),
  E('incdb', 'Incline Press (Dumbbell)', 'Chest', ['Shoulders', 'Triceps'], ['dumbbell', 'bench']),
  E('dbbench', 'Dumbbell Bench Press', 'Chest', ['Triceps', 'Shoulders'], ['dumbbell', 'bench']),
  E('chestpress', 'Chest Press (Machine)', 'Chest', ['Triceps', 'Shoulders'], ['chestpress']),
  E('pecdeck', 'Pec Deck', 'Chest', [], ['pecdeck']),
  E('cblfly', 'Cable Fly', 'Chest', [], ['cable']),
  E('dip', 'Chest Dip', 'Chest', ['Triceps'], ['dip']),
  E('pushup', 'Push-up', 'Chest', ['Triceps', 'Shoulders']),
  // Back
  E('row', 'Barbell Row', 'Back', ['Biceps'], ['barbell']),
  E('latpd', 'Lat Pulldown', 'Back', ['Biceps'], ['latpd']),
  E('pullup', 'Pull-up', 'Back', ['Biceps'], ['pullup']),
  E('cblrow', 'Seated Cable Row', 'Back', ['Biceps'], ['cable']),
  E('mrow', 'Machine Row', 'Back', ['Biceps'], ['seatedrow']),
  E('dbrow', 'One-arm Dumbbell Row', 'Back', ['Biceps'], ['dumbbell']),
  E('deadlift', 'Deadlift', 'Back', ['Glutes', 'Hamstrings'], ['barbell']),
  E('backext', 'Back Extension', 'Back', ['Glutes', 'Hamstrings'], ['hyper']),
  // Shoulders
  E('ohp', 'Overhead Press (Barbell)', 'Shoulders', ['Triceps'], ['barbell']),
  E('dbohp', 'Shoulder Press (Dumbbell)', 'Shoulders', ['Triceps'], ['dumbbell']),
  E('shpress', 'Shoulder Press (Machine)', 'Shoulders', ['Triceps'], ['shpress']),
  E('latraise', 'Lateral Raise', 'Shoulders', [], ['dumbbell']),
  E('cbllat', 'Cable Lateral Raise', 'Shoulders', [], ['cable']),
  E('reardelt', 'Rear Delt Fly', 'Shoulders', [], ['dumbbell']),
  E('facepull', 'Face Pull', 'Shoulders', ['Back'], ['cable']),
  // Biceps
  E('curl', 'Barbell Curl', 'Biceps', [], ['barbell']),
  E('ezcurl', 'EZ-bar Curl', 'Biceps', [], ['ezbar']),
  E('dbcurl', 'Dumbbell Curl', 'Biceps', [], ['dumbbell']),
  E('hammer', 'Hammer Curl', 'Biceps', ['Forearms'], ['dumbbell']),
  E('cblcurl', 'Cable Curl', 'Biceps', [], ['cable']),
  // Triceps
  E('pushdown', 'Triceps Pushdown', 'Triceps', [], ['cable']),
  E('skull', 'Skull Crusher', 'Triceps', [], ['ezbar', 'bench']),
  E('ohext', 'Overhead Triceps Extension', 'Triceps', [], ['dumbbell']),
  E('benchdip', 'Bench Dip', 'Triceps', ['Chest'], ['bench']),
  // Legs
  E('squat', 'Squat (Barbell)', 'Quads', ['Glutes'], ['barbell']),
  E('smithsq', 'Smith Machine Squat', 'Quads', ['Glutes'], ['smith']),
  E('goblet', 'Goblet Squat', 'Quads', ['Glutes'], ['dumbbell']),
  E('legpress', 'Leg Press', 'Quads', ['Glutes'], ['legpress']),
  E('hacksq', 'Hack Squat', 'Quads', ['Glutes'], ['hack']),
  E('legext', 'Leg Extension', 'Quads', [], ['legext']),
  E('lunge', 'Walking Lunge', 'Quads', ['Glutes']),
  E('rdl', 'Romanian Deadlift', 'Hamstrings', ['Glutes', 'Back'], ['barbell']),
  E('dbrdl', 'Dumbbell Romanian Deadlift', 'Hamstrings', ['Glutes', 'Back'], ['dumbbell']),
  E('legcurl', 'Leg Curl', 'Hamstrings', [], ['legcurl']),
  E('hipthrust', 'Hip Thrust', 'Glutes', ['Hamstrings'], ['barbell', 'bench']),
  E('glutebridge', 'Glute Bridge', 'Glutes', ['Hamstrings']),
  E('calfraise', 'Standing Calf Raise', 'Calves', [], ['calfm']),
  E('seatcalf', 'Seated Calf Raise', 'Calves', [], ['calfm']),
  E('bwcalf', 'Bodyweight Calf Raise', 'Calves'),
  // Core and arms
  E('crunch', 'Cable Crunch', 'Abs', [], ['cable']),
  E('legraise', 'Hanging Leg Raise', 'Abs', [], ['pullup']),
  E('plank', 'Plank (reps = seconds/10)', 'Abs'),
  E('wristcurl', 'Wrist Curl', 'Forearms', [], ['dumbbell']),
];

// Split presets reference exercise ids above.
export const PRESETS = [
  {
    name: 'Push / Pull / Legs',
    days: [
      { name: 'Push', ex: ['bench', 'dbohp', 'incdb', 'latraise', 'pushdown', 'ohext'] },
      { name: 'Pull', ex: ['latpd', 'row', 'cblrow', 'reardelt', 'dbcurl', 'hammer'] },
      { name: 'Legs', ex: ['squat', 'rdl', 'legpress', 'legcurl', 'calfraise', 'crunch'] },
    ],
  },
  {
    name: 'Upper / Lower',
    days: [
      { name: 'Upper', ex: ['bench', 'row', 'dbohp', 'latpd', 'dbcurl', 'pushdown'] },
      { name: 'Lower', ex: ['squat', 'rdl', 'legpress', 'legcurl', 'calfraise', 'legraise'] },
    ],
  },
  {
    name: 'Full body',
    days: [{ name: 'Full body', ex: ['squat', 'bench', 'row', 'dbohp', 'rdl', 'dbcurl', 'pushdown'] }],
  },
];
