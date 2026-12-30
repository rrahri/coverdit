// The Locations page: a tab for each city, showing the partners within reach of it.
(() => {
  const CITIES = [
    { id: "atlanta", name: "Atlanta", lat: 33.749, lng: -84.388, first: true },
    { id: "new-orleans", name: "New Orleans", lat: 29.951, lng: -90.072 },
    { id: "chicago", name: "Chicago", lat: 41.878, lng: -87.63 },
    { id: "new-york", name: "New York", lat: 40.713, lng: -74.006 },
    { id: "miami", name: "Miami", lat: 25.762, lng: -80.192 },
    { id: "houston", name: "Houston", lat: 29.76, lng: -95.37 },
    {
      id: "los-angeles",
      name: "Los Angeles",
      short: "LA",
      lat: 34.052,
      lng: -118.244,
    },
  ];
  // How far from the middle of a city a partner can be and still count as "in" it.
  const REACH_MILES = 35;
  const KIND = {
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

  const byId = (id) => document.getElementById(id);
  const node = (tag, props = {}, ...children) => {
    const made = Object.assign(document.createElement(tag), props);
    made.append(...children);
    return made;
  };

  const milesBetween = (city, m) => {
    const rad = (deg) => (deg * Math.PI) / 180;
    const dLat = rad(m.latitude - city.lat);
    const dLon = rad(m.longitude - city.lng);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(city.lat)) *
        Math.cos(rad(m.latitude)) *
        Math.sin(dLon / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
  };

  let partners = null; // null until the list has loaded
  let current =
    CITIES.find((c) => c.id === location.hash.slice(1)) ?? CITIES[0];

  const tabs = CITIES.map((city) => {
    const tab = node(
      "button",
      { type: "button", id: `tab-${city.id}` },
      city.short ?? city.name,
    );
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "city-panel");
    if (city.short) tab.setAttribute("aria-label", city.name);
    tab.addEventListener("click", () => show(city, true));
    return tab;
  });
  byId("city-tabs").append(...tabs);

  // Left and right arrows move between tabs, as people using a keyboard expect.
  byId("city-tabs").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next =
      (CITIES.indexOf(current) + step + CITIES.length) % CITIES.length;
    show(CITIES[next], true);
    tabs[next].focus();
  });

  function show(city, animate) {
    current = city;
    CITIES.forEach((c, i) => {
      tabs[i].setAttribute("aria-selected", String(c === city));
      tabs[i].tabIndex = c === city ? 0 : -1;
    });
    tabs[CITIES.indexOf(city)].scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
    const panel = byId("city-panel");
    panel.setAttribute("aria-labelledby", `tab-${city.id}`);
    if (animate) {
      history.replaceState(null, "", `#${city.id}`);
      panel.classList.remove("swap");
      void panel.offsetWidth;
      panel.classList.add("swap");
    }

    byId("city-title").textContent = city.first
      ? `Opening first in ${city.name}`
      : `Coverdit in ${city.name}`;

    const here = (partners ?? []).filter(
      (m) => milesBetween(city, m) <= REACH_MILES,
    );
    byId("city-status").textContent =
      partners === null
        ? "Loading partners…"
        : here.length === 0
          ? `No partners in ${city.name} yet. Know a place that should be here? Ask them to sign up.`
          : `${here.length} ${here.length === 1 ? "partner" : "partners"} in and around ${city.name}. To see what is covered at a place right now, look at its wall.`;

    byId("city-partners").replaceChildren(
      ...here.map((m) =>
        node(
          "li",
          {},
          m.logoUrl
            ? node("img", { src: m.logoUrl, alt: "", loading: "lazy" })
            : node("span", { className: "no-logo" }),
          node(
            "span",
            {},
            node("strong", {}, node("a", { href: `/wall/${m.id}` }, m.name)),
            node(
              "span",
              {},
              m.categoryOther || (KIND[m.category] ?? KIND.other),
            ),
            node("span", {}, `${m.address}, ${m.city}`),
          ),
        ),
      ),
    );

    byId("city-business").textContent = `Sign up my ${city.name} business`;
    byId("city-business").href = `/signup?for=organization&from=${city.id}`;
    byId("city-notify").textContent =
      `Tell me when Coverdit opens in ${city.name}`;
    byId("city-notify").href = `/signup?for=user&from=${city.id}`;
    byId("city-map").href = `/map?lat=${city.lat}&lng=${city.lng}`;
  }

  show(current, false);

  fetch("/merchants")
    .then((response) => (response.ok ? response.json() : { merchants: [] }))
    .then((data) => {
      partners = data.merchants;
    })
    .catch(() => {
      partners = [];
    })
    .finally(() => show(current, false));
})();
