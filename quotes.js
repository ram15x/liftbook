// Original lines written for Liftbook. Blunt on purpose.
export const QUOTES = [
  'The bar does not care about your mood.',
  'Log it or it did not happen.',
  'One more clean rep beats three sloppy ones.',
  'Progress is boring on purpose. Show up anyway.',
  'Last week is the only opponent that matters.',
  'Add a little weight. Or a rep. Just add something.',
  'Skipping today is also a decision. Make it honestly.',
  'Strong is built in the weeks nobody claps for.',
  'Warm up properly. Injuries do not respect plans.',
  'Sleep is a training variable. Treat it like one.',
  'Eat enough protein. Then lift something heavy.',
  'Soreness is not a scoreboard. The log is.',
  'Form first. The numbers will catch up.',
  'Rest the muscle, not the habit.',
  'Small jumps, many weeks. That is the whole trick.',
  'You will not feel ready. Load the bar anyway.',
];
export const quoteOfDay = (key) => { let h = 0; for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return QUOTES[h % QUOTES.length]; };
export const randomQuote = () => QUOTES[Math.floor(Math.random() * QUOTES.length)];
