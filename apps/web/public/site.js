// What every page shares: the header links, the menu that holds them on narrow
// screens, and the pages whose words an admin writes (About, Team).
// Wrapped in a function so its names cannot clash with the other page scripts.
(() => {
  const LINKS = [
    { href: "/#how", text: "How it works", header: true },
    { href: "/for-businesses", text: "For businesses" },
    { href: "/map", text: "Partner map", header: true },
    { href: "/locations", text: "Locations", header: true },
    { href: "/about", text: "About", header: true },
    { href: "/team", text: "Our team", team: true },
    { href: "/questions", text: "Questions", header: true },
  ];

  const SVG = "http://www.w3.org/2000/svg";
  const icon = (d) => {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2.4");
    path.setAttribute("stroke-linecap", "round");
    svg.append(path);
    return svg;
  };
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  const here = location.pathname.replace(/\/$/, "") || "/";
  const link = (item) => {
    const a = make("a", { href: item.href }, item.text);
    if (item.href === here) a.setAttribute("aria-current", "page");
    if (item.team) a.dataset.teamLink = "";
    return a;
  };

  const header = document.querySelector(".site-header .wrap");
  const nav = header?.querySelector(".site-nav");
  if (header && nav) {
    nav.replaceChildren(...LINKS.filter((item) => item.header).map(link));

    const menu = make("dialog", { className: "menu", id: "site-menu" });
    menu.setAttribute("aria-label", "Menu");
    const close = make("button", { type: "button", className: "menu-close" });
    close.setAttribute("aria-label", "Close menu");
    close.append(icon("M5 5l14 14M19 5L5 19"));

    const awning = make("div", { className: "awning" });
    awning.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 8; i++) awning.append(make("i"));

    const list = make("ul", { className: "menu-links" });
    LINKS.forEach((item, i) => {
      const li = make("li", {}, link(item));
      li.style.setProperty("--i", i);
      if (item.team) li.dataset.teamLink = "";
      list.append(li);
    });

    menu.append(
      make("div", { className: "roof" }),
      awning,
      make(
        "div",
        { className: "menu-head" },
        make("strong", {}, "Menu"),
        close,
      ),
      make("nav", { ariaLabel: "All pages" }, list),
      make(
        "div",
        { className: "menu-foot" },
        make(
          "a",
          { className: "btn btn-gold", href: "/signup?for=organization" },
          "Sign up my business",
        ),
        make("a", { href: "/signup?for=donor" }, "Sign up to give"),
        make(
          "a",
          { href: "/signup?for=user" },
          "Tell me when it opens near me",
        ),
      ),
    );

    const open = make("button", { type: "button", className: "menu-btn" });
    open.setAttribute("aria-haspopup", "dialog");
    open.setAttribute("aria-controls", "site-menu");
    open.append(icon("M4 7h16M4 12h16M4 17h16"), make("span", {}, "Menu"));

    open.addEventListener("click", () => menu.showModal());
    close.addEventListener("click", () => menu.close());
    // A click on the dimmed area outside the panel lands on the dialog itself.
    menu.addEventListener("click", (event) => {
      if (event.target === menu || event.target.closest("a")) menu.close();
    });

    header.append(open);
    document.body.append(menu);
  }

  // The Team link only shows once an admin has added someone.
  const showTeamLinks = (show) => {
    for (const node of document.querySelectorAll("li[data-team-link]")) {
      node.hidden = !show;
    }
  };
  showTeamLinks(false);

  fetch("/site-settings")
    .then((response) => (response.ok ? response.json() : null))
    .then((site) => {
      if (!site) return;
      const team = site.team ?? [];
      showTeamLinks(team.length > 0);

      const about = document.getElementById("about-text");
      if (about && site.about) {
        about.replaceChildren(
          ...site.about
            .split(/\n\s*\n/)
            .map((text) => make("p", {}, text.trim()))
            .filter((p) => p.textContent),
        );
      }

      const teamList = document.getElementById("team-list");
      if (teamList && team.length > 0) {
        document.getElementById("team-empty").hidden = true;
        teamList.replaceChildren(
          ...team.map((person) => {
            const initials = person.name
              .split(/\s+/)
              .map((word) => word[0])
              .slice(0, 2)
              .join("")
              .toUpperCase();
            const awning = make("div", { className: "awning" });
            awning.setAttribute("aria-hidden", "true");
            for (let i = 0; i < 10; i++) awning.append(make("i"));
            const mark = make("div", { className: "team-initials" }, initials);
            mark.setAttribute("aria-hidden", "true");
            const body = make(
              "div",
              { className: "team-body" },
              mark,
              make("h2", {}, person.name),
            );
            if (person.role) {
              body.append(make("div", { className: "team-role" }, person.role));
            }
            if (person.bio) body.append(make("p", {}, person.bio));
            return make("li", { className: "team-card" }, awning, body);
          }),
        );
      }
    })
    .catch(() => {});
})();
