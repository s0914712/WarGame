/**
 * 「查地點」的標記：圖釘 + 名稱 + ×。
 *
 * 用 DOM（mapboxgl.Marker）而不是地圖圖層 → 切底圖不必重掛，插上 / 拿掉也不會讓整張地圖重畫。
 * 標記本身不擋滑鼠（點得到底下的單位），只有 × 收得到點擊。
 */
import mapboxgl from "mapbox-gl";
import { langStore } from "../wargame/i18n/lang";
import { placeName, placeStore } from "../wargame/places/placeStore";
import { scenarioStore } from "../wargame/scenarioStore";
import { viewStore } from "../wargame/viewStore";

const PIN = `<svg width="26" height="34" viewBox="0 0 26 34" aria-hidden="true" style="display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.55))">
<path d="M13 1C6.4 1 1 6.3 1 12.9 1 21.6 13 33 13 33s12-11.4 12-20.1C25 6.3 19.6 1 13 1z" fill="#0ea5e9" stroke="#f8fafc" stroke-width="2"/>
<circle cx="13" cy="13" r="4.6" fill="#f8fafc"/></svg>`;

export function attachPlaceMarker(map: mapboxgl.Map): () => void {
  let marker: mapboxgl.Marker | null = null;
  let key = "";

  const sync = () => {
    const { picked, pin } = placeStore.get();
    const en = langStore.get() === "en";
    const next = picked && pin ? `${picked.id}|${picked.lng},${picked.lat}|${en}` : "";
    if (next === key) return;
    key = next;
    marker?.remove();
    marker = null;
    if (!picked || !next) return;

    const el = document.createElement("div");
    el.dataset.testid = "place-marker";
    el.setAttribute("aria-label", placeName(picked, en));
    el.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:3px;pointer-events:none;font-family:ui-sans-serif,system-ui,sans-serif";
    const tag = document.createElement("div");
    tag.style.cssText = "display:flex;align-items:center;gap:4px;max-width:240px;padding:3px 4px 3px 9px;border-radius:6px;background:rgba(15,23,42,.94);border:1px solid #38bdf8;color:#f8fafc;font-size:13px;font-weight:700;line-height:1.3;box-shadow:0 3px 10px rgba(0,0,0,.45)";
    const name = document.createElement("span");
    name.textContent = placeName(picked, en);
    name.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    const x = document.createElement("button");
    x.type = "button";
    x.dataset.testid = "place-marker-clear";
    x.textContent = "×";
    x.title = x.ariaLabel = en ? "Remove marker" : "清除標記";
    x.style.cssText = "pointer-events:auto;flex-shrink:0;width:22px;height:22px;border:none;border-radius:4px;background:transparent;color:#cbd5e1;font-size:17px;line-height:1;cursor:pointer;padding:0";
    // 這一下不能傳到地圖：會變成下移動令、放單位或取消選取
    for (const t of ["mousedown", "pointerdown", "touchstart", "dblclick", "contextmenu"]) x.addEventListener(t, (e) => e.stopPropagation());
    x.addEventListener("click", (e) => { e.stopPropagation(); placeStore.clear(); });
    tag.append(name, x);
    el.append(tag);
    el.insertAdjacentHTML("beforeend", PIN);
    marker = new mapboxgl.Marker({ element: el, anchor: "bottom" }).setLngLat([picked.lng, picked.lat]).addTo(map);
  };

  // 換場景 / 換視角：單位和推演標籤可能已不存在或不該看得到 → 收掉；地名、座標、參考圖層留著
  const scene = () => `${scenarioStore.getState().scenario.id}|${viewStore.getActiveView()}`;
  let at = scene();
  const onScene = () => {
    if (scene() === at) return;
    at = scene();
    if (placeStore.get().picked?.label?.scene) placeStore.clear();
  };

  sync();
  const off = [placeStore.subscribe(sync), langStore.subscribe(sync), scenarioStore.subscribe(onScene), viewStore.subscribe(onScene)];
  return () => { for (const f of off) f(); marker?.remove(); };
}
