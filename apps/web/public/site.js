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

  // ---- Movement. An admin chooses whether the website moves, how fast and how
  // far (Movement, under App in the admin portal). The answer comes with
  // /site-settings and is remembered, so the next page starts out right.
  const root = document.documentElement;
  const wantsLess = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const moves = {
    enabled: true,
    speed: 1,
    style: "standard",
    hold: true,
    soft: true,
    retry: 5,
    reset: true,
  };
  const applyMotion = (motion) => {
    if (!motion || typeof motion !== "object") return;
    moves.enabled = motion.enabled !== false;
    moves.speed = Math.min(2, Math.max(0.5, Number(motion.speed) || 1));
    moves.style = ["calm", "lively"].includes(motion.style)
      ? motion.style
      : "standard";
    moves.hold = motion.holdToCreate !== false;
    moves.soft = motion.softPictures !== false;
    moves.reset = motion.passwordReset !== false;
    const retry = Number(motion.retrySeconds ?? 5);
    moves.retry = retry >= 0 && retry <= 30 ? retry : 5;
    root.classList.toggle("motion-off", !moves.enabled);
    root.style.setProperty("--speed", String(moves.speed));
    if (moves.style === "standard") delete root.dataset.motion;
    else root.dataset.motion = moves.style;
  };
  try {
    applyMotion(JSON.parse(localStorage.getItem("coverdit.motion") ?? "null"));
  } catch {}
  // Whether anything may move right now: the admin's switch and the visitor's
  // own choice on their device.
  const mayMove = () => moves.enabled && !wantsLess?.matches;
  window.coverditMotion = { mayMove, speed: () => moves.speed };

  // A picture still on its way holds its place softly and clears from a blur
  // when it arrives.
  const soften = (picture) => {
    if (!moves.soft || !mayMove() || picture.complete) return;
    picture.classList.add("soft");
    const clear = () => picture.classList.remove("soft");
    picture.addEventListener("load", clear, { once: true });
    picture.addEventListener("error", clear, { once: true });
  };
  if ("MutationObserver" in window) {
    new MutationObserver((changes) => {
      for (const change of changes) {
        for (const added of change.addedNodes) {
          if (added.nodeType !== 1) continue;
          if (added.matches("img[loading=lazy]")) soften(added);
          for (const inside of added.querySelectorAll("img[loading=lazy]")) {
            soften(inside);
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  // Something did not load: say so, count down and try again, waiting twice as
  // long each time, a few times. `again` is what to run. Returns a way to stop.
  window.coverditRetry = (status, message, again) => {
    let tries = 0;
    let timer = 0;
    const stop = () => clearInterval(timer);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-link";
    button.textContent = "Try now";
    const count = document.createElement("span");
    count.setAttribute("aria-hidden", "true");
    const go = () => {
      stop();
      again();
    };
    button.addEventListener("click", go);
    status.replaceChildren(`${message} `, count, button);
    if (!moves.retry) return stop;
    const wait = () => {
      let left = Math.min(60, moves.retry * 2 ** tries);
      const show = () => {
        count.textContent = `Trying again in ${left}… `;
      };
      show();
      timer = setInterval(() => {
        left -= 1;
        if (left > 0) return show();
        go();
      }, 1000);
    };
    // The page that asked keeps its own count of how often it has failed.
    tries = Number(status.dataset.tries ?? 0);
    status.dataset.tries = String(tries + 1);
    if (tries < 4) wait();
    return stop;
  };

  // A dollar amount counts to its new value in place of jumping to it.
  const rolling = new WeakMap();
  window.coverditRoll = (node, text) => {
    const amount = (value) => {
      const found = /^\$([\d,]+\.\d\d)$/.exec(String(value).trim());
      return found ? Number(found[1].replace(/,/g, "")) : null;
    };
    const to = amount(text);
    const from = amount(node.dataset.shown ?? "");
    cancelAnimationFrame(rolling.get(node) ?? 0);
    node.dataset.shown = text;
    if (!mayMove() || to === null || from === null || from === to) {
      node.textContent = text;
      return;
    }
    const lasts = 350 * moves.speed;
    const began = performance.now();
    const step = (now) => {
      const part = Math.min(1, (now - began) / lasts);
      const eased = 1 - (1 - part) ** 3;
      node.textContent =
        part === 1
          ? text
          : (from + (to - from) * eased).toLocaleString("en-US", {
              style: "currency",
              currency: "USD",
            });
      if (part < 1) rolling.set(node, requestAnimationFrame(step));
    };
    rolling.set(node, requestAnimationFrame(step));
  };

  // A section further down the page rises into place as it is scrolled to. What
  // is already on screen is left alone, and nothing is hidden unless it can be
  // shown again.
  if (mayMove() && "IntersectionObserver" in window) {
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          seen.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    for (const section of document.querySelectorAll("main > section")) {
      if (section.getBoundingClientRect().top < innerHeight * 0.9) continue;
      section.classList.add("rise");
      seen.observe(section);
    }
  }

  // A list marked `data-arrive` has its rows come in one after another, once:
  // the first time it fills. Later changes to it are instant.
  if (mayMove() && "MutationObserver" in window) {
    for (const list of document.querySelectorAll("[data-arrive]")) {
      const watch = new MutationObserver(() => {
        if (!list.children.length) return;
        watch.disconnect();
        list.classList.add("arrive");
        setTimeout(() => list.classList.remove("arrive"), 1200 * moves.speed);
      });
      watch.observe(list, { childList: true });
    }
  }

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

  // The Team page's heading comes up a word at a time from behind a line.
  const teamTitle = document.getElementById("team-title");
  if (teamTitle && mayMove()) {
    const words = teamTitle.textContent.trim().split(/\s+/);
    teamTitle.setAttribute("aria-label", words.join(" "));
    teamTitle.classList.add("by-word");
    teamTitle.replaceChildren(
      ...words.flatMap((word, w) => {
        const inner = make("span", {}, word);
        inner.style.setProperty("--w", w);
        const outer = make("span", { className: "word" }, inner);
        outer.setAttribute("aria-hidden", "true");
        return w ? [" ", outer] : [outer];
      }),
    );
  }

  const here = location.pathname.replace(/\/$/, "") || "/";
  const link = (item) => {
    const a = make("a", { href: item.href }, item.text);
    if (item.href === here) a.setAttribute("aria-current", "page");
    if (item.team) a.dataset.teamLink = "";
    return a;
  };

  const header = document.querySelector(".site-header .wrap");

  // Someone signed in who works at a business gets a way to it in the header,
  // in place of the invitation to sign a business up.
  const personaLink = (persona) => {
    const cta = header?.querySelector("a.btn-navy");
    if (!cta || persona !== "business") return;
    cta.textContent = "Your business";
    cta.href = "/manage";
  };

  // The sign-in every page shares. It is kept in the browser under these names,
  // which the pages' own scripts read too.
  const SESSION = "coverdit.session";
  const EMAIL = "coverdit.email";
  const PERSONA = "coverdit.persona";
  const kept = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {}
    },
  };
  // The page's own script read the sign-in when it loaded, so a change made in
  // the menu starts the page again.
  const startAgain = () => location.reload();

  const account = make("div", { className: "menu-account" });
  let creating = false;
  // What a new person is here for. The first two are kept on their account, the
  // same answer the app asks for; a business goes on to the business sign-up.
  const REASONS = [
    { key: "need", text: "My Needs", next: "/map" },
    { key: "business", text: "My Business", next: "/signup?for=organization" },
    { key: "give", text: "Help Others", next: "/give" },
  ];
  let reason = null;
  // "Create my account" fills while it is held and acts once full, the way the
  // app's delete button does. A keyboard, a screen reader, or a visit with
  // movement off, creates the account with one press.
  const HOLD_MS = 800;
  const holdButton = (button, act) => {
    const fill = make("span", { className: "hold-fill" });
    fill.setAttribute("aria-hidden", "true");
    button.prepend(fill);
    button.classList.add("hold");
    let timer = 0;
    const release = () => {
      clearTimeout(timer);
      timer = 0;
      button.classList.remove("is-holding");
    };
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || button.disabled) return;
      const lasts = HOLD_MS * moves.speed;
      button.style.setProperty("--hold", `${lasts}ms`);
      button.classList.add("is-holding");
      timer = setTimeout(() => {
        release();
        act();
      }, lasts);
    });
    for (const name of ["pointerup", "pointerleave", "pointercancel", "blur"]) {
      button.addEventListener(name, release);
    }
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    // A press with a finger or mouse acts only when the hold is full. A click
    // with no pointer behind it is the keyboard or a screen reader.
    button.addEventListener("click", (event) => {
      if (event.detail > 0) event.preventDefault();
    });
  };

  // "Forgot your password?": an email address, and a link sent to it.
  let forgetting = false;
  const forgotPart = () => {
    const email = make("input", {
      id: "menu-email",
      type: "email",
      autocomplete: "email",
    });
    const error = make("p", { className: "form-error", hidden: true });
    error.setAttribute("role", "alert");
    const go = make(
      "button",
      { type: "submit", className: "btn btn-navy" },
      "Email me a link",
    );
    const back = make(
      "button",
      { type: "button", className: "btn-link" },
      "Back to sign in",
    );
    back.addEventListener("click", () => {
      forgetting = false;
      renderAccount();
      document.getElementById("menu-email")?.focus();
    });
    const form = make(
      "form",
      { noValidate: true },
      make("h2", {}, "Forgot your password?"),
      make(
        "p",
        { className: "menu-ask" },
        "Enter your email and we will send a link to choose a new one.",
      ),
      make(
        "div",
        { className: "field" },
        make("label", { htmlFor: "menu-email" }, "Email"),
        email,
      ),
      error,
      go,
      back,
    );
    const fail = (text) => {
      error.textContent = text;
      error.hidden = false;
    };
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      const address = email.value.trim().toLowerCase();
      const problem = window.coverditEmailProblem(address, false);
      if (problem) return fail(problem);
      go.disabled = true;
      let status = 0;
      try {
        const response = await fetch("/auth/forgot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: address }),
        });
        status = response.status;
      } catch {}
      go.disabled = false;
      if (status === 503) {
        return fail(
          "We cannot send that link right now. Write to us and we will help.",
        );
      }
      if (status !== 200) return fail("That did not send. Please try again.");
      // The same words whether or not the address has an account.
      const sent = make(
        "p",
        { className: "menu-ask" },
        `If ${address} has a Coverdit password, a link is on its way. It works once, for a short time. Check your spam folder too.`,
      );
      sent.setAttribute("role", "status");
      form.replaceChildren(make("h2", {}, "Check your email"), sent, back);
    });
    return form;
  };

  const signedOutPart = () => {
    const email = make("input", {
      id: "menu-email",
      type: "email",
      autocomplete: "email",
    });
    const password = make("input", {
      id: "menu-password",
      type: "password",
      autocomplete: creating ? "new-password" : "current-password",
    });
    const error = make("p", { className: "form-error", hidden: true });
    error.setAttribute("role", "alert");
    const holds = creating && moves.hold && mayMove();
    const go = make(
      "button",
      { type: "submit", className: "btn btn-navy" },
      make(
        "span",
        {},
        holds
          ? "Hold to create my account"
          : creating
            ? "Create my account"
            : "Sign in",
      ),
    );
    const choices = make("div", { className: "menu-reasons" });
    choices.setAttribute("role", "radiogroup");
    choices.setAttribute("aria-label", "What would you use CoverdIt for?");
    const drawChoices = () =>
      choices.replaceChildren(
        ...REASONS.map((one) => {
          const button = make(
            "button",
            { type: "button", className: "menu-reason" },
            one.text,
          );
          button.setAttribute("role", "radio");
          button.setAttribute("aria-checked", String(reason === one.key));
          button.addEventListener("click", () => {
            reason = one.key;
            error.hidden = true;
            drawChoices();
            choices.querySelector('[aria-checked="true"]').focus();
          });
          return button;
        }),
      );
    drawChoices();
    const other = make(
      "button",
      { type: "button", className: "btn-link" },
      creating ? "I already have an account" : "Create an account",
    );
    other.addEventListener("click", () => {
      creating = !creating;
      const typed = email.value;
      renderAccount();
      const again = document.getElementById("menu-email");
      again.value = typed;
      again.focus();
    });
    const forgot = make(
      "button",
      { type: "button", className: "btn-link btn-link-quiet" },
      "Forgot your password?",
    );
    forgot.addEventListener("click", () => {
      forgetting = true;
      const typed = email.value;
      renderAccount();
      const again = document.getElementById("menu-email");
      again.value = typed;
      again.focus();
    });
    const form = make(
      "form",
      { noValidate: true },
      make("h2", {}, creating ? "Create your account" : "Sign in"),
      ...(creating
        ? [
            make(
              "p",
              { className: "menu-ask" },
              "What would you use CoverdIt for?",
            ),
            choices,
          ]
        : []),
      make(
        "div",
        { className: "field" },
        make("label", { htmlFor: "menu-email" }, "Email"),
        email,
      ),
      make(
        "div",
        { className: "field" },
        make(
          "label",
          { htmlFor: "menu-password" },
          creating ? "Password, at least 8 characters" : "Password",
        ),
        password,
      ),
      error,
      go,
      other,
      ...(creating || !moves.reset ? [] : [forgot]),
    );
    const fail = (text) => {
      error.textContent = text;
      error.hidden = false;
    };
    if (holds) holdButton(go, () => form.requestSubmit());
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      const address = email.value.trim().toLowerCase();
      // A new address is also checked for a slip such as ".con".
      if (creating && !reason)
        return fail("Choose what you would use CoverdIt for.");
      const problem = window.coverditEmailProblem(address, creating);
      if (problem) return fail(problem);
      if (creating && password.value.length < 8) {
        return fail("Use a password of at least 8 characters.");
      }
      if (!password.value) return fail("Enter your password.");
      go.disabled = true;
      let status = 0;
      let data = {};
      try {
        const response = await fetch("/auth/sign-in", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            provider: "password",
            email: address,
            password: password.value,
            create: creating,
          }),
        });
        status = response.status;
        data = await response.json().catch(() => ({}));
      } catch {}
      go.disabled = false;
      if (status !== 200 || !data.token) {
        return fail(
          data.error === "email_in_use"
            ? "That email already has an account. Choose “I already have an account”."
            : data.error === "invalid_credentials"
              ? "That email and password do not match."
              : data.error === "account_hidden"
                ? "This account cannot be used. Write to us if you think that is a mistake."
                : status === 429
                  ? "Too many tries. Please wait a few minutes."
                  : "That did not work. Please try again.",
        );
      }
      kept.set(SESSION, data.token);
      kept.set(EMAIL, data.account?.email ?? address);
      kept.set(PERSONA, data.account?.persona ?? null);
      if (!creating) return startAgain();
      const chosen = REASONS.find((one) => one.key === reason);
      if (chosen && chosen.key !== "business") {
        await fetch("/auth/me", {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${data.token}`,
          },
          body: JSON.stringify({ intent: chosen.key }),
        }).catch(() => {});
      }
      location.assign(chosen?.next ?? "/");
    });
    return form;
  };

  const signedInPart = () => {
    const business = kept.get(PERSONA) === "business";
    const places = business
      ? [{ href: "/manage", text: "Your business" }]
      : [
          { href: "/give", text: "Give" },
          { href: "/feed", text: "Feed" },
          { href: "/recommend", text: "Invite a business" },
        ];
    const out = make(
      "button",
      { type: "button", className: "btn-link" },
      "Sign out",
    );
    out.addEventListener("click", () => {
      const token = kept.get(SESSION);
      kept.set(SESSION, null);
      kept.set(EMAIL, null);
      kept.set(PERSONA, null);
      fetch("/auth/sign-out", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        keepalive: true,
      })
        .catch(() => {})
        .finally(startAgain);
    });
    const who = make("p", { className: "menu-who" }, "Signed in");
    const name = kept.get("coverdit.name");
    const email = kept.get(EMAIL);
    if (name) who.append(make("strong", {}, name));
    if (email) who.append(make("span", {}, email));
    return make(
      "div",
      {},
      who,
      make(
        "div",
        { className: "menu-mine" },
        ...places.map((place) => make("a", { href: place.href }, place.text)),
      ),
      out,
    );
  };

  function renderAccount() {
    account.replaceChildren(
      kept.get(SESSION)
        ? signedInPart()
        : forgetting
          ? forgotPart()
          : signedOutPart(),
    );
  }
  renderAccount();

  // What the person is, and that they are still signed in, is asked of the API
  // on each page and remembered so the header does not flicker.
  if (kept.get(SESSION)) {
    personaLink(kept.get(PERSONA));
    fetch("/auth/me", {
      headers: { authorization: `Bearer ${kept.get(SESSION)}` },
    })
      .then(async (response) => {
        // A sign-in that has ended is forgotten, so the menu offers it again.
        if (response.status === 401) {
          kept.set(SESSION, null);
          kept.set(PERSONA, null);
          kept.set("coverdit.name", null);
          return renderAccount();
        }
        if (!response.ok) return;
        const me = await response.json();
        kept.set(PERSONA, me.persona);
        kept.set(EMAIL, me.email);
        kept.set("coverdit.name", me.name || null);
        personaLink(me.persona);
        renderAccount();
      })
      .catch(() => {});
  }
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
      account,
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

    header.prepend(open);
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
      if (site.motion) {
        applyMotion(site.motion);
        try {
          localStorage.setItem("coverdit.motion", JSON.stringify(site.motion));
        } catch {}
      }
      const team = site.team ?? [];
      showTeamLinks(team.length > 0);

      // Words in square brackets become a link that writes to the contact
      // address; with no address they are plain words.
      const withMail = (text) =>
        text
          .split(/\[([^\]\n]+)\]/)
          .map((part, i) =>
            i % 2 && site.contactEmail
              ? make("a", { href: `mailto:${site.contactEmail}` }, part)
              : part,
          )
          .filter(Boolean);

      const about = document.getElementById("about-text");
      if (about && site.about) {
        about.replaceChildren(
          ...site.about
            .split(/\n\s*\n/)
            .map((text) => make("p", {}, ...withMail(text.trim())))
            .filter((p) => p.textContent),
        );
      }

      const teamList = document.getElementById("team-list");
      const teamIntro = document.getElementById("team-intro");
      if (teamIntro && team.length > 0 && site.teamIntro) {
        teamIntro.replaceChildren(...withMail(site.teamIntro));
        teamIntro.hidden = false;
      }
      const SVG = "http://www.w3.org/2000/svg";
      const hover = [];
      const bios = [];
      const bioLines = site.teamBioLines ?? 4;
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
            for (let i = 0; i < 10; i++) {
              const scallop = make("i");
              scallop.style.setProperty("--i", i);
              awning.append(scallop);
            }
            // Their picture when an admin uploaded one, else their initials.
            const initialsMark = () => {
              const made = make(
                "div",
                { className: "team-initials" },
                initials,
              );
              made.setAttribute("aria-hidden", "true");
              return made;
            };
            let mark = initialsMark();
            if (person.media) {
              const src = `/team/media/${person.media.key}`;
              const video = person.media.type.startsWith("video/");
              const shown = make(video ? "video" : "img", {
                className: "team-picture",
                src,
              });
              // A gold ring draws itself round the picture as the card arrives.
              const ring = document.createElementNS(SVG, "svg");
              ring.setAttribute("viewBox", "0 0 100 100");
              ring.setAttribute("class", "team-ring");
              ring.setAttribute("aria-hidden", "true");
              const circle = document.createElementNS(SVG, "circle");
              circle.setAttribute("cx", "50");
              circle.setAttribute("cy", "50");
              circle.setAttribute("r", "48.5");
              circle.setAttribute("pathLength", "100");
              ring.append(circle);
              const face = make(video ? "button" : "div", {
                className: "team-face",
              });
              face.append(shown, ring);
              if (video) {
                // Silent and looping. It plays all the time only when the
                // admin chose that and movement is allowed; otherwise while
                // the card is pointed at, or when the picture is pressed.
                shown.muted = true;
                shown.loop = true;
                shown.playsInline = true;
                shown.preload = "metadata";
                shown.tabIndex = -1;
                face.type = "button";
                face.classList.add("is-video");
                const always = site.teamVideos === "always" && mayMove();
                const say = () => {
                  const playing = !shown.paused;
                  face.classList.toggle("is-playing", playing);
                  face.setAttribute(
                    "aria-label",
                    `${playing ? "Pause" : "Play"} the video of ${person.name}`,
                  );
                };
                // It plays while the card is pointed at, or once its picture
                // is pressed, until that is pressed again.
                let pinned = false;
                let pointed = false;
                const update = () => {
                  if (pinned || pointed) shown.play().catch(() => {});
                  else shown.pause();
                };
                shown.addEventListener("play", say);
                shown.addEventListener("pause", say);
                face.addEventListener("click", () => {
                  pinned = always ? shown.paused : !pinned;
                  update();
                });
                if (always) {
                  shown.autoplay = true;
                  pinned = true;
                } else if (mayMove() && matchMedia("(hover: hover)").matches) {
                  hover.push((on) => {
                    pointed = on;
                    update();
                  });
                }
                say();
              } else {
                shown.alt = `Photo of ${person.name}`;
                shown.loading = "lazy";
              }
              shown.addEventListener("error", () =>
                face.replaceWith(initialsMark()),
              );
              mark = face;
            }
            const body = make(
              "div",
              { className: "team-body" },
              mark,
              make("h2", {}, person.name),
            );
            if (person.role) {
              body.append(make("div", { className: "team-role" }, person.role));
            }
            if (person.bio) {
              // Their own words, a paragraph for each blank line. Past the
              // admin's number of lines the rest waits behind "Read more".
              const bio = make(
                "div",
                { className: "team-bio" },
                ...person.bio
                  .split(/\n\s*\n/)
                  .map((text) => make("p", {}, ...withMail(text.trim())))
                  .filter((p) => p.textContent),
              );
              body.append(bio);
              if (bioLines > 0) {
                bio.classList.add("is-clamped");
                const more = make(
                  "button",
                  { type: "button", className: "team-more", hidden: true },
                  "Read more",
                );
                more.setAttribute("aria-expanded", "false");
                more.addEventListener("click", () => {
                  const open = bio.classList.toggle("is-clamped") === false;
                  more.textContent = open ? "Show less" : "Read more";
                  more.setAttribute("aria-expanded", String(open));
                  // The cards beside an opened one keep their own height.
                  teamList.classList.toggle(
                    "has-open",
                    Boolean(teamList.querySelector('[aria-expanded="true"]')),
                  );
                });
                body.append(more);
                bios.push([bio, more]);
              }
            }
            const card = make("li", { className: "team-card" }, awning, body);
            // Pointing at the card plays its video; leaving stops it.
            for (const point of hover.splice(0)) {
              card.addEventListener("pointerenter", () => point(true));
              card.addEventListener("pointerleave", () => point(false));
            }
            return card;
          }),
        );
        teamList.dataset.width = site.teamCardWidth ?? "wide";
        teamList.style.setProperty("--bio-lines", bioLines);
        // "Read more" is offered only where words are really cut off.
        requestAnimationFrame(() => {
          for (const [bio, more] of bios) {
            if (bio.scrollHeight > bio.clientHeight + 4) more.hidden = false;
            else bio.classList.remove("is-clamped");
          }
        });
        teamList.style.setProperty(
          "--photo-opacity",
          (site.teamPhotoOpacity ?? 100) / 100,
        );
        teamList.style.setProperty(
          "--photo-scrim",
          (site.teamPhotoScrim ?? 0) / 100,
        );
        if (mayMove()) {
          const speed = window.coverditMotion.speed();
          // Each card is put together, piece by piece, as it is scrolled to.
          if ("IntersectionObserver" in window) {
            const seen = new IntersectionObserver(
              (entries) => {
                let n = 0;
                for (const entry of entries) {
                  if (!entry.isIntersecting) continue;
                  const card = entry.target;
                  seen.unobserve(card);
                  card.style.setProperty("--n", n++);
                  card.classList.add("is-in", "building");
                  setTimeout(
                    () => card.classList.remove("building", "will-build"),
                    (1700 + n * 90) * speed,
                  );
                }
              },
              { threshold: 0.15 },
            );
            for (const card of teamList.children) {
              card.classList.add("will-build");
              seen.observe(card);
            }
          }
          // A card leans toward the pointer, with a soft glow under it.
          if (matchMedia("(hover: hover)").matches) {
            for (const card of teamList.children) {
              card.addEventListener("pointermove", (event) => {
                const box = card.getBoundingClientRect();
                const x = (event.clientX - box.left) / box.width;
                const y = (event.clientY - box.top) / box.height;
                card.style.setProperty("--tx", (x - 0.5).toFixed(3));
                card.style.setProperty("--ty", (y - 0.5).toFixed(3));
                card.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
                card.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
              });
              card.addEventListener("pointerleave", () => {
                card.style.setProperty("--tx", 0);
                card.style.setProperty("--ty", 0);
              });
            }
          }
        }
      }
    })
    .catch(() => {});
})();
