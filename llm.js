// OpenRouter / Groq client + prompts (both speak the OpenAI chat format). Runs in the browser with the user's own key (kept on the device).
// All model output goes through core.normItems / parseLooseJSON, which treat it as untrusted.
import { parseLooseJSON, normItems, normExercise } from './core.js';

export const PROVIDERS = {
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', keyHint: 'sk-or-...', keyUrl: 'https://openrouter.ai/keys' },
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1', keyHint: 'gsk_...', keyUrl: 'https://console.groq.com/keys' },
};
const prov = (p) => PROVIDERS[p] || PROVIDERS.openrouter;
// Reasoning models spend part of max_tokens on hidden thinking, so a small cap can return an EMPTY answer.
const isReasoning = (m) => /gpt-oss|qwen3|deepseek-r|-r1|\bo[134]\b|reason|thinking/i.test(m || '');
const stripThink = (t) => t.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

export async function chat({ provider = 'openrouter', key, model, messages, signal, maxTokens = 1800, temperature = 0.2 }) {
  const P = prov(provider);
  if (!key) throw new Error(`Add your ${P.name} key in More → AI.`);
  if (!model) throw new Error('Choose a model in More → AI.');
  if (isReasoning(model)) maxTokens = Math.max(maxTokens * 2, 1500);
  let res;
  try {
    res = await fetch(`${P.base}/chat/completions`, {
      method: 'POST', signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(provider === 'openrouter' ? { 'X-Title': 'Liftbook' } : {}) },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(provider === 'groq' && /gpt-oss/i.test(model) ? { reasoning_effort: 'low' } : {}) }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(`Could not reach ${P.name} (offline, blocked, or the browser refused a cross-origin call).`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText || 'request failed';
    const hint = res.status === 401 ? ' (check the key)' : res.status === 402 ? ' (credits needed for this model)' : res.status === 429 ? ' (rate limited, wait and retry)' : '';
    throw new Error(`${P.name} ${res.status}: ${msg}${hint}`);
  }
  const raw = data?.choices?.[0]?.message?.content;
  const text = typeof raw === 'string' ? stripThink(raw) : raw;
  if (typeof text !== 'string' || !text) throw new Error('The model returned an empty answer. Try again or pick another model.');
  return text;
}

// OpenRouter's list is public; Groq's needs the key. Returns [{id, name, vision, free}].
// Vision on Groq is a guess from the model id (their list does not say), so treat it as a hint.
export async function listModels({ provider = 'openrouter', key = '' } = {}) {
  const P = prov(provider);
  let res;
  try { res = await fetch(`${P.base}/models`, provider === 'groq' ? { headers: { Authorization: `Bearer ${key}` } } : undefined); }
  catch (e) { throw new Error(`Could not reach ${P.name} to load models. You can still type a model id by hand.`); }
  if (res.status === 401) throw new Error(`${P.name} rejected the key. Check it and try again.`);
  if (!res.ok) throw new Error(`Could not load models (${res.status})`);
  const data = await res.json();
  if (provider === 'groq') {
    return (data.data || []).filter((m) => m.id && !/whisper|tts|guard|orpheus|playai|embed|prompt-guard/i.test(m.id) && m.active !== false)
      .map((m) => ({ id: m.id, name: m.id, vision: /vision|scout|maverick/i.test(m.id), free: true })).sort((a, b) => a.id.localeCompare(b.id));
  }
  return (data.data || [])
    .map((m) => ({
      id: m.id, name: m.name || m.id,
      vision: (m.architecture?.input_modalities || []).includes('image'),
      free: Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0,
    }))
    .sort((a, b) => Number(b.free) - Number(a.free) || a.id.localeCompare(b.id));
}

const FOOD_RULES = `Return ONLY JSON, no commentary: {"items":[{"name":string,"grams":number,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number}]}.
Each item's grams, kcal and macros are for the whole portion as eaten (not per 100 g). Use cooked weights for cooked food. Recognise common Indian dishes. If unsure, give your best estimate rather than refusing.`;

export async function foodFromPhoto({ provider, key, model, dataUrl, note }) {
  const text = await chat({ provider, key, model, messages: [{ role: 'user', content: [
    { type: 'text', text: `Identify each food item on this plate or in this meal and estimate its weight and nutrition.\n${FOOD_RULES}${note ? `\nUser note: ${note}` : ''}` },
    { type: 'image_url', image_url: { url: dataUrl } },
  ] }] });
  return parseFood(text);
}

export async function foodFromText({ provider, key, model, description }) {
  const text = await chat({ provider, key, model, messages: [{ role: 'user', content:
    `The user ate the following. Use any weights they gave exactly; if they gave only a count or a bowl/plate size, estimate a typical weight.\n"""${description}"""\n${FOOD_RULES}` }] });
  return parseFood(text);
}

function parseFood(text) {
  const parsed = parseLooseJSON(text);
  const { items, dropped } = normItems(parsed);
  if (!items.length) throw new Error('Could not read any food items from the answer. Try again or pick another model.');
  return { items, dropped };
}

export async function mealPlan({ provider, key, model, targets, prefs }) {
  const text = await chat({ provider, key, model, maxTokens: 2600, messages: [{ role: 'user', content:
`Plan one day of meals. Targets: about ${targets.kcal} kcal, ${targets.protein} g protein, ${targets.carbs} g carbs, ${targets.fat} g fat.
Diet: ${prefs.diet}. Meals per day: ${prefs.meals}. Cuisine: ${prefs.cuisine || 'Indian'}. ${prefs.notes ? `Notes: ${prefs.notes}.` : ''}
Use ordinary home-cooked or easily bought foods with realistic portions.
Return ONLY JSON: {"meals":[{"name":string,"items":[{"name":string,"grams":number,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number}]}]}` }] });
  const parsed = parseLooseJSON(text);
  const meals = (parsed?.meals || []).map((m) => ({ name: String(m?.name || 'Meal').slice(0, 40), ...normItems(m?.items) })).filter((m) => m.items.length);
  if (!meals.length) throw new Error('Could not read a meal plan from the answer. Try again or pick another model.');
  return meals;
}

// Identify a gym machine or exercise by name (big gyms have branded and unusual machines).
// The model may say it does not know; we never invent muscles for something it cannot place.
export async function exerciseFromText({ provider, key, model, query, equipment }) {
  const ids = equipment.map((e) => e.id);
  const text = await chat({ provider, key, model, maxTokens: 500, messages: [{ role: 'user', content:
`A gym member searched for this exercise or machine: "${query}".
Identify it and say which muscles it trains. If you do not recognise it with reasonable confidence, say so instead of guessing.
Muscle names must be from: Chest, Back, Shoulders, Biceps, Triceps, Quads, Hamstrings, Glutes, Calves, Abs, Forearms.
Equipment must be one id from this list, or "" if none fits: ${equipment.map((e) => `${e.id} (${e.name})`).join(', ')}.
Return ONLY JSON: {"unknown":false,"name":string,"primary":string,"secondary":[string],"equipment":string,"note":"one short sentence on how it is done"}
or {"unknown":true} if you are not sure.` }] });
  return normExercise(parseLooseJSON(text), ids) || false; // false = not recognised (null is reserved for cancelled/failed)
}

// ---- Coach ----
// Facts are computed in code (core.coachFacts). The model argues from them; it is not asked to count.
export const COACH_RULES = `You are a gym coach inside a training log app. Be direct and honest. Do not flatter and do not pad. If the numbers show a problem (a muscle trained too often, a lift stalling, protein too low, a weak plan), say so plainly and say what to change. Use ONLY the facts supplied below for anything about this person's history; if something is not in the facts, say you cannot tell. Never invent numbers, dates or lifts. Be blunt about the work, never about the person: no insults, name-calling or mocking. Keep answers short: under 180 words unless asked for more. No medical diagnosis; for pain, injury or health conditions tell them to see a professional. Plain text, no markdown tables.`;

const factsBlock = (facts) => `FACTS (computed by the app, trust these):
${JSON.stringify(facts)}`;

export async function coachAsk({ provider, key, model, persona, facts, task, signal }) {
  return chat({ provider, key, model, signal, maxTokens: 700, temperature: 0.5, messages: [
    { role: 'system', content: `${COACH_RULES}
Your name is ${persona.name}. ${persona.voice}` },
    { role: 'user', content: `${factsBlock(facts)}

TASK: ${task}` },
  ] });
}

// Today's suggestion: structured so each pick can be added with one tap. Picks must be ids we supplied.
export async function coachPlan({ provider, key, model, persona, facts, library, signal }) {
  const text = await chat({ provider, key, model, signal, maxTokens: 900, temperature: 0.3, messages: [
    { role: 'system', content: `${COACH_RULES}
Your name is ${persona.name}. ${persona.voice}` },
    { role: 'user', content: `${factsBlock(facts)}

AVAILABLE EXERCISES (id|name|primary muscle):
${library.map((e) => `${e.id}|${e.name}|${e.primary}`).join('\n')}

TASK: Pick today's session. Avoid muscles flagged as still recovering. Prefer muscles that are behind on weekly sets or not trained for a while. 4 to 6 exercises, each from the list above, using the id exactly.
Return ONLY JSON: {"verdict":"2-3 blunt sentences on what today should be and why, citing numbers from the facts","picks":[{"id":string,"sets":number,"reps":string,"why":"one short reason"}],"warnings":[string]}` },
  ] });
  const p = parseLooseJSON(text);
  if (!p || typeof p !== 'object') throw new Error('Could not read a plan from the answer. Try again or pick another model.');
  const ids = new Set(library.map((e) => e.id));
  const picks = (Array.isArray(p.picks) ? p.picks : []).filter((x) => x && ids.has(x.id)).slice(0, 8).map((x) => ({
    id: x.id, sets: Math.min(8, Math.max(1, Math.round(Number(x.sets)) || 3)), reps: String(x.reps ?? '8-12').replace(/[<>]/g, '').slice(0, 12), why: String(x.why ?? '').replace(/[<>]/g, '').slice(0, 160),
  }));
  if (!picks.length) throw new Error('The model did not pick any exercise from your library. Try again.');
  return { verdict: String(p.verdict ?? '').replace(/[<>]/g, '').slice(0, 600), picks, warnings: (Array.isArray(p.warnings) ? p.warnings : []).slice(0, 4).map((w) => String(w).replace(/[<>]/g, '').slice(0, 200)) };
}

// Downscale a photo before upload: phone photos are several MB, vision models do not need that.
export function resizeImage(file, max = 1024, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
    img.src = url;
  });
}

// Open Food Facts barcode lookup (per-100 g values come from core.fromOFF).
export async function lookupBarcode(code) {
  if (!/^\d{8,14}$/.test(code)) throw new Error('A barcode is 8 to 14 digits.');
  let res;
  try { res = await fetch(`https://world.openfoodfacts.org/api/v3/product/${code}.json?fields=product_name,generic_name,brands,nutriments,serving_size`); }
  catch (e) { throw new Error('Could not reach Open Food Facts.'); }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Open Food Facts error ${res.status}`);
  return res.json();
}
