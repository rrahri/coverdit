// The partner map: every approved Coverdit partner, from the whole country down to
// one street. A pin says the place is a partner. It does not say what is on its
// wall right now.

const CATEGORY = {
  grocery: "Grocery store",
  restaurant: "Restaurant",
  cafe: "Cafe or bakery",
  barber_salon: "Barber or salon",
  clothing: "Clothing",
  pharmacy: "Pharmacy",
  laundry: "Laundry",
  transit: "Transit or rides",
  pantry: "Food pantry",
  shelter: "Shelter or services",
  farm: "Community farm",
  gas_station: "Gas station",
  other: "Partner",
};
// A place that chose "Something else" is shown by what it called itself.
const kindOf = (m) =>
  m.categoryOther || (CATEGORY[m.category] ?? CATEGORY.other);
const COUNTRY = [
  [-125, 24],
  [-66.5, 49.6],
];
const LIST_LIMIT = 100;

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null));
  return node;
};

let merchants = [];
let origin = null; // { latitude, longitude } once the person says where they are
let map = null;
let popup = null;
let originMarker = null;
let activeId = null;

// ---- Working out what to show

const miles = (a, b) => {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
};

const milesText = (distance) =>
  distance < 10 ? `${distance.toFixed(1)} mi` : `${Math.round(distance)} mi`;

const filtered = () => {
  const category = $("category").value;
  const freeOnly = $("free-only").checked;
  return merchants.filter(
    (m) =>
      (!category || m.category === category) && (!freeOnly || m.givesForFree),
  );
};

const inView = (list) => {
  if (!map) return list;
  const bounds = map.getBounds();
  return list.filter((m) => bounds.contains([m.longitude, m.latitude]));
};

const addressText = (m) =>
  `${m.address}, ${m.city}, ${m.state} ${m.postalCode}`;

// ---- The list

function renderList() {
  const matching = filtered();
  let shown = inView(matching);
  if (origin) {
    shown = shown
      .map((m) => ({ ...m, away: miles(origin, m) }))
      .sort((a, b) => a.away - b.away);
  }

  const title = $("list-title");
  const empty = $("list-empty");
  if (merchants.length === 0) {
    title.textContent = "No partners on the map yet";
    empty.textContent =
      "Businesses show here once they have signed up and been confirmed.";
  } else if (shown.length === 0) {
    title.textContent = "No partners in this part of the map";
    empty.textContent =
      matching.length === 0
        ? "Nothing matches those choices. Try another kind of place."
        : "Zoom out, or show the whole country.";
  } else {
    title.textContent =
      shown.length === merchants.length
        ? `${shown.length} ${shown.length === 1 ? "partner" : "partners"}`
        : `${shown.length} of ${merchants.length} partners shown`;
  }
  empty.hidden = shown.length > 0;

  $("partner-list").replaceChildren(
    ...shown.slice(0, LIST_LIMIT).map((m) => {
      const picture = m.logoUrl
        ? el("img", { src: m.logoUrl, alt: "", loading: "lazy" })
        : el("span", { className: "no-logo" });
      const button = el(
        "button",
        {
          type: "button",
          className: m.id === activeId ? "partner is-active" : "partner",
        },
        picture,
        el(
          "span",
          { className: "partner-text" },
          el("strong", {}, m.name),
          el("span", {}, kindOf(m)),
          el("span", {}, `${m.city}, ${m.state}`),
        ),
        m.away === undefined
          ? null
          : el("span", { className: "away" }, milesText(m.away)),
      );
      button.addEventListener("click", () => openPartner(m, true));
      return el("li", {}, button);
    }),
  );
  if (shown.length > LIST_LIMIT) {
    $("partner-list").append(
      el("li", { className: "note" }, "Zoom in to see the rest."),
    );
  }
}

// ---- The card for one partner

