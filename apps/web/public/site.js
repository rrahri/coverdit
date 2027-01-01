// What every page shares: the header links, the menu that holds them on narrow
// screens, and the pages whose words an admin writes (About, Team).
// Wrapped in a function so its names cannot clash with the other page scripts.
(() => {
  // Catches a mistyped email before it is sent. The same rule and the same lists
  // as `EMAIL_FORMAT` and `emailSuggestion` in packages/shared; keep them in step.
  const EMAIL_FORMAT =
    /^[a-z0-9._%+-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/;
  const ENDING_SLIPS = {
    con: "com",
    cmo: "com",
    ocm: "com",
    vom: "com",
    xom: "com",
    cim: "com",
    cpm: "com",
    comm: "com",
    coom: "com",
    conm: "com",
    ney: "net",
    nte: "net",
    nett: "net",
    ogr: "org",
    orgg: "org",
    rog: "org",
    edi: "edu",
  };
  const DOMAIN_SLIPS = {
    "gmial.com": "gmail.com",
    "gmai.com": "gmail.com",
    "gmal.com": "gmail.com",
    "gamil.com": "gmail.com",
    "gnail.com": "gmail.com",
    "gmaill.com": "gmail.com",
    "gmail.co": "gmail.com",
    "gmail.cm": "gmail.com",
    "gmail.om": "gmail.com",
    "hotmial.com": "hotmail.com",
    "hotmai.com": "hotmail.com",
    "hotmal.com": "hotmail.com",
    "hotmail.co": "hotmail.com",
    "yaho.com": "yahoo.com",
    "yahooo.com": "yahoo.com",
    "yhaoo.com": "yahoo.com",
    "yahoo.co": "yahoo.com",
    "outlok.com": "outlook.com",
    "outloo.com": "outlook.com",
    "outlook.co": "outlook.com",
    "iclod.com": "icloud.com",
    "icloud.co": "icloud.com",
  };
  const emailSuggestion = (address) => {
    const typed = address.trim().toLowerCase();
    const at = typed.lastIndexOf("@");
    if (at < 1) return null;
    const domain = typed.slice(at + 1);
    if (DOMAIN_SLIPS[domain])
      return `${typed.slice(0, at)}@${DOMAIN_SLIPS[domain]}`;
    const dot = domain.lastIndexOf(".");
    const ending = ENDING_SLIPS[domain.slice(dot + 1)];
    if (dot < 1 || !ending) return null;
    return `${typed.slice(0, at)}@${domain.slice(0, dot)}.${ending}`;
  };
  // What is wrong with an email address, in words, or "" when it is fine. On
  // `window` so each page's own script can ask.
  window.coverditEmailProblem = (address, checkTypos = true) => {
    if (!EMAIL_FORMAT.test(address.trim().toLowerCase())) {
      return "Enter an email address, like you@example.org.";
    }
    const meant = checkTypos ? emailSuggestion(address) : null;
    return meant ? `That email looks mistyped. Did you mean ${meant}?` : "";
  };

  const LINKS = [
    { href: "/#how", text: "How it works", header: true },
    { href: "/give", text: "Give", header: true },
    { href: "/faq#businesses", text: "For businesses" },
    { href: "/map", text: "Partner map", header: true },
    { href: "/locations", text: "Locations", header: true },
    { href: "/feed", text: "Feed" },
    { href: "/about", text: "About", header: true },
    { href: "/team", text: "Our team", team: true },
    { href: "/faq", text: "FAQ", header: true },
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

  // Someone signed in who works at a business gets a way to it in the header,
  // in place of the invitation to sign a business up. What they are is asked of
  // the API on each page, and remembered so the header does not flicker.
  const personaLink = (persona) => {
    const cta = header?.querySelector("a.btn-navy");
    if (!cta || persona !== "business") return;
    cta.textContent = "Your business";
    cta.href = "/manage";
  };
  try {
    const token = localStorage.getItem("coverdit.session");
    if (token) {
      personaLink(localStorage.getItem("coverdit.persona"));
      fetch("/auth/me", { headers: { authorization: `Bearer ${token}` } })
        .then((response) => (response.ok ? response.json() : null))
        .then((account) => {
          if (!account) return localStorage.removeItem("coverdit.persona");
          localStorage.setItem("coverdit.persona", account.persona);
          personaLink(account.persona);
        })
        .catch(() => {});
    }
  } catch {}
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
        make("a", { href: "/give" }, "Give now"),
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
