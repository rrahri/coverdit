// Giving from a browser: choose a place and something to cover there, make an
// account or sign in, and pay by card. The API works out every amount; this page
// only shows what it will be. Wrapped in a function because page scripts share
// one global scope.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((child) => child != null));
    return node;
  };
  const show = (id, on) => {
    $(id).hidden = !on;
  };
  const usd = (cents) =>
    (cents / 100).toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
    });

  // The same sign-in the wall and business pages keep, so signing in on one
  // signs this browser in on all of them.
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
  const signedIn = () => Boolean(store.get(TOKEN));
  const auth = () =>
    signedIn() ? { authorization: `Bearer ${store.get(TOKEN)}` } : {};

  // One call to the API. A session that has ended is forgotten, so the page
  // asks for the account again in place of failing over and over.
  async function call(path, options = {}) {
    const response = await fetch(path, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...auth(),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && signedIn() && path !== "/auth/sign-in") {
      store.set(TOKEN, null);
      renderWho();
    }
    return { ok: response.ok, status: response.status, data };
  }

  const GIFT_QUANTITY_MAX = 10;
  let payments = null;
  let publishableKey = null;
  let places = [];
  // What is being given: an item at a place, or an amount of money.
  let place = null;
  let item = null;
  let quantity = 1;
  let amountCents = null;
  // Null until the first order starts with the admin's usual choice.
  let tip = null;
  let creating = true;
  // The same choice keeps the same id, so trying again after a dropped
  // connection carries on with one gift. A new choice gets a new id.
  let attempt = { choice: "", id: "" };
  // Cities a gift not tied to a place can be given to, and the one chosen, as
  // its place in that list. "" is anywhere in the nation.
  let cities = [];
  const THANKS = "coverdit.thanks";
  const areaChosen = () => cities[Number($("area").value)] ?? null;
  const areaText = (area) => (area ? `${area.city}, ${area.state}` : null);
  // The same words as giftThanks in packages/shared; keep the two in step.
  const giftThanks = (name, area) =>
    `${name?.trim() ? `Thanks, ${name.trim().split(/\s+/)[0]}.` : "Thank you."} Your gift has been received. We will apply it first come, first served to a person in need${area ? ` in ${area}` : ""}.`;
  async function thanksText(area) {
    const me = signedIn() ? await call("/auth/me") : null;
    return giftThanks(me?.data?.account?.name ?? me?.data?.name ?? null, area);
  }
  // Stripe's parts, made when a payment is started.
  let stripe = null;
  let elements = null;
  let started = null;

  // ---- Amounts, worked out the way the API does (packages/shared giftTotals)

  const coverFee = () => $("fee").checked || !payments.feeOptional;
  const feeOn = () => payments.feeEnabled && coverFee();
  const feeFixed = () => payments.feeFixedCents ?? 0;
  const feeRate = () =>
    [
      payments.feePercent > 0 ? `${payments.feePercent}%` : "",
      feeFixed() > 0 ? usd(feeFixed()) : "",
    ]
      .filter(Boolean)
      .join(" + ");
  const giftCents = () => (item ? item.priceCents * quantity : amountCents);
  function totals() {
    const gift = giftCents() ?? 0;
    const tipCents = Math.round((gift * (tip ?? 0)) / 100);
    // The card company takes its percent of the whole charge, fee included,
    // plus a fixed amount, so the charge is made large enough that the gift and
    // the extra are what is left.
    const kept = gift + tipCents;
    const charged =
      feeOn() && kept > 0 && (payments.feePercent > 0 || feeFixed() > 0)
        ? Math.ceil(
            Math.round(
              ((kept + feeFixed()) / (1 - payments.feePercent / 100)) * 1e6,
            ) / 1e6,
          )
        : kept;
    return { gift, tipCents, feeCents: charged - kept, total: charged };
  }
  const mostItems = () =>
    item
      ? Math.max(
          1,
          Math.min(
            GIFT_QUANTITY_MAX,
            Math.floor(payments.maxCents / item.priceCents),
            item.coverLeftToday ?? GIFT_QUANTITY_MAX,
          ),
        )
      : 1;
  const allowed = () => {
    const gift = giftCents();
    if (gift === null) return false;
    return item
      ? gift <= payments.maxCents
      : gift >= payments.minCents && gift <= payments.maxCents;
  };

  // ---- Who is signed in

  function renderWho() {
    const who = $("give-who");
    if (!signedIn()) {
      who.replaceChildren();
      show("gifts-part", false);
      return;
    }
    const out = el(
      "button",
      { type: "button", className: "btn-link" },
      "Sign out",
    );
    out.addEventListener("click", () => {
      const token = store.get(TOKEN);
      store.set(TOKEN, null);
      fetch("/auth/sign-out", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }).catch(() => {});
      renderWho();
      renderOrder();
      loadWanted();
    });
    who.replaceChildren(
      `Signed in as ${store.get(EMAIL) ?? "your account"}. `,
      out,
    );
  }

  // ---- Step 1: where

  const townOf = (option) =>
    [option.city, option.state].filter(Boolean).join(", ");
  const logoOf = (option) =>
    option.logoUrl
      ? el("img", { src: option.logoUrl, alt: "", loading: "lazy" })
      : el("span", { className: "no-logo", ariaHidden: "true" });

  function renderPlaces() {
    const wantedText = $("place-search").value.trim().toLowerCase();
    const shown = places.filter(
      (option) =>
        !wantedText ||
        `${option.name} ${option.city} ${option.state}`
          .toLowerCase()
          .includes(wantedText),
    );
    const ready = shown.filter((option) => option.ready);
    // Not ready to give at, but showing items people can ask the price of.
    const soon = shown.filter((option) => !option.ready);
    show("place-search-field", places.length > 5);
    $("places").replaceChildren(
      ...ready.map((option) => {
        const button = el(
          "button",
          { type: "button", className: "give-place" },
          logoOf(option),
          el(
            "span",
            { className: "give-place-text" },
            el("strong", {}, option.name),
            el("span", { className: "note" }, townOf(option)),
          ),
          el("span", { ariaHidden: "true" }, "›"),
        );
        button.addEventListener("click", () => openPlace(option.id));
        return el("li", {}, button);
      }),
    );
    $("places-none").textContent =
      ready.length > 0
        ? ""
        : wantedText
          ? "No place you can give at matches that."
          : "No place is ready to give at yet. You can still give any amount.";
    show("places-none", ready.length === 0);
    // With nowhere to choose, giving any amount is the main thing on the page,
    // so it is a full button and not a small link under an empty list.
    const none = places.every((option) => !option.ready);
    $("amount-start").className = none ? "btn btn-navy" : "btn-link";
    $("amount-start").textContent = none
      ? "Give any amount to Coverdit"
      : "Or give any amount, not tied to one place";
    show("places-soon-part", soon.length > 0);
    $("places-soon").replaceChildren(
      // The ones with something to ask about first.
      ...[...soon]
        .sort((a, b) => Number(b.hoped > 0) - Number(a.hoped > 0))
        .map((option) =>
          el(
            "li",
            {},
            option.hoped > 0
              ? el(
                  "a",
                  {
                    className: "give-place",
                    href: `/wall/${encodeURIComponent(option.id)}`,
                  },
                  logoOf(option),
                  el(
                    "span",
                    { className: "give-place-text" },
                    el("strong", {}, option.name),
                    el("span", { className: "note" }, townOf(option)),
                  ),
                  el("span", { className: "note" }, "Ask for prices ›"),
                )
              : el(
                  "div",
                  { className: "give-place is-soon" },
                  logoOf(option),
                  el(
                    "span",
                    { className: "give-place-text" },
                    el("strong", {}, option.name),
                    el("span", { className: "note" }, townOf(option)),
                  ),
                  el("span", { className: "note" }, "Coming soon"),
                ),
          ),
        ),
    );
  }

  // ---- Step 2: what

  const step = (name) => {
    for (const id of ["step-place", "step-item", "step-order"]) {
      show(id, id === `step-${name}`);
    }
    show("give-thanks", false);
    // The lists below belong to the first step; while choosing and paying they
    // would only be in the way.
    $("give-main").classList.toggle("is-busy", name !== "place");
    window.scrollTo({ top: 0 });
  };

  async function openPlace(id, wantedItem) {
    const result = await call(`/merchants/${id}/wall`);
    if (!result.ok) {
      $("places-none").textContent =
        "We could not open that place. Please try again.";
      show("places-none", true);
      return;
    }
    place = result.data.merchant;
    const buyable = result.data.items.filter(
      (one) => one.active && one.priceCents > 0,
    );
    $("item-title").textContent = `What to cover at ${place.name}`;
    $("item-place-note").textContent = townOf(place);
    show("items-none", buyable.length === 0);
    $("items").replaceChildren(
      ...buyable.map((one) => {
        const full = one.coverLeftToday === 0;
        const button = el(
          "button",
          { type: "button", className: "btn btn-gold", disabled: full },
          full ? "Full for today" : "Cover this",
        );
        button.addEventListener("click", () => chooseItem(one));
        let picture = null;
        if (one.media?.kind === "photo") {
          picture = el("img", { src: one.media.url, alt: "", loading: "lazy" });
        } else if (one.media?.kind === "video") {
          picture = el("video", {
            src: one.media.url,
            controls: true,
            muted: true,
            playsInline: true,
            preload: "metadata",
          });
        }
        return el(
          "li",
          { className: "wall-item" },
          picture ??
            el("span", { className: "no-picture", ariaHidden: "true" }),
          el(
            "div",
            { className: "wall-item-text" },
            el("strong", {}, one.name),
            one.description ? el("span", {}, one.description) : null,
            el("span", { className: "waiting" }, usd(one.priceCents)),
            one.coverLeftToday !== null && !full
              ? el(
                  "span",
                  {},
                  `${one.coverLeftToday} more can be covered today`,
                )
              : null,
          ),
          button,
        );
      }),
    );
    step("item");
    const sent = buyable.find((one) => one.id === wantedItem);
    if (sent && sent.coverLeftToday !== 0) chooseItem(sent);
  }

  function chooseItem(one) {
    item = one;
    amountCents = null;
    quantity = 1;
    startOrder();
  }

  // ---- Step 3: how much, who, and paying

  function startOrder() {
    if (tip === null || !payments.tipPercents.includes(tip)) {
      tip = payments.defaultTipPercent;
    }
    $("fee").checked = true;
    endPayment();
    renderOrder();
    step("order");
  }

  const chip = (text, on, press) => {
    const button = el(
      "button",
      {
        type: "button",
        className: on ? "chip is-on" : "chip",
        ariaPressed: String(on),
      },
      text,
    );
    button.addEventListener("click", press);
    return button;
  };

  function renderOrder() {
    if (!payments) return;
    const most = mostItems();
    quantity = Math.min(quantity, most);
    $("order-title").textContent = item
      ? `Cover ${item.name}`
      : "Give any amount";
    $("order-note").textContent = item
      ? `${usd(item.priceCents)} each, at ${place.name}.`
      : "Not tied to one place. Coverdit applies it, first come, first served, to a person in need.";
    show("area-part", !item && cities.length > 0);
    show("quantity-part", Boolean(item));
    show("amount-part", !item);
    $("quantity").textContent = String(quantity);
    $("quantity-less").disabled = quantity <= 1;
    $("quantity-more").disabled = quantity >= most;
    const left = item?.coverLeftToday;
    $("quantity-note").textContent =
      left != null && left <= GIFT_QUANTITY_MAX
        ? `This place takes ${left} more of these today.`
        : "";
    show("quantity-note", Boolean($("quantity-note").textContent));
    if (!item) {
      $("amount-presets").replaceChildren(
        ...payments.presetCents.map((cents) =>
          chip(
            usd(cents).replace(".00", ""),
            amountCents === cents && !$("amount-typed").value,
            () => {
              $("amount-typed").value = "";
              amountCents = cents;
              changed();
            },
          ),
        ),
      );
      $("amount-note").textContent =
        `From ${usd(payments.minCents)} to ${usd(payments.maxCents)}.`;
    }
    show(
      "tip-part",
      payments.tipPercents.some((percent) => percent > 0),
    );
    $("tips").replaceChildren(
      ...payments.tipPercents.map((percent) =>
        chip(percent === 0 ? "Nothing" : `${percent}%`, tip === percent, () => {
          tip = percent;
          changed();
        }),
      ),
    );
    show("fee-part", payments.feeEnabled && payments.feeOptional);
    show("fee-fixed", payments.feeEnabled && !payments.feeOptional);
    const t = totals();
    $("fee-text").textContent =
      `Cover the card processing fee (${feeRate()}), so the whole gift arrives`;
    $("fee-fixed").textContent =
      `The card company charges ${feeRate()} on every payment. This is added so your whole gift arrives.`;
    const line = (label, cents, total) =>
      el(
        "tr",
        { className: total ? "is-total" : "" },
        el("th", { scope: "row" }, label),
        el("td", {}, usd(cents)),
      );
    // The total counts to its new amount as the gift changes.
    const was = $("bill").querySelector(".is-total td")?.dataset.shown;
    $("bill").replaceChildren(
      ...[
        line(item ? `${quantity} × ${item.name}` : "Your gift", t.gift),
        t.tipCents ? line("To help run Coverdit", t.tipCents) : null,
        t.feeCents ? line("Card processing fee", t.feeCents) : null,
        line("Total", t.total, true),
      ].filter(Boolean),
    );
    const totalCell = $("bill").querySelector(".is-total td");
    if (totalCell && was) {
      totalCell.dataset.shown = was;
      totalCell.textContent = was;
    }
    if (totalCell) window.coverditRoll(totalCell, usd(t.total));
    show("account-part", !signedIn() && !started);
    $("account-title").textContent = creating
      ? "Create your account"
      : "Sign in";
    show("account-name-field", creating);
    show("account-password-hint", creating);
    $("account-password").autocomplete = creating
      ? "new-password"
      : "current-password";
    $("account-switch").textContent = creating
      ? "I already have an account"
      : "I need to create an account";
    $("order-continue").textContent = signedIn()
      ? "Continue to payment"
      : creating
        ? "Create my account and continue"
        : "Sign in and continue";
    $("order-continue").disabled = !allowed();
    show("order-continue", !started);
    show("order-choices", !started);
    show("pay-part", Boolean(started));
    if (started) $("pay").textContent = `Pay ${usd(started.totalCents)}`;
  }

  // Any change to the choice ends a payment that was started for the old one.
  function changed() {
    endPayment();
    show("order-error", false);
    renderOrder();
  }
  function endPayment() {
    started = null;
    elements = null;
    $("pay-element").replaceChildren();
    show("pay-error", false);
  }

  const fail = (id, text) => {
    $(id).textContent = text;
    show(id, true);
  };

  // Makes the account or signs in. Returns false, with the reason shown, when
  // it did not work.
  async function account() {
    if (signedIn()) return true;
    const email = $("account-email").value.trim();
    const password = $("account-password").value;
    // A slip such as ".con" is only caught for a new account, so nobody is kept
    // out of one that exists.
    const problem = window.coverditEmailProblem?.(email, creating) ?? "";
    if (!email || problem) {
      fail(
        "order-error",
        problem || "Enter an email address, like you@example.org.",
      );
      return false;
    }
    if (password.length < 8) {
      fail("order-error", "Use a password of at least 8 characters.");
      return false;
    }
    const name = $("account-name").value.trim();
    const result = await call("/auth/sign-in", {
      body: {
        provider: "password",
        email,
        password,
        create: creating,
        ...(creating && name ? { name } : {}),
      },
    });
    if (!result.ok) {
      const { error } = result.data;
      fail(
        "order-error",
        error === "email_in_use"
          ? "That email already has an account. Choose “I already have an account”."
          : error === "invalid_credentials"
            ? "That email and password do not match."
            : error === "account_hidden"
              ? "This account cannot be used. Write to us if you think that is a mistake."
              : "That did not work. Please try again.",
      );
      return false;
    }
    store.set(TOKEN, result.data.token);
    store.set(EMAIL, result.data.account.email);
    $("account-password").value = "";
    renderWho();
    loadGifts();
    loadWanted();
    return true;
  }

  const GIFT_PROBLEMS = {
    payments_off: "Giving is paused right now. Please try again later.",
    item_not_available:
      "That can no longer be covered. Go back and choose again.",
    price_changed: "The price changed just now. Go back and choose again.",
    amount_not_allowed: "That amount cannot be given. Choose another.",
    request_id_used: "Please try that again.",
  };

  // Stripe's own script, fetched only when someone is about to pay.
  const stripeScript = () =>
    new Promise((resolve, reject) => {
      if (window.Stripe) return resolve();
      const script = el("script", { src: "https://js.stripe.com/v3/" });
      script.addEventListener("load", resolve);
      script.addEventListener("error", reject);
      document.head.append(script);
    });

  async function startPayment() {
    show("order-error", false);
    if (!allowed()) return;
    const button = $("order-continue");
    button.disabled = true;
    try {
      if (!(await account())) return;
      const t = totals();
      const area = item ? null : areaChosen();
      const choice = `${item?.id ?? ""}/${quantity}/${t.gift}/${tip}/${t.feeCents}/${areaText(area) ?? ""}`;
      if (attempt.choice !== choice) {
        attempt = { choice, id: crypto.randomUUID() };
      }
      const result = await call("/gifts", {
        body: {
          requestId: attempt.id,
          giftCents: t.gift,
          tipPercent: tip,
          coverFee: coverFee(),
          ...(item ? { itemId: item.id, quantity } : {}),
          ...(area ? { area } : {}),
        },
      });
      // Kept for the thank-you, which may be shown after a trip to the bank's
      // own page and back.
      sessionStorage.setItem(
        THANKS,
        JSON.stringify({ gift: !item, area: areaText(area) }),
      );
      if (!result.ok) {
        const { error, left } = result.data;
        if (error === "request_id_used") attempt = { choice: "", id: "" };
        return fail(
          "order-error",
          result.status === 401
            ? "Please sign in again."
            : error === "cover_limit"
              ? left > 0
                ? `This place takes only ${left} more of these today. Choose fewer.`
                : "This place has taken all it can of these today. Try tomorrow, or choose something else."
              : (GIFT_PROBLEMS[error] ??
                "That did not work. Please try again."),
        );
      }
      await stripeScript();
      stripe = stripe ?? window.Stripe(publishableKey);
      elements = stripe.elements({
        clientSecret: result.data.clientSecret,
        appearance: {
          theme: "stripe",
          variables: { colorPrimary: "#1f3359", borderRadius: "10px" },
        },
      });
      // Apple Pay and Google Pay show only where the phone or browser has one
      // set up, and Apple Pay only once coverdit.org is registered with Stripe.
      const wallet = payments.webWalletsEnabled === false ? "never" : "auto";
      elements
        .create("payment", {
          wallets: { applePay: wallet, googlePay: wallet },
          paymentMethodOrder: ["apple_pay", "google_pay", "card"],
        })
        .mount("#pay-element");
      started = result.data;
      renderOrder();
      $("pay-part").scrollIntoView({ block: "nearest" });
    } catch {
      fail(
        "order-error",
        "We could not reach Coverdit or Stripe. Check your connection.",
      );
    } finally {
      button.disabled = !allowed();
    }
  }

  async function thank() {
    const what =
      item && place
        ? `${quantity} × ${item.name} will be on the wall at ${place.name} in a moment.`
        : await thanksText(areaText(areaChosen()));
    sessionStorage.removeItem(THANKS);
    $("give-thanks-text").textContent =
      `${what} We are emailing your receipt to ${store.get(EMAIL) ?? "you"}.`;
    $("give-thanks-links").replaceChildren(
      ...(item && place
        ? [el("a", { href: `/wall/${place.id}` }, "See the wall"), " · "]
        : []),
      el("a", { href: "/give" }, "Give again"),
    );
    attempt = { choice: "", id: "" };
    endPayment();
    step("place");
    show("give-thanks", true);
    // The gift is marked paid when Stripe tells the API, a moment later.
    setTimeout(loadGifts, 4000);
  }

  async function pay() {
    if (!stripe || !elements || !started) return;
    show("pay-error", false);
    $("pay").disabled = true;
    try {
      const { error } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: `${location.origin}/give?paid=1` },
        // Most cards finish here. A bank that needs its own page sends the
        // person there and back to the address above.
        redirect: "if_required",
      });
      if (error) {
        return fail(
          "pay-error",
          error.message ?? "The payment did not go through. Please try again.",
        );
      }
      thank();
    } catch {
      fail("pay-error", "We could not reach Stripe. Check your connection.");
    } finally {
      $("pay").disabled = false;
    }
  }

  // ---- What you have given

  async function loadGifts() {
    if (!signedIn()) return show("gifts-part", false);
    const result = await call("/gifts");
    const gifts = result.ok ? result.data.gifts : [];
    show("gifts-part", gifts.length > 0);
    $("gifts").replaceChildren(
      ...gifts.map((gift) =>
        el(
          "li",
          {},
          el(
            "strong",
            {},
            gift.itemName
              ? `${gift.quantity} × ${gift.itemName}`
              : gift.area
                ? `A gift for someone in ${gift.area}`
                : "A gift of money",
          ),
          el(
            "span",
            { className: "note" },
            `${usd(gift.giftCents + gift.tipCents + gift.feeCents)} · ${new Date(
              gift.createdAt,
            ).toLocaleDateString(undefined, {
              dateStyle: "medium",
            })}${gift.status === "refunded" ? " · Refunded" : ""}`,
          ),
        ),
      ),
    );
  }

  // ---- Businesses not on Coverdit yet

  let wanted = [];
  async function loadWanted() {
    const result = await call("/give/wanted");
    wanted = result.ok ? result.data.places : [];
    renderWanted();
  }
  function renderWanted() {
    show("wanted-part", wanted.length > 0);
    $("wanted").replaceChildren(
      ...wanted.map((one) => {
        const others = one.interested - (one.mine ? 1 : 0);
        const count =
          one.interested === 0
            ? "Nobody has asked yet"
            : one.mine
              ? others === 0
                ? "You have asked"
                : `You and ${others} other${others === 1 ? "" : "s"} have asked`
              : `${one.interested} neighbor${one.interested === 1 ? " has" : "s have"} asked`;
        const button = el(
          "button",
          {
            type: "button",
            className: one.mine ? "btn btn-outline" : "btn btn-navy",
          },
          one.mine ? "You asked. Take it back" : "I'd cover something here",
        );
        button.addEventListener("click", async () => {
          show("wanted-error", false);
          if (!signedIn()) {
            return fail(
              "wanted-error",
              "Sign in first: choose a place above, or “give any amount”, and make your account there.",
            );
          }
          button.disabled = true;
          const result = await call(`/give/wanted/${one.id}`, {
            method: one.mine ? "DELETE" : "POST",
          });
          if (!result.ok) {
            button.disabled = false;
            return fail("wanted-error", "That did not save. Please try again.");
          }
          loadWanted();
        });
        return el(
          "li",
          {},
          el(
            "div",
            { className: "give-place is-wanted" },
            el(
              "span",
              { className: "give-place-text" },
              el("strong", {}, one.name),
              one.items ? el("span", { className: "note" }, one.items) : null,
              el("span", { className: "note" }, count),
            ),
            button,
          ),
        );
      }),
    );
  }

  // ---- Wiring

  $("place-search").addEventListener("input", renderPlaces);
  $("item-back").addEventListener("click", () => step("place"));
  $("order-back").addEventListener("click", () => {
    endPayment();
    step(item ? "item" : "place");
  });
  $("amount-start").addEventListener("click", () => {
    item = null;
    place = null;
    $("amount-typed").value = "";
    amountCents =
      payments.presetCents[Math.floor((payments.presetCents.length - 1) / 2)] ??
      payments.minCents;
    startOrder();
  });
  $("area").addEventListener("change", changed);
  $("amount-typed").addEventListener("input", () => {
    const text = $("amount-typed").value.trim().replace(/^\$/, "");
    amountCents = /^\d+(\.\d{1,2})?$/.test(text)
      ? Math.round(Number(text) * 100)
      : null;
    changed();
  });
  $("quantity-less").addEventListener("click", () => {
    quantity = Math.max(1, quantity - 1);
    changed();
  });
  $("quantity-more").addEventListener("click", () => {
    quantity = Math.min(mostItems(), quantity + 1);
    changed();
  });
  $("fee").addEventListener("change", changed);
  $("account-switch").addEventListener("click", () => {
    creating = !creating;
    show("order-error", false);
    renderOrder();
  });
  $("order-continue").addEventListener("click", startPayment);
  $("pay").addEventListener("click", pay);
  $("pay-change").addEventListener("click", changed);

  async function begin() {
    const config = await call("/app-config");
    show("give-loading", false);
    payments = config.data?.settings?.payments ?? null;
    publishableKey = config.data?.stripePublishableKey ?? null;
    if (
      !config.ok ||
      !payments?.enabled ||
      !payments.webEnabled ||
      !publishableKey
    ) {
      return show("give-off", true);
    }
    show("give-main", true);
    renderWho();
    const params = new URLSearchParams(location.search);
    let notPaid = false;
    // Back from a bank's own page: Stripe adds how it went to the address.
    if (params.get("paid")) {
      history.replaceState(null, "", "/give");
      if (params.get("redirect_status") === "succeeded") {
        let kept = null;
        try {
          kept = JSON.parse(sessionStorage.getItem(THANKS) ?? "null");
        } catch {}
        sessionStorage.removeItem(THANKS);
        const what = kept?.gift
          ? await thanksText(kept.area ?? null)
          : "Your gift went through.";
        $("give-thanks-text").textContent =
          `${what} We are emailing your receipt to ${store.get(EMAIL) ?? "you"}.`;
        show("give-thanks", true);
      } else {
        notPaid = true;
      }
    }
    const where = await call("/give/cities");
    cities = where.ok ? (where.data.cities ?? []) : [];
    $("area").replaceChildren(
      el("option", { value: "" }, "Anywhere in the nation"),
      ...cities.map((area, i) =>
        el("option", { value: String(i) }, areaText(area)),
      ),
    );
    window.coverditPick?.($("area"));
    const list = await call("/give/places");
    places = list.ok ? list.data.places : [];
    renderPlaces();
    if (notPaid) {
      $("places-none").textContent =
        "That payment did not go through, and you were not charged. You can try again.";
      show("places-none", true);
    }
    if (!list.ok) {
      $("places-none").textContent =
        "We could not load the places. Check your connection.";
      show("places-none", true);
    }
    loadGifts();
    loadWanted();
    // A wall's "Cover one" link sends a place, and perhaps an item, here.
    const sentPlace = params.get("place");
    if (sentPlace && /^[0-9a-f-]{36}$/.test(sentPlace)) {
      openPlace(sentPlace, params.get("item") ?? "");
    }
  }
  begin().catch(() => {
    show("give-loading", false);
    show("give-off", true);
  });
})();