function partnerCard(m) {
  const card = el("div", { className: "pin-card" });
  if (m.logoUrl) card.append(el("img", { src: m.logoUrl, alt: "" }));
  card.append(
    el("strong", {}, m.name),
    el(
      "span",
      { className: "kind" },
      m.givesForFree ? `${kindOf(m)} · gives things for free` : kindOf(m),
    ),
    el("p", {}, addressText(m)),
  );
  if (m.description) card.append(el("p", {}, m.description));
  if (m.website && /^https?:\/\//i.test(m.website)) {
    card.append(
      el(
        "p",
        {},
        el(
          "a",
          { href: m.website, target: "_blank", rel: "noopener nofollow" },
          "Visit their website",
        ),
      ),
    );
  }
  card.append(
    el(
      "p",
      { className: "wall-note" },
      m.available > 0
        ? `${m.available} covered and waiting right now.`
        : "A Coverdit partner. Look at their wall to see what is covered right now.",
    ),
    el(
      "a",
      { className: "btn btn-navy", href: `/wall/${m.id}` },
      "See What's Covered",
    ),
  );
  return card;
}

function openPartner(m, move) {
  activeId = m.id;
  if (!map) {
    renderList();
    return;
  }
  const at = [m.longitude, m.latitude];
  popup?.remove();
  popup = new maplibregl.Popup({ offset: 14, maxWidth: "290px" })
    .setLngLat(at)
    .setDOMContent(partnerCard(m))
    .addTo(map);
  popup.on("close", () => {
    if (activeId === m.id) {
      activeId = null;
      renderList();
    }
  });
  if (move) map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 14) });
  renderList();
}

// ---- The map

const asGeoJson = (list) => ({
  type: "FeatureCollection",
  features: list.map((m) => ({
    type: "Feature",
    properties: { id: m.id },
    geometry: { type: "Point", coordinates: [m.longitude, m.latitude] },
  })),
});

// One round badge for each place that is not inside a cluster: its logo when it
// sent one, a shop sign when it did not or the picture will not load.
const pins = new Map();
function pinFor(m) {
  const node = el("button", { type: "button", className: "map-pin" });
  node.setAttribute("aria-label", m.name);
  // Pins drawn together come in one after another.
  node.style.setProperty("--n", String(pins.size % 10));
  const plain = () => {
    node.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="/icons.svg#shop" /></svg>';
  };
  if (m.logoUrl) {
    const picture = el("img", { src: m.logoUrl, alt: "" });
    picture.addEventListener("error", plain);
    node.append(picture);
  } else plain();
  node.addEventListener("click", (event) => {
    event.stopPropagation();
    openPartner(m, false);
  });
  return node;
}
function syncPins() {
  if (!map.getSource("partners") || !map.isSourceLoaded("partners")) return;
  const seen = new Set();
  for (const feature of map.querySourceFeatures("partners")) {
    const id = feature.properties.id;
    if (feature.properties.cluster || seen.has(id)) continue;
    seen.add(id);
    if (pins.has(id)) continue;
    const m = merchants.find((one) => one.id === id);
    if (!m) continue;
    pins.set(
      id,
      new maplibregl.Marker({ element: pinFor(m) })
        .setLngLat([m.longitude, m.latitude])
        .addTo(map),
    );
  }
  for (const [id, marker] of pins) {
    if (seen.has(id)) continue;
    marker.remove();
    pins.delete(id);
  }
}

function startMap() {
  if (!window.maplibregl) throw new Error("no map library");
  map = new maplibregl.Map({
    container: "map",
    style: "https://tiles.openfreemap.org/styles/positron",
    ...(START
      ? { center: START, zoom: 10 }
      : { bounds: COUNTRY, fitBoundsOptions: { padding: 24 } }),
    minZoom: 2,
    maxZoom: 18,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  map.on("error", () => {});

  map.on("load", () => {
    map.addSource("partners", {
      type: "geojson",
      data: asGeoJson(filtered()),
      cluster: true,
      clusterRadius: 48,
      clusterMaxZoom: 13,
    });
    map.addLayer({
      id: "clusters",
      type: "circle",
      source: "partners",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": "#1f3359",
        "circle-radius": ["step", ["get", "point_count"], 18, 10, 23, 50, 29],
        "circle-stroke-width": 3,
        "circle-stroke-color": "#ffffff",
      },
    });
    map.addLayer({
      id: "cluster-count",
      type: "symbol",
      source: "partners",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-font": ["Noto Sans Bold"],
        "text-size": 14,
        "text-allow-overlap": true,
      },
      paint: { "text-color": "#ffffff" },
    });
    // A place on its own is a round badge with its logo, drawn by syncPins.
    map.on("render", syncPins);

    map.on("click", "clusters", async (event) => {
      const feature = event.features[0];
      const zoom = await map
        .getSource("partners")
        .getClusterExpansionZoom(feature.properties.cluster_id);
      map.easeTo({ center: feature.geometry.coordinates, zoom });
    });
    for (const layer of ["clusters"]) {
      map.on("mouseenter", layer, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", layer, () => {
        map.getCanvas().style.cursor = "";
      });
    }
    renderList();
  });
  map.on("moveend", renderList);
}

