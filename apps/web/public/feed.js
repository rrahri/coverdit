// The feed page: who covered what, and where, newest first. The same words as
// the app (packages/shared coverdIt and feedLine). It never shows an amount.
(() => {
  const byId = (id) => document.getElementById(id);
  const node = (tag, props, ...children) => {
    const made = Object.assign(document.createElement(tag), props);
    made.append(...children.filter((child) => child != null));
    return made;
  };
  // The same sign-in the Give, wall and business pages keep.
  const TOKEN = "coverdit.session";
  const token = () => {
    try {
      return localStorage.getItem(TOKEN);
    } catch {
      return null;
    }
  };
  const headers = () => (token() ? { authorization: `Bearer ${token()}` } : {});

  const coverdIt = (who) => `${who || "A neighbor"} CoverdIt`;
  const line = (entry) =>
    entry.item && entry.placeName
      ? `${entry.item} at ${entry.placeName}${entry.area ? `, ${entry.area}` : ""}`
      : entry.area
        ? `A gift to help someone in ${entry.area}`
        : "A gift to help someone, anywhere";

  let area = null;

  function chips(areas) {
    const one = (label, value) => {
      const button = node("button", { type: "button" }, label);
      button.setAttribute("aria-pressed", String(area === value));
      button.addEventListener("click", () => {
        area = value;
        load();
      });
      return button;
    };
    byId("feed-areas").replaceChildren(
      ...(areas.length > 1
        ? [one("Everywhere", null), ...areas.map((name) => one(name, name))]
        : []),
    );
  }

  async function load() {
    const status = byId("feed-status");
    byId("feed-title").textContent = coverdIt(
      area ? area.split(",")[0] : "Neighbors",
    );
    let response;
    try {
      response = await fetch(
        area ? `/feed/latest?area=${encodeURIComponent(area)}` : "/feed/latest",
        { headers: headers() },
      );
    } catch {
      status.textContent = "That did not load. Check your connection.";
      return;
    }
    if (response.status === 401) {
      byId("feed-list").replaceChildren();
      status.replaceChildren(
        "Sign in to see who is covering what. ",
        node("a", { href: "/give" }, "Sign in or make an account"),
        ".",
      );
      return;
    }
    if (!response.ok) {
      byId("feed-list").replaceChildren();
      status.textContent = "There is nothing to show here right now.";
      return;
    }
    const body = await response.json();
    chips(body.areas);
    status.textContent = body.entries.length
      ? ""
      : "Nothing here yet. Be the first to cover something.";
    byId("feed-list").replaceChildren(
      ...body.entries.map((entry) =>
        node(
          "li",
          {},
          node(
            "span",
            { className: `feed-avatar${entry.name ? "" : " is-plain"}` },
            entry.initials ?? "♥",
          ),
          node(
            "span",
            { className: "feed-words" },
            node("strong", {}, coverdIt(entry.name)),
            entry.placeId
              ? node("a", { href: `/wall/${entry.placeId}` }, line(entry))
              : node("span", {}, line(entry)),
            node(
              "span",
              { className: "note" },
              new Date(entry.at).toLocaleDateString(),
            ),
          ),
        ),
      ),
    );
  }

  // A signed-in giver's own choice to be named here.
  async function choice() {
    if (!token()) return;
    const me = await fetch("/auth/me", { headers: headers() })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!me) return;
    const box = byId("feed-show-me");
    box.checked = Boolean(me.showInFeed);
    byId("feed-choice").hidden = false;
    box.addEventListener("change", async () => {
      box.disabled = true;
      const saved = await fetch("/auth/me", {
        method: "PUT",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ showInFeed: box.checked }),
      })
        .then((response) => response.ok)
        .catch(() => false);
      if (!saved) box.checked = !box.checked;
      box.disabled = false;
      load();
    });
  }

  load();
  choice();
})();
