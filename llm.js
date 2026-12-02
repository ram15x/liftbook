// OpenRouter client + prompts. Runs in the browser with the user's own key (kept on the device).
// All model output goes through core.normItems / parseLooseJSON, which treat it as untrusted.
import { parseLooseJSON, normItems } from './core.js';

const BASE = 'https://openrouter.ai/api/v1';

export async function chat({ key, model, messages, signal, maxTokens = 1800 }) {
  if (!key) throw new Error('Add your OpenRouter key in More → AI.');
  if (!model) throw new Error('Choose a model in More → AI.');
  let res;
  try {
    res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST', signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Liftbook' },
      body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: maxTokens }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('Could not reach OpenRouter (offline, blocked, or the browser refused a cross-origin call).');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText || 'request failed';
    const hint = res.status === 401 ? ' (check the key)' : res.status === 402 ? ' (credits needed for this model)' : res.status === 429 ? ' (rate limited, wait and retry)' : '';
    throw new Error(`OpenRouter ${res.status}: ${msg}${hint}`);
  }
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('The model returned an empty answer. Try again or pick another model.');
  return text;
}

// Public endpoint, no key needed. Returns [{id, name, vision, free}] free models first.
export async function listModels() {
  let res;
  try { res = await fetch(`${BASE}/models`); } catch (e) { throw new Error('Could not reach OpenRouter to load models. You can still type a model id by hand.'); }
  if (!res.ok) throw new Error(`Could not load models (${res.status})`);
  const data = await res.json();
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

export async function foodFromPhoto({ key, model, dataUrl, note }) {
  const text = await chat({ key, model, messages: [{ role: 'user', content: [
    { type: 'text', text: `Identify each food item on this plate or in this meal and estimate its weight and nutrition.\n${FOOD_RULES}${note ? `\nUser note: ${note}` : ''}` },
    { type: 'image_url', image_url: { url: dataUrl } },
  ] }] });
  return parseFood(text);
}

export async function foodFromText({ key, model, description }) {
  const text = await chat({ key, model, messages: [{ role: 'user', content:
    `The user ate the following. Use any weights they gave exactly; if they gave only a count or a bowl/plate size, estimate a typical weight.\n"""${description}"""\n${FOOD_RULES}` }] });
  return parseFood(text);
}

function parseFood(text) {
  const parsed = parseLooseJSON(text);
  const { items, dropped } = normItems(parsed);
  if (!items.length) throw new Error('Could not read any food items from the answer. Try again or pick another model.');
  return { items, dropped };
}

export async function mealPlan({ key, model, targets, prefs }) {
  const text = await chat({ key, model, maxTokens: 2600, messages: [{ role: 'user', content:
`Plan one day of meals. Targets: about ${targets.kcal} kcal, ${targets.protein} g protein, ${targets.carbs} g carbs, ${targets.fat} g fat.
Diet: ${prefs.diet}. Meals per day: ${prefs.meals}. Cuisine: ${prefs.cuisine || 'Indian'}. ${prefs.notes ? `Notes: ${prefs.notes}.` : ''}
Use ordinary home-cooked or easily bought foods with realistic portions.
Return ONLY JSON: {"meals":[{"name":string,"items":[{"name":string,"grams":number,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number}]}]}` }] });
  const parsed = parseLooseJSON(text);
  const meals = (parsed?.meals || []).map((m) => ({ name: String(m?.name || 'Meal').slice(0, 40), ...normItems(m?.items) })).filter((m) => m.items.length);
  if (!meals.length) throw new Error('Could not read a meal plan from the answer. Try again or pick another model.');
  return meals;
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
