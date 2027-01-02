// One business's wall: what neighbors have covered there, and claiming one. Wrapped
// in a function because page scripts share one global scope.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((child) => child != null));
    return node;
  };

  const wallId = location.pathname.split("/")[2] ?? "";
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
  const PROBLEMS = {
    none_left: "Someone just claimed the last one. Look again later.",
    payout_pending:
      "This is covered, but not ready to claim yet. This place is still setting up how it is paid. Look again soon.",
    holding_too_many:
      "You are already holding an item. Pick it up or put it back first.",
    daily_limit: "That is as many as can be claimed today. Come back tomorrow.",
    claims_off: "Claiming is paused right now. Please try again later.",
    pickup_closed:
      "This place is not handing items over right now. Come back at one of its pickup times.",
    pickup_closing:
      "Pickup is about to end for today, so there is no time left to collect this. Come back at one of its pickup times.",
    account_needed: "Claiming here needs an account right now.",
    signed_out: "Please sign in again.",
  };

  // Who this browser is: a signed-in account, or a guest known only by a long
  // random value made here the first time they claim without an account.
  const store = {
    get: (key) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set: (key, value) => {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {}
    },
  };
  const TOKEN = "coverdit.session";
  const EMAIL = "coverdit.email";
  const GUEST = "coverdit.guest";
  const headers = () => {
    const token = store.get(TOKEN);
    if (token) return { authorization: `Bearer ${token}` };
    const guest = store.get(GUEST);
    return guest ? { "x-coverdit-guest": guest } : null;
  };
  const guestValue = () => {
    let value = store.get(GUEST);
    if (!value) {
      value = `${crypto.randomUUID()}${crypto.randomUUID()}`;
      store.set(GUEST, value);
    }
    return value;
  };

  let settings = {
    claimsEnabled: true,
    guestClaimsEnabled: true,
    itemInterestGuests: true,
    guestHoldMinutes: 30,
  };
  let wall = null;
  let giving = false;
  // The same rule as storeLabel in packages/shared: "12" reads "Store 12".
  const storeLabel = (storeNumber) => {
    const text = (storeNumber ?? "").trim();
    if (!text) return null;
    return /^#?\d+$/.test(text) ? `Store ${text.replace("#", "")}` : text;
  };
  let tickets = [];
  let wanted = null;

  const say = (text) => {
    $("wall-status").textContent = text ?? "";
    $("wall-status").hidden = !text;
  };
  const timeText = (iso) =>
    new Date(iso).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });

  // ---- Showing the wall

  function renderTickets() {
    const box = $("tickets");
    const live = tickets.filter((t) => new Date(t.expiresAt) > new Date());
    box.hidden = live.length === 0;
    box.replaceChildren(
      ...live.map((ticket) => {
        const back = el(
          "button",
          { type: "button", className: "btn-link" },
          "I do not need it. Put it back.",
        );
        back.addEventListener("click", async () => {
          back.disabled = true;
          await fetch(`/tickets/${ticket.id}`, {
            method: "DELETE",
            headers: headers() ?? {},
          }).catch(() => {});
          await load();
        });
        // With a business that confirms each pickup itself.
        let approval = null;
        if (ticket.approval === "pending") {
          approval = el(
            "p",
            { className: "ticket-approval", role: "status" },
            `Waiting for ${ticket.merchantName} to confirm. If they do not answer soon, it confirms itself.`,
          );
        } else if (ticket.approval === "offer" && ticket.offer) {
          const yes = el(
            "button",
            { type: "button", className: "btn btn-gold" },
            "Yes, that works",
          );
          yes.addEventListener("click", async () => {
            yes.disabled = true;
            await fetch(`/tickets/${ticket.id}/offer`, {
              method: "POST",
              headers: headers() ?? {},
            }).catch(() => {});
            await load();
          });
          const what = ticket.offer.itemName
            ? `${ticket.offer.itemName} in place of ${ticket.itemName}`
            : `picking up around ${timeText(ticket.offer.pickupAt)}`;
          approval = el(
            "div",
            { className: "ticket-approval", role: "status" },
            el(
              "p",
              {},
              `${ticket.merchantName} suggested ${what}. Say yes, or put it back if that does not work for you.`,
            ),
            yes,
          );
        } else if (ticket.insteadOf) {
          approval = el(
            "p",
            { className: "ticket-approval" },
            `In place of ${ticket.insteadOf}.`,
          );
        }
        return el(
          "article",
          { className: "ticket" },
          el(
            "p",
            { className: "ticket-label" },
            "Show this code at the counter",
          ),
          ticket.logoUrl
            ? el("img", {
                className: "ticket-logo",
                src: ticket.logoUrl,
                alt: `Logo of ${ticket.merchantName}`,
                width: 88,
                height: 88,
              })
            : null,
          el("strong", { className: "ticket-place" }, ticket.merchantName),
          storeLabel(ticket.storeNumber)
            ? el(
                "span",
                { className: "ticket-store" },
                storeLabel(ticket.storeNumber),
              )
            : null,
          settings.scanEnabled === false
            ? null
            : el("img", {
                className: "ticket-qr",
                src: `/qr/${ticket.code}`,
                alt: "",
                width: 200,
                height: 200,
              }),
          el(
            "p",
            {
              className: "ticket-code",
              ariaLabel: ticket.code.split("").join(" "),
            },
            ticket.code,
          ),
          el("strong", {}, ticket.itemName),
          approval,
          el("p", {}, `At ${ticket.address}, ${ticket.city}.`),
          el(
            "p",
            { className: "note" },
            `Held for you until ${timeText(ticket.expiresAt)}. After that it goes back on the wall.`,
          ),
          back,
        );
      }),
    );
  }

  function renderWall() {
    const m = wall.merchant;
    document.title = `${m.name} | Coverdit`;
    $("wall-name").textContent = m.name;
    $("wall-kind").textContent =
      m.categoryOther || (KIND[m.category] ?? KIND.other);
    $("wall-address").textContent =
      `${m.address}, ${m.city}, ${m.state} ${m.postalCode}`;
    const pickup = wall.pickup ?? { lines: [] };
    $("wall-pickup").hidden = pickup.lines.length === 0;
    $("wall-pickup-title").textContent =
      pickup.openNow === false
        ? "Pickup is closed right now"
        : pickup.claimableNow === false
          ? `Pickup ends at ${pickup.closesClock} today, too soon to claim now`
          : pickup.closesClock
            ? `Pickup: today until ${pickup.closesClock}`
            : "Pickup";
    $("wall-pickup-lines").replaceChildren(
      ...pickup.lines.map((line) => el("p", {}, line)),
    );
    $("wall-pickup-note").textContent = pickup.note ?? "";
    $("wall-pickup-note").hidden = !pickup.note;
    $("wall-directions").href =
      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
        `${m.address}, ${m.city}, ${m.state} ${m.postalCode}`,
      )}`;
    if (m.logoUrl) {
      $("wall-logo").src = m.logoUrl;
      $("wall-logo").hidden = false;
    }
    // With only unpriced items, the page is about asking: no heading about
    // things already paid for, with nothing under it.
    const onlyHoped = wall.items.length === 0 && (wall.hoped ?? []).length > 0;
    $("wall-title").hidden = onlyHoped;
    $("wall-lede").hidden = onlyHoped;
    $("wall-empty").hidden =
      (wall.hoped ?? []).length > 0 ||
      wall.items.some(
        (item) => item.available > 0 || (item.heldForPayout ?? 0) > 0,
      );
    // Giving on the website: offered when it is on and something here has a price.
    $("wall-give-link").href = `/give?place=${encodeURIComponent(m.id)}`;
    $("wall-give").hidden = !(
      giving && wall.items.some((item) => item.active && item.priceCents > 0)
    );
    $("wall-items").replaceChildren(
      ...wall.items.map((item) => {
        let picture = null;
        if (item.media?.kind === "photo") {
          picture = el("img", {
            src: item.media.url,
            alt: "",
            loading: "lazy",
          });
        } else if (item.media?.kind === "video") {
          picture = el("video", {
            src: item.media.url,
            controls: true,
            muted: true,
            playsInline: true,
            preload: "metadata",
          });
        }
        const some = item.available > 0;
        // Paid for, and waiting for the place to set up how it is paid.
        const soon = !some && (item.heldForPayout ?? 0) > 0;
        const button = el(
          "button",
          {
            type: "button",
            className: "btn btn-gold",
            disabled: !some || !settings.claimsEnabled,
          },
          some ? "Claim one" : soon ? "Available soon" : "None right now",
        );
        button.addEventListener("click", () => want(item));
        return el(
          "li",
          { className: some ? "wall-item" : "wall-item is-out" },
          picture ??
            el("span", { className: "no-picture", ariaHidden: "true" }),
          el(
            "div",
            { className: "wall-item-text" },
            el("strong", {}, item.name),
            item.description ? el("span", {}, item.description) : null,
            el(
              "span",
              { className: "waiting" },
              some
                ? `${item.available} waiting`
                : soon
                  ? `${item.heldForPayout} covered. Available soon, once this place has set up how it is paid.`
                  : "None waiting",
            ),
          ),
          button,
        );
      }),
    );
    renderHoped();
    const email = store.get(TOKEN) ? store.get(EMAIL) : null;
    const out = el(
      "button",
      { type: "button", className: "btn-link" },
      "Sign out",
    );
    out.addEventListener("click", () => {
      store.set(TOKEN, null);
      store.set(EMAIL, null);
      load();
    });
    $("who").replaceChildren(
      ...(email ? [`Signed in as ${email}. `, out] : []),
    );
    if (!settings.claimsEnabled) say(PROBLEMS.claims_off);
  }

  // Items the business has not priced yet, in a row that is swiped sideways:
  // anyone can ask for the price, signed in or not, which moves no money.
  const interestText = (count) =>
    count === 1
      ? "1 person wants to cover this"
      : `${count} people want to cover this`;
  function renderHoped() {
    const hoped = wall.hoped ?? [];
    $("wall-hoped").hidden = hoped.length === 0;
    $("wall-hoped-items").replaceChildren(
      ...hoped.map((item) => {
        let picture = null;
        if (item.media?.kind === "photo") {
          picture = el("img", {
            src: item.media.url,
            alt: "",
            loading: "lazy",
          });
        } else if (item.media?.kind === "video") {
          picture = el("video", {
            src: item.media.url,
            controls: true,
            muted: true,
            playsInline: true,
            preload: "metadata",
          });
        }
        const signedIn = Boolean(store.get(TOKEN));
        const canAsk = signedIn || settings.itemInterestGuests !== false;
        const button = el(
          "button",
          {
            type: "button",
            className: item.mine ? "btn btn-outline" : "btn btn-navy",
          },
          !canAsk
            ? "Sign in to ask for the price"
            : item.mine
              ? "You asked. Take it back"
              : "Ask for the price",
        );
        button.setAttribute("aria-pressed", String(item.mine));
        button.addEventListener("click", async () => {
          // Signing in is in the menu, which starts the page again after.
          if (!canAsk) return document.querySelector(".menu-btn")?.click();
          button.disabled = true;
          // With no account, this browser counts once, by the value it keeps.
          if (!signedIn) guestValue();
          const response = await fetch(`/wall/items/${item.id}/interest`, {
            method: item.mine ? "DELETE" : "POST",
            headers: headers() ?? {},
          }).catch(() => null);
          if (response?.status === 401) {
            store.set(TOKEN, null);
            return load();
          }
          if (!response?.ok) {
            button.disabled = false;
            return say("That did not save. Please try again.");
          }
          Object.assign(item, await response.json());
          renderHoped();
        });
        return el(
          "li",
          { className: "wall-item" },
          picture ??
            el("span", { className: "no-picture", ariaHidden: "true" }),
          el(
            "div",
            { className: "wall-item-text" },
            el("strong", {}, item.name),
            item.description ? el("span", {}, item.description) : null,
            el(
              "span",
              { className: "waiting" },
              item.interested > 0
                ? interestText(item.interested)
                : "No price yet",
            ),
          ),
          button,
        );
      }),
    );
  }

  async function load() {
    const fresh = `?t=${Date.now()}`;
    const [wallResponse, ticketResponse] = await Promise.all([
      // Sent with the sign-in, so a tester can open a test business's wall, or
      // with this browser's guest value, so it is told what it already asked for.
      fetch(`/merchants/${wallId}/wall${fresh}`, {
        headers: headers() ?? {},
      }).catch(() => null),
      headers()
        ? fetch("/tickets", { headers: headers() }).catch(() => null)
        : null,
    ]);
    $("wall-loading").hidden = true;
    if (!wallResponse?.ok) {
      $("wall-missing").hidden = false;
      $("wall").hidden = true;
      return;
    }
    wall = await wallResponse.json();
    // A session that has run out is forgotten, so the person can sign in again.
    if (ticketResponse?.status === 401) store.set(TOKEN, null);
    tickets = ticketResponse?.ok ? (await ticketResponse.json()).tickets : [];
    $("wall").hidden = false;
    renderWall();
    renderTickets();
  }

  // ---- Claiming

  async function claim(item) {
    say("");
    const response = await fetch(`/wall/items/${item.id}/claim`, {
      method: "POST",
      headers: headers() ?? {},
    }).catch(() => null);
    if (!response)
      return say("We could not reach Coverdit. Check your connection.");
    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      if (error === "signed_out") store.set(TOKEN, null);
      say(PROBLEMS[error] ?? "That did not work. Please try again.");
    }
    await load();
    if (response.ok) $("tickets").scrollIntoView({ block: "start" });
  }

  const dialog = $("claim-dialog");
  let creating = true;
  const setMode = (create) => {
    creating = create;
    $("claim-submit").textContent = create
      ? "Create my account and claim"
      : "Sign in and claim";
    $("claim-switch").textContent = create
      ? "I already have an account"
      : "I need to create an account";
    $("claim-password").autocomplete = create
      ? "new-password"
      : "current-password";
    $("claim-password-hint").hidden = !create;
    $("claim-error").hidden = true;
  };

  function want(item) {
    if (headers() && store.get(TOKEN)) return claim(item);
    wanted = item;
    $("claim-title").textContent = `Claim ${item.name}`;
    $("claim-lede").textContent =
      "With an account your claims follow you to any phone, and you can hold items for longer.";
    $("claim-guest-part").hidden = !settings.guestClaimsEnabled;
    $("claim-guest-note").textContent =
      `Without an account it is held for ${settings.guestHoldMinutes} minutes, on this phone or computer only.`;
    setMode(true);
    dialog.showModal();
  }

  $("claim-switch").addEventListener("click", () => setMode(!creating));
  $("claim-cancel").addEventListener("click", () => dialog.close());
  $("claim-guest").addEventListener("click", () => {
    guestValue();
    dialog.close();
    claim(wanted);
  });
  $("claim-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fail = (text) => {
      $("claim-error").textContent = text;
      $("claim-error").hidden = false;
    };
    const email = $("claim-email").value.trim();
    const password = $("claim-password").value;
    // A slip such as ".con" is only caught for a new account, so nobody is kept
    // out of one that exists.
    const emailProblem = window.coverditEmailProblem?.(email, creating) ?? "";
    if (!email || emailProblem) {
      return fail(
        emailProblem || "Enter an email address, like you@example.org.",
      );
    }
    if (password.length < 8)
      return fail("Use a password of at least 8 characters.");
    $("claim-submit").disabled = true;
    try {
      const response = await fetch("/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: "password",
          email,
          password,
          create: creating,
        }),
      });
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        return fail(
          error === "email_in_use"
            ? "That email already has an account. Choose “I already have an account”."
            : error === "invalid_credentials"
              ? "That email and password do not match."
              : "That did not work. Please try again.",
        );
      }
      const { token, account } = await response.json();
      store.set(TOKEN, token);
      store.set(EMAIL, account.email);
      $("claim-password").value = "";
      dialog.close();
      await claim(wanted);
    } catch {
      fail("We could not reach Coverdit. Check your connection.");
    } finally {
      $("claim-submit").disabled = false;
    }
  });

  fetch("/app-config")
    .then((response) => (response.ok ? response.json() : null))
    .then((config) => {
      if (config?.settings?.wall) settings = config.settings.wall;
      const pay = config?.settings?.payments;
      giving = Boolean(
        pay?.enabled && pay.webEnabled && config.stripePublishableKey,
      );
    })
    .catch(() => {})
    .finally(load);
  // A hold runs out on its own, so look again now and then while the page is open.
  setInterval(() => {
    if (!document.hidden && !dialog.open) load();
  }, 60_000);
})();