function refresh() {
  popup?.remove();
  map?.getSource("partners")?.setData(asGeoJson(filtered()));
  renderList();
}

// ---- Near me, and by ZIP code

function goTo(place, message) {
  origin = place;
  $("near-status").textContent = message;
  if (map) {
    originMarker?.remove();
    originMarker = new maplibregl.Marker({
      element: el("div", { className: "you-are-here", title: "You are here" }),
    })
      .setLngLat([place.longitude, place.latitude])
      .addTo(map);
    map.flyTo({ center: [place.longitude, place.latitude], zoom: 11 });
  }
  renderList();
}

$("near-me").addEventListener("click", () => {
  const status = $("near-status");
  if (!navigator.geolocation) {
    status.textContent =
      "This browser cannot share where you are. Type a ZIP code instead.";
    return;
  }
  status.textContent = "Finding where you are…";
  // The position stays in this browser. It is never sent to Coverdit.
  navigator.geolocation.getCurrentPosition(
    (position) =>
      goTo(
        {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        },
        "Showing partners nearest to you first.",
      ),
    () => {
      status.textContent =
        "We could not find where you are. Type a ZIP code instead.";
    },
    { maximumAge: 300000, timeout: 10000 },
  );
});

$("near-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = $("near-status");
  const zip = $("zip").value.trim();
  if (!/^\d{5}$/.test(zip)) {
    status.textContent = "Type a 5-digit ZIP code.";
    return;
  }
  status.textContent = "Looking that up…";
  try {
    const response = await fetch(`https://api.zippopotam.us/us/${zip}`);
    if (!response.ok) throw new Error("unknown zip");
    const place = (await response.json()).places[0];
    goTo(
      {
        latitude: Number(place.latitude),
        longitude: Number(place.longitude),
      },
      `Showing partners nearest to ${zip} first.`,
    );
  } catch {
    // Fall back to a partner in that ZIP code, if there is one.
    const there = merchants.find((m) => m.postalCode.startsWith(zip));
    if (there) goTo(there, `Showing partners nearest to ${zip} first.`);
    else status.textContent = "We could not find that ZIP code.";
  }
});

$("whole-country").addEventListener("click", () => {
  origin = null;
  originMarker?.remove();
  $("near-status").textContent = "";
  popup?.remove();
  if (map) map.fitBounds(COUNTRY, { padding: 24 });
  else renderList();
});

$("category").addEventListener("change", refresh);
$("free-only").addEventListener("change", refresh);

// A link from the Locations page can open the map on one city.
const asked = new URLSearchParams(location.search);
const askedAt = [Number(asked.get("lng")), Number(asked.get("lat"))];
const START =
  asked.has("lat") &&
  asked.has("lng") &&
  Math.abs(askedAt[1]) <= 90 &&
  Math.abs(askedAt[0]) <= 180
    ? askedAt
    : null;

// ---- Start

try {
  startMap();
} catch {
  map = null;
  $("map").hidden = true;
  $("map-fallback").hidden = false;
}

// A signed-in tester is also sent the businesses made for testing.
let signedInAs = null;
try {
  signedInAs = localStorage.getItem("coverdit.session");
} catch {}
fetch(
  "/merchants",
  signedInAs ? { headers: { authorization: `Bearer ${signedInAs}` } } : {},
)
  .then((response) => (response.ok ? response.json() : { merchants: [] }))
  .then((data) => {
    merchants = data.merchants;
    const present = new Set(merchants.map((m) => m.category));
    for (const [value, label] of Object.entries(CATEGORY)) {
      if (present.has(value)) {
        $("category").append(el("option", { value }, label));
      }
    }
    window.coverditPick?.($("category"));
    refresh();
  })
  .catch(() => {
    $("list-title").textContent = "The partner list could not load";
    $("list-empty").textContent = "Try again in a moment.";
    $("list-empty").hidden = false;
  });
