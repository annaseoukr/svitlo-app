// Група ДТЕК за адресою — з відкритого довідника адрес YASNO (той самий, що на сайті YASNO).
// Запити йдуть просто з телефона до YASNO; на сайт Dnipro media адреса не передається.
// Дніпропетровщина в YASNO: регіон 3, ДТЕК Дніпровські електромережі — 301, м. Дніпро — 6.
const BASE = 'https://app.yasno.ua/api/blackout-service/public/shutdowns/addresses/v2/';
const REGION = 3, DSO = 301;
export const DNIPRO = { id: 6, value: 'м. Дніпро' };

async function get(path, params) {
  const qs = Object.entries({ regionId: REGION, ...params, dsoId: DSO })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
  try {
    const r = await fetch(`${BASE}${path}?${qs}`, { headers: { Accept: 'application/json' }, signal: ctrl?.signal });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally { if (t) clearTimeout(t); }
}

const list = (x) => (Array.isArray(x) ? x.filter((i) => i && i.id != null && i.value) : []);
export const searchCities = async (query) => list(await get('cities', { query }));
export const searchStreets = async (cityId, query) => list(await get('streets', { cityId, query }));
export const searchHouses = async (cityId, streetId, query) => list(await get('houses', { cityId, streetId, query }));

// { cityId, streetId, houseId } → '13.1' або null
export async function groupFor(a) {
  const r = await get('group', { cityId: a.cityId, streetId: a.streetId, houseId: a.houseId });
  return r && Number.isInteger(r.group) && Number.isInteger(r.subgroup) ? `${r.group}.${r.subgroup}` : null;
}

export const addrLabel = (a) => (a ? `${a.city && a.cityId !== DNIPRO.id ? a.city + ', ' : ''}${a.street}, ${a.house}` : '');
