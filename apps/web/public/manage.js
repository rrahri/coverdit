// Where a business sets up its own wall in a browser: what it offers, when people
// can pick up, and handing an item over by its code. The app's "Your business"
// screen does the same. Wrapped in a function because page scripts share one scope.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.flat().filter((child) => child != null));
    return node;
  };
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

  const PROBLEMS = {
    price_too_high: "That price is above the most an item can cost here.",
    too_many_items:
      "This wall has as many items as it can hold. Remove one first.",
    too_many: "That is more than you can put up yourself.",
    has_covered_items:
      "Neighbors have paid for some of these. Pause it instead, and it leaves the wall when the last one is claimed.",
    media_off: "Photos are switched off right now.",
    media_type_not_allowed:
      "Use a JPEG, PNG or WebP photo, or an MP4 or MOV video.",
    media_too_big: "That file is too big.",
    code_not_found: "That code is not for this place, or it was already used.",
    code_expired: "That code ran out of time. The item is back on the wall.",
    invalid_request: "Check what you entered and try again.",
    not_allowed: "Only an admin of the business can do that.",
    last_admin:
      "A business needs at least one admin. Make someone else an admin first.",
    payouts_not_available:
      "Payouts could not be opened just now. Please try again later, or ask Coverdit.",
  };
  // What someone may do when the API did not say: everything, as before roles.
  const ALL = {
    items: true,
    stock: true,
    pickup: true,
    logo: true,
    team: true,
    payments: true,
  };
  const can = (wall) => wall.can ?? ALL;

  // One call to the API as the signed-in person. A session that has ended sends
  // the page back to signing in.
  const call = async (path, options = {}) => {
    const response = await fetch(path, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers: {
        authorization: `Bearer ${store.get(TOKEN)}`,
        ...(options.type
          ? { "content-type": options.type }
          : options.body === undefined
            ? {}
            : { "content-type": "application/json" }),
      },
      body: options.type
        ? options.body
        : options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
    });
    if (response.status === 401) {
      store.set(TOKEN, null);
      showSignIn();
      throw new Error("signed_out");
    }
    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      throw new Error(error ?? "failed");
    }
    return response.status === 204 ? null : response.json().catch(() => null);
  };

  const note = (text) => {
    $("manage-note").textContent = text ?? "";
    $("manage-note").hidden = !text;
    if (text) $("manage-note").scrollIntoView({ block: "center" });
  };
  // Runs a change, says what went wrong if it did, and draws the walls again.
  const run = async (action) => {
    note(null);
    try {
      await action();
      await load();
      return true;
    } catch (err) {
      if (err.message !== "signed_out") {
        note(PROBLEMS[err.message] ?? "That did not work. Please try again.");
      }
      return false;
    }
  };

  // ---- Confirming pickups

  const clockText = (when) =>
    new Date(when).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  const offerText = (offer, itemName) =>
    offer.itemName
      ? `${offer.itemName} in place of ${itemName}`
      : offer.pickupAt
        ? `picking up around ${clockText(offer.pickupAt)}`
        : "a change";
  // Every quarter hour from now until the latest the business may suggest.
  const offerTimes = (until) => {
    const QUARTER = 15 * 60_000;
    const last = new Date(until).getTime();
    const all = [];
    for (
      let at = Math.ceil(Date.now() / QUARTER) * QUARTER;
      at <= last && all.length < 96;
      at += QUARTER
    ) {
      all.push(at);
    }
    return all;
  };

  // Beside a held item: confirm it, suggest another time, or offer another
  // item from the menu. The person is told and says yes or lets it go.
  function holdActions(wall, hold) {
    if (!wall.approvalAllowed) return [];
    const answer = (body) =>
      run(() => call(`/business/walls/${wall.id}/holds/${hold.id}`, { body }));
    const parts = [];
    if (hold.approval === "pending") {
      parts.push(el("strong", {}, "Waiting for you to confirm."));
    } else if (hold.approval === "offer" && hold.offer) {
      parts.push(
        el(
          "strong",
          {},
          `You suggested ${offerText(hold.offer, hold.itemName)}. Waiting for their answer.`,
        ),
      );
    }
    if (hold.insteadOf) {
      parts.push(el("span", {}, `In place of ${hold.insteadOf}.`));
    }
    const row = el("div", { className: "row-actions hold-actions" });
    if (hold.approval === "pending") {
      const confirm = el(
        "button",
        { type: "button", className: "btn btn-navy" },
        "Confirm",
      );
      confirm.addEventListener("click", () => answer({ action: "approve" }));
      row.append(confirm);
    }
    const times = hold.offerUntil ? offerTimes(hold.offerUntil) : [];
    if (times.length) {
      const pick = el(
        "select",
        { ariaLabel: `Another time for ${hold.itemName}` },
        el("option", { value: "" }, "Suggest a time"),
        ...times.map((at) =>
          el("option", { value: String(at) }, `Around ${clockText(at)}`),
        ),
      );
      pick.addEventListener("change", () => {
        if (!pick.value) return;
        answer({
          action: "time",
          pickupAt: new Date(Number(pick.value)).toISOString(),
        });
      });
      row.append(branded(pick));
    }
    const others = wall.items.filter(
      (item) => item.active && item.name !== hold.itemName,
    );
    if (others.length) {
      const pick = el(
        "select",
        { ariaLabel: `Another item in place of ${hold.itemName}` },
        el("option", { value: "" }, "Offer another item"),
        ...others.map((item) => el("option", { value: item.id }, item.name)),
      );
      pick.addEventListener("change", () => {
        if (pick.value) answer({ action: "item", itemId: pick.value });
      });
      row.append(branded(pick));
    }
    if (row.children.length) parts.push(row);
    return parts;
  }

  // Whether the business confirms each pickup itself. Saved as it is chosen.
  function approvalChoice(wall) {
    const choice = (mode, label, hint) => {
      const input = el("input", {
        type: "radio",
        name: `approval-${wall.id}`,
        value: mode,
        checked: wall.approval === mode,
      });
      input.addEventListener("change", () =>
        run(() =>
          call(`/business/walls/${wall.id}/approval`, {
            method: "PUT",
            body: { mode },
          }),
        ),
      );
      return el(
        "label",
        { className: "switch" },
        input,
        ` ${label} `,
        el("span", { className: "hint" }, hint),
      );
    };
    return el(
      "fieldset",
      { className: "manage-approval" },
      el("legend", {}, "Confirming pickups"),
      choice(
        "auto",
        "Confirm every pickup for me.",
        "Anyone who claims inside your pickup times is confirmed at once.",
      ),
      choice(
        "manual",
        "I will confirm each pickup.",
        "You are asked each time. One you do not answer confirms itself after a while.",
      ),
    );
  }

  // A drop-down in Coverdit's own look. Give it the <select>; put what it
  // returns on the page. It is drawn once it is there.
  const branded = (select) => {
    const wrap = el("span", { className: "pick-wrap" }, select);
    queueMicrotask(() => window.coverditPick?.(select));
    return wrap;
  };

  const dollars = (cents) =>
    cents ? `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}` : "Free";
  const centsFrom = (text) => {
    const clean = text.trim().replace(/^\$/, "");
    if (clean === "") return 0;
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(clean)) return null;
    return Math.round(Number(clean) * 100);
  };

  // ---- Pickup times ----
  const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const DAY_NAMES = {
    mon: "Monday",
    tue: "Tuesday",
    wed: "Wednesday",
    thu: "Thursday",
    fri: "Friday",
    sat: "Saturday",
    sun: "Sunday",
  };
  const WEEKDAYS = DAYS.slice(0, 5);
  const WEEKEND = DAYS.slice(5);
  const clock = (minutes) => {
    const hour = Math.floor(minutes / 60);
    const shown = hour % 12 === 0 ? 12 : hour % 12;
    return `${shown}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
  };
  const timesText = (rule) =>
    rule.from !== null && rule.to !== null
      ? `${clock(rule.from)} to ${clock(rule.to)}`
      : rule.from !== null
        ? `after ${clock(rule.from)}`
        : rule.to !== null
          ? `before ${clock(rule.to)}`
          : "any time we are open";
  const daysText = (days) =>
    days.length === 7
      ? "Every day"
      : days.join() === WEEKDAYS.join()
        ? "Weekdays"
        : days.join() === WEEKEND.join()
          ? "Weekends"
          : days.map((day) => DAY_NAMES[day].slice(0, 3)).join(", ");
  const groupsOf = (pickup) => {
    const groups = new Map();
    for (const day of DAYS) {
      const rule = pickup.days[day];
      if (!rule.open) continue;
      const key = `${rule.from}-${rule.to}`;
      groups.set(key, [...(groups.get(key) ?? []), day]);
    }
    return [...groups.values()];
  };
  const pickupLines = (pickup) =>
    pickup
      ? groupsOf(pickup).map(
          (days) => `${daysText(days)}, ${timesText(pickup.days[days[0]])}`,
        )
      : ["Any time we are open"];
  // "14:30" from a time field, as minutes after midnight.
  const minutesFrom = (value) => {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  const fieldTime = (minutes) =>
    minutes === null
      ? ""
      : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

  // The choices for one day, or for all the chosen days at once.
  function timesEditor(label, rule) {
    const mode =
      rule.from !== null && rule.to !== null
        ? "between"
        : rule.from !== null
          ? "after"
          : rule.to !== null
            ? "before"
            : "any";
    const select = el(
      "select",
      { ariaLabel: `${label}: what time` },
      el("option", { value: "any" }, "Any time we are open"),
      el("option", { value: "after" }, "After a certain time"),
      el("option", { value: "before" }, "Before a certain time"),
      el("option", { value: "between" }, "Between certain times"),
    );
    select.value = mode;
    const from = el("input", {
      type: "time",
      step: 300,
      value: fieldTime(rule.from),
      ariaLabel: `${label}: from what time`,
    });
    const to = el("input", {
      type: "time",
      step: 300,
      value: fieldTime(rule.to),
      ariaLabel: `${label}: until what time`,
    });
    const between = el("span", {}, "to");
    const show = () => {
      from.hidden = select.value === "any" || select.value === "before";
      to.hidden = select.value === "any" || select.value === "after";
      between.hidden = select.value !== "between";
    };
    select.addEventListener("change", show);
    show();
    return {
      node: el(
        "div",
        { className: "pickup-times" },
        branded(select),
        from,
        between,
        to,
      ),
      // Null when a time is missing or the two are the wrong way round.
      read: () => {
        const a = from.hidden ? null : minutesFrom(from.value);
        const b = to.hidden ? null : minutesFrom(to.value);
        if ((!from.hidden && a === null) || (!to.hidden && b === null))
          return null;
        if (a !== null && b !== null && a >= b) return null;
        return { open: true, from: a, to: b };
      },
    };
  }

  function pickupCard(wall) {
    const pickup = wall.pickup;
    const card = el("section", { className: "manage-card" });
    const summary = el(
      "div",
      {},
      el("h3", {}, "When people can pick up"),
      pickupLines(pickup).map((line) => el("p", {}, line)),
      pickup?.note ? el("p", { className: "note" }, pickup.note) : null,
    );
    const form = el("form", {
      className: "pickup-form",
      hidden: true,
      noValidate: true,
    });
    const change = el(
      "button",
      { type: "button", className: "btn btn-outline" },
      "Change",
    );
    change.addEventListener("click", () => {
      form.hidden = !form.hidden;
      change.textContent = form.hidden ? "Change" : "Close";
    });

    const group = `pickup-${wall.id}`;
    const any = el("input", { type: "radio", name: group, checked: !pickup });
    const limited = el("input", {
      type: "radio",
      name: group,
      checked: Boolean(pickup),
    });
    const detail = el("div", { className: "pickup-detail" });
    const boxes = {};
    const dayRow = el(
      "div",
      { className: "pickup-days" },
      DAYS.map((day) => {
        boxes[day] = el("input", {
          type: "checkbox",
          checked: pickup ? pickup.days[day].open : WEEKDAYS.includes(day),
        });
        return el(
          "label",
          { className: "pickup-day" },
          boxes[day],
          DAY_NAMES[day].slice(0, 3),
        );
      }),
    );
    const quick = (label, days) => {
      const button = el(
        "button",
        { type: "button", className: "btn-link" },
        label,
      );
      button.addEventListener("click", () => {
        for (const day of DAYS) boxes[day].checked = days.includes(day);
        drawTimes();
      });
      return button;
    };
    const perDay = el("input", {
      type: "checkbox",
      checked: Boolean(pickup) && groupsOf(pickup).length > 1,
    });
    const timesBox = el("div", { className: "pickup-rows" });
    const blank = { open: true, from: null, to: null };
    let editors = {};
    const chosen = () => DAYS.filter((day) => boxes[day].checked);
    const drawTimes = () => {
      // Keep what is already typed when the days or the switch change.
      const typed = {};
      for (const [day, editor] of Object.entries(editors))
        typed[day] = editor.read();
      const startFor = (day) =>
        typed[day] ??
        typed.all ??
        (pickup?.days[day]?.open ? pickup.days[day] : null);
      editors = {};
      if (perDay.checked) {
        timesBox.replaceChildren(
          ...chosen().map((day) => {
            editors[day] = timesEditor(DAY_NAMES[day], startFor(day) ?? blank);
            return el(
              "div",
              { className: "pickup-row" },
              el("strong", {}, DAY_NAMES[day]),
              editors[day].node,
            );
          }),
        );
      } else {
        const first = chosen()[0];
        editors.all = timesEditor(
          "Pickup time",
          typed.all ?? (first ? startFor(first) : null) ?? blank,
        );
        timesBox.replaceChildren(editors.all.node);
      }
    };
    for (const day of DAYS) boxes[day].addEventListener("change", drawTimes);
    perDay.addEventListener("change", drawTimes);
    drawTimes();
    const noteField = el("input", {
      type: "text",
      maxLength: 140,
      value: pickup?.note ?? "",
      placeholder: "Such as: ask at the counter",
    });
    detail.append(
      el("p", { className: "field-label" }, "Which days?"),
      el(
        "div",
        { className: "pickup-quick" },
        quick("Every day", DAYS),
        quick("Weekdays", WEEKDAYS),
        quick("Weekends", WEEKEND),
      ),
      dayRow,
      el("p", { className: "field-label" }, "What time?"),
      timesBox,
      el(
        "label",
        { className: "switch" },
        perDay,
        " Set different times for each day",
      ),
      el(
        "div",
        { className: "field" },
        el(
          "label",
          {},
          "Anything else people should know? ",
          el("span", { className: "hint" }, "Optional."),
          noteField,
        ),
      ),
    );
    const showDetail = () => {
      detail.hidden = !limited.checked;
    };
    any.addEventListener("change", showDetail);
    limited.addEventListener("change", showDetail);
    showDetail();
    const error = el("p", {
      className: "form-error",
      role: "alert",
      hidden: true,
    });
    form.append(
      el("label", { className: "switch" }, any, " Any time we are open"),
      el("label", { className: "switch" }, limited, " Certain days or times"),
      detail,
      error,
      el(
        "button",
        { type: "submit", className: "btn btn-navy" },
        "Save pickup times",
      ),
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      error.hidden = true;
      const fail = (text) => {
        error.textContent = text;
        error.hidden = false;
      };
      if (any.checked) {
        return run(() =>
          call(`/business/walls/${wall.id}/pickup`, { method: "DELETE" }),
        );
      }
      const days = {};
      if (chosen().length === 0) return fail("Choose at least one day.");
      for (const day of DAYS) {
        if (!boxes[day].checked) {
          days[day] = { open: false, from: null, to: null };
          continue;
        }
        const rule = (perDay.checked ? editors[day] : editors.all).read();
        if (!rule) {
          return fail(
            `Check the times${perDay.checked ? ` for ${DAY_NAMES[day]}` : ""}: fill them in, with the earlier one first.`,
          );
        }
        days[day] = rule;
      }
      let timeZone = "";
      try {
        timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
      } catch {}
      return run(() =>
        call(`/business/walls/${wall.id}/pickup`, {
          method: "PUT",
          body: { days, note: noteField.value.trim(), timeZone },
        }),
      );
    });
    if (!can(wall).pickup) {
      card.append(
        summary,
        el(
          "p",
          { className: "note" },
          "An admin of the business sets these times.",
        ),
      );
      return card;
    }
    card.append(el("div", { className: "manage-row" }, summary, change), form);
    if (wall.approvalAllowed) card.append(approvalChoice(wall));
    return card;
  }

  // ---- Items ----
  // Sends a photo or video for an item. A phone's camera can leave a file's kind
  // empty, so the name's ending is used then.
  const ENDINGS = {
    mov: "video/quicktime",
    mp4: "video/mp4",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };
  const kindOf = (file) =>
    file.type ||
    ENDINGS[file.name.split(".").pop().toLowerCase()] ||
    "application/octet-stream";
  const sendMedia = (itemId, file) =>
    call(`/business/items/${itemId}/media`, {
      method: "PUT",
      type: kindOf(file),
      body: file,
    });
  const ACCEPT = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime";
  // A phone or tablet can open its camera straight from a web page; a computer
  // only offers its files.
  const hasCamera = matchMedia("(pointer: coarse)").matches;

  // The three ways to add a picture: take a photo, record a video, or choose a
  // file. `onPick` is told at once; without it the choice is kept for `file()`.
  function mediaChooser(what, onPick) {
    let chosen = null;
    const status = el("p", { className: "note", role: "status", hidden: true });
    const preview = el("img", {
      className: "media-preview",
      alt: "",
      hidden: true,
    });
    const clear = el(
      "button",
      { type: "button", className: "btn-link", hidden: true },
      "Remove it",
    );
    const inputs = [];
    const picker = (label, accept, capture) => {
      const input = el("input", { type: "file", accept, hidden: true });
      if (capture) input.setAttribute("capture", "environment");
      inputs.push(input);
      const button = el(
        "button",
        { type: "button", className: "btn btn-outline" },
        label,
      );
      button.addEventListener("click", () => {
        button.ariaLabel = `${label}: ${what()}`;
        input.click();
      });
      input.addEventListener("change", () => {
        const file = input.files?.[0];
        if (!file) return;
        if (onPick) return onPick(file);
        chosen = file;
        if (preview.src) URL.revokeObjectURL(preview.src);
        const video = kindOf(file).startsWith("video/");
        preview.hidden = video;
        if (!video) preview.src = URL.createObjectURL(file);
        status.textContent = video
          ? "Your video is ready to send."
          : "Your photo is ready to send.";
        status.hidden = false;
        clear.hidden = false;
      });
      return [button, input];
    };
    clear.addEventListener("click", () => {
      chosen = null;
      for (const input of inputs) input.value = "";
      preview.hidden = true;
      status.hidden = true;
      clear.hidden = true;
    });
    const node = el(
      "div",
      { className: "media-chooser" },
      el(
        "p",
        { className: "field-label" },
        "A photo or short video ",
        el(
          "span",
          { className: "hint" },
          "So people can see what it is without reading.",
        ),
      ),
      el(
        "div",
        { className: "manage-actions" },
        hasCamera ? picker("Take a photo", "image/*", true) : null,
        hasCamera ? picker("Record a video", "video/*", true) : null,
        picker(
          hasCamera ? "Choose one" : "Choose a photo or video",
          ACCEPT,
          false,
        ),
      ),
      preview,
      status,
      clear,
    );
    return { node, file: () => chosen };
  }

  function itemForm(wall, item) {
    const name = el("input", {
      type: "text",
      maxLength: 60,
      required: true,
      value: item?.name ?? "",
    });
    const words = el("input", {
      type: "text",
      maxLength: 140,
      value: item?.description ?? "",
    });
    const price = el("input", {
      type: "text",
      inputMode: "decimal",
      maxLength: 8,
      value: item?.priceCents ? (item.priceCents / 100).toFixed(2) : "",
      placeholder: "0.00",
    });
    const most = el("input", {
      type: "text",
      inputMode: "numeric",
      maxLength: 3,
      value: item?.coverLimitPerDay ? String(item.coverLimitPerDay) : "",
      placeholder: "No limit",
    });
    const error = el("p", {
      className: "form-error",
      role: "alert",
      hidden: true,
    });
    // A new item can have its photo or video chosen before it is saved.
    const media = item
      ? null
      : mediaChooser(() => name.value.trim() || "this item");
    const form = el(
      "form",
      { className: "item-form", noValidate: true },
      el(
        "div",
        { className: "field" },
        el(
          "label",
          {},
          "What is it? ",
          el("span", { className: "hint" }, "Such as: Breakfast plate."),
          name,
        ),
      ),
      el(
        "div",
        { className: "field" },
        el(
          "label",
          {},
          "A few words about it ",
          el("span", { className: "hint" }, "Optional."),
          words,
        ),
      ),
      el(
        "div",
        { className: "field" },
        el(
          "label",
          {},
          "Price in dollars ",
          el(
            "span",
            { className: "hint" },
            "What a neighbor pays to cover one. Leave empty if you give it for free.",
          ),
          price,
        ),
      ),
      el(
        "div",
        { className: "field" },
        el(
          "label",
          {},
          "Most covered each day ",
          el(
            "span",
            { className: "hint" },
            "How many of these you can take payment for in a day. Givers are stopped at that number, and it starts again each morning. Leave empty for no limit.",
          ),
          most,
        ),
      ),
      media?.node,
      error,
      el(
        "button",
        { type: "submit", className: "btn btn-navy" },
        item ? "Save" : "Add to the wall",
      ),
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      error.hidden = true;
      const cents = centsFrom(price.value);
      if (!name.value.trim() || cents === null) {
        error.textContent = !name.value.trim()
          ? "Give the item a name."
          : "Write the price like 8 or 8.50.";
        error.hidden = false;
        return;
      }
      const limit = most.value.trim() ? Number(most.value.trim()) : null;
      if (
        limit !== null &&
        (!Number.isInteger(limit) || limit < 1 || limit > 500)
      ) {
        error.textContent =
          "Write how many can be covered each day, from 1 to 500, or leave it empty for no limit.";
        error.hidden = false;
        return;
      }
      const body = {
        name: name.value.trim(),
        description: words.value.trim() || undefined,
        priceCents: cents,
        active: item?.active ?? true,
        coverLimitPerDay: limit,
      };
      const file = media?.file();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      if (file) button.textContent = "Sending. A video can take a minute…";
      run(async () => {
        if (item) {
          return call(`/business/items/${item.id}`, { method: "PUT", body });
        }
        const { id } = await call(`/business/walls/${wall.id}/items`, { body });
        // The item is saved either way; a file that fails to send can be added
        // again from the item itself.
        if (file) await sendMedia(id, file);
      }).then((ok) => {
        if (!ok) {
          button.disabled = false;
          button.textContent = item ? "Save" : "Add to the wall";
        }
      });
    });
    return form;
  }

  // The business's own photo needs its session, so it is fetched and shown from
  // memory. Each one is fetched once.
  const pictures = new Map();
  function thumb(item) {
    const img = el("img", { className: "manage-thumb", alt: "" });
    const known = pictures.get(item.media.url);
    if (known) {
      img.src = known;
      return img;
    }
    fetch(item.media.url, {
      headers: { authorization: `Bearer ${store.get(TOKEN)}` },
    })
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob) return;
        const address = URL.createObjectURL(blob);
        pictures.set(item.media.url, address);
        img.src = address;
      })
      .catch(() => {});
    return img;
  }

  function itemCard(wall, item) {
    const fromGivers = item.available - item.ownStock;
    const counts = [
      `${item.available} waiting`,
      fromGivers > 0 ? `${fromGivers} paid for by neighbors` : null,
      item.held ? `${item.held} being held` : null,
      item.redeemed ? `${item.redeemed} handed over` : null,
      item.coverLimitPerDay != null && item.coverLeftToday != null
        ? `${item.coverLeftToday} of ${item.coverLimitPerDay} left to cover today`
        : null,
    ]
      .filter(Boolean)
      .join(", ");
    const edit = itemForm(wall, item);
    edit.hidden = true;
    const button = (label, action, className = "btn-link") => {
      const node = el("button", { type: "button", className }, label);
      node.addEventListener("click", action);
      return node;
    };
    const chooser = mediaChooser(
      () => item.name,
      (file) => run(() => sendMedia(item.id, file)),
    );
    const stock = (count) =>
      run(() =>
        call(`/business/items/${item.id}/stock`, {
          method: "PUT",
          body: { count },
        }),
      );
    const less = button(
      "−",
      () => stock(item.ownStock - 1),
      "btn btn-outline step",
    );
    less.disabled = item.ownStock === 0;
    less.ariaLabel = `One fewer ${item.name} from you`;
    const more = button(
      "+",
      () => stock(item.ownStock + 1),
      "btn btn-outline step",
    );
    more.ariaLabel = `One more ${item.name} from you`;
    return el(
      "li",
      { className: "manage-item" },
      item.media?.kind === "photo" ? thumb(item) : null,
      el(
        "div",
        { className: "manage-item-body" },
        el(
          "div",
          { className: "manage-row" },
          el("strong", {}, item.name),
          el(
            "span",
            { className: "manage-price" },
            item.pricePending ? "No price yet" : dollars(item.priceCents),
          ),
        ),
        item.pricePending
          ? el(
              "p",
              { className: "manage-waiting" },
              can(wall).items
                ? `${item.interested > 0 ? `${item.interested === 1 ? "1 neighbor wants" : `${item.interested} neighbors want`} to cover this. ` : "Coverdit added this for you. "}Press Change to set its price: neighbors can cover it once it has one.`
                : "Coverdit added this. An admin of the business sets its price before neighbors can cover it.",
            )
          : null,
        item.description ? el("p", {}, item.description) : null,
        el("p", { className: "note" }, counts),
        item.active
          ? null
          : el(
              "p",
              { className: "note" },
              "Paused: neighbors cannot cover more.",
            ),
        can(wall).stock
          ? el(
              "div",
              { className: "manage-stock" },
              el("span", {}, "Put up by you, free to the person:"),
              less,
              el("strong", {}, String(item.ownStock)),
              more,
            )
          : null,
        !can(wall).items
          ? null
          : el(
              "div",
              { className: "manage-actions" },
              button("Change", () => {
                edit.hidden = !edit.hidden;
              }),
              item.media
                ? button(`Remove the ${item.media.kind}`, () =>
                    run(() =>
                      call(`/business/items/${item.id}/media`, {
                        method: "DELETE",
                      }),
                    ),
                  )
                : null,
              button(item.active ? "Pause" : "Unpause", () =>
                run(() =>
                  call(`/business/items/${item.id}`, {
                    method: "PUT",
                    body: {
                      name: item.name,
                      description: item.description || undefined,
                      priceCents: item.priceCents,
                      active: !item.active,
                    },
                  }),
                ),
              ),
              button("Remove", () => {
                if (confirm(`Remove ${item.name} from the wall?`)) {
                  run(() =>
                    call(`/business/items/${item.id}`, { method: "DELETE" }),
                  );
                }
              }),
            ),
        can(wall).items ? chooser.node : null,
        can(wall).items ? edit : null,
      ),
    );
  }

  // ---- Today: what was claimed, and handing it over ----
  // How many minutes before a hold runs out its countdown turns amber; red at
  // half of that. The admin's, with the app's default until it loads.
  let warnMinutes = 10;
  fetch("/app-config")
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      const set = data?.settings?.business?.claimWarnMinutes;
      if (set) warnMinutes = set;
      tick();
    })
    .catch(() => {});

  // Each countdown on the page redraws itself a few times a minute.
  let clocks = [];
  const tick = () => {
    for (const draw of clocks) draw();
  };
  setInterval(tick, 15000);

  const timeText = (iso) =>
    new Date(iso).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  const minutesText = (n) =>
    n >= 60
      ? `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ""}`
      : `${n} min`;
  // The same words and colours as the app's Today screen.
  const countdown = (hold, now) => {
    const left = Math.max(
      0,
      Math.ceil((new Date(hold.expiresAt).getTime() - now) / 60000),
    );
    const due = hold.pickupAt
      ? Math.ceil((new Date(hold.pickupAt).getTime() - now) / 60000)
      : null;
    const tone =
      left <= Math.ceil(warnMinutes / 2)
        ? "late"
        : left <= warnMinutes || (due !== null && due <= 0)
          ? "soon"
          : "calm";
    const headline =
      due === null
        ? `Held for ${minutesText(left)} more`
        : due > 0
          ? `Coming in ${minutesText(due)}`
          : "Due now";
    const detail =
      due === null
        ? `Until ${timeText(hold.expiresAt)}`
        : `Said ${timeText(hold.pickupAt)}. Held ${minutesText(left)} more, until ${timeText(hold.expiresAt)}`;
    return { headline, detail, tone };
  };
  const initialsOf = (claimer) =>
    (claimer?.name ?? claimer?.email ?? "")
      .split(/[\s@.]+/)
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();

  // One claimed item: its picture, when they are coming, who it is for, and
  // the way to hand it over.
  function holdCard(wall, hold, code) {
    const item = wall.items.find((one) => one.id === hold.itemId);
    const headline = el("strong", {});
    const detail = el("span", {});
    const clock = el("div", { className: "today-clock" }, headline, detail);
    clock.setAttribute("role", "status");
    const draw = () => {
      const now = countdown(hold, Date.now());
      headline.textContent = now.headline;
      detail.textContent = now.detail;
      clock.dataset.tone = now.tone;
    };
    draw();
    clocks.push(draw);
    const who = hold.claimer
      ? [hold.claimer.name, hold.claimer.email].filter(Boolean).join(", ")
      : "A guest";
    const face = el(
      "span",
      { className: "today-face" },
      initialsOf(hold.claimer) || "♥",
    );
    face.setAttribute("aria-hidden", "true");
    const give = el(
      "button",
      { type: "button", className: "btn btn-navy btn-wide" },
      "Hand over",
    );
    give.setAttribute("aria-label", `Hand over ${hold.itemName}`);
    // The code on their ticket is what hands it over.
    give.addEventListener("click", () => {
      code.scrollIntoView({ block: "center" });
      code.focus();
    });
    return el(
      "li",
      { className: "today-hold" },
      item?.media?.kind === "photo"
        ? Object.assign(thumb(item), { className: "today-photo" })
        : null,
      el(
        "div",
        { className: "today-body" },
        el("h4", {}, hold.itemName),
        clock,
        el(
          "div",
          { className: "today-who" },
          face,
          el(
            "span",
            {},
            el("strong", {}, who),
            hold.claimedAt
              ? el(
                  "span",
                  { className: "note" },
                  `Claimed ${timeText(hold.claimedAt)}`,
                )
              : null,
          ),
        ),
        give,
        ...holdActions(wall, hold),
      ),
    );
  }

  function handOverCard(wall) {
    const code = el("input", {
      type: "text",
      maxLength: 8,
      autocapitalize: "characters",
      spellcheck: false,
      placeholder: "Their code",
      ariaLabel: "The code on the person's ticket",
    });
    const result = el("p", { role: "status" });
    const form = el(
      "form",
      { className: "manage-row today-code", noValidate: true },
      code,
      el("button", { type: "submit", className: "btn btn-navy" }, "Hand over"),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      note(null);
      try {
        const { itemName } = await call(`/business/walls/${wall.id}/redeem`, {
          body: { code: code.value.trim() },
        });
        await load();
        note(null);
        alert(`Handed over: ${itemName}. Marked as given.`);
      } catch (err) {
        if (err.message !== "signed_out") {
          result.textContent =
            PROBLEMS[err.message] ?? "That did not work. Please try again.";
        }
      }
    });
    // Whoever is due first is on top.
    const holds = [...wall.holds].sort(
      (a, b) =>
        new Date(a.pickupAt ?? a.expiresAt) -
        new Date(b.pickupAt ?? b.expiresAt),
    );
    const waiting = wall.items.filter((item) => item.available > 0);
    return el(
      "section",
      { className: "manage-card today" },
      el("h3", {}, "Today at the counter"),
      (wall.heldForPayout ?? 0) > 0
        ? el(
            "p",
            { className: "manage-waiting" },
            `${wall.heldForPayout === 1 ? "1 covered item" : `${wall.heldForPayout} covered items`} cannot be claimed yet. ${
              can(wall).payments
                ? "Add your payout account under Money, below, so neighbors can claim them and you are paid."
                : "An admin of the business adds its payout account."
            }`,
          )
        : null,
      form,
      el(
        "p",
        { className: "note" },
        "Type the code on their ticket to hand an item over. The Coverdit app can scan it with the camera.",
      ),
      result,
      holds.length
        ? el(
            "ul",
            { className: "today-holds" },
            ...holds.map((hold) => holdCard(wall, hold, code)),
          )
        : el(
            "div",
            { className: "today-none" },
            el("strong", {}, "Nobody is on their way"),
            el(
              "p",
              { className: "note" },
              waiting.length
                ? "A claimed item shows here with its pickup time. Covered and waiting on your wall:"
                : "A claimed item shows here with its pickup time. Nothing is covered on your wall right now.",
            ),
            waiting.length
              ? el(
                  "ul",
                  { className: "today-waiting" },
                  ...waiting.map((item) =>
                    el(
                      "li",
                      {},
                      el("span", {}, item.name),
                      el("strong", {}, String(item.available)),
                    ),
                  ),
                )
              : null,
          ),
      ...((wall.handedOver ?? []).length
        ? [
            el("h4", {}, "Handed over lately"),
            el(
              "ul",
              { className: "manage-claims" },
              ...wall.handedOver.map((one) =>
                el(
                  "li",
                  {},
                  el(
                    "span",
                    { className: "today-handed" },
                    el("strong", {}, one.itemName),
                    el("span", {}, timeText(one.handedAt)),
                  ),
                  ...(one.thanks
                    ? [el("span", {}, `They said: "${one.thanks}"`)]
                    : []),
                ),
              ),
            ),
          ]
        : []),
    );
  }

  // What a business is told about a giver: how long they have been here, and
  // where else they have covered. The same words as the app's Money screen.
  const giverLine = (giver) => {
    const since = new Date(giver.since).toLocaleDateString(undefined, {
      month: "short",
      year: "numeric",
    });
    const gifts = giver.gifts === 1 ? "1 gift" : `${giver.gifts} gifts`;
    const more = giver.placeCount - giver.places.length;
    const where = giver.places.length
      ? ` at ${giver.places.join(", ")}${more > 0 ? ` and ${more} more` : ""}`
      : "";
    return `On Coverdit since ${since}. ${gifts}${where}.`;
  };

  // ---- Money, for the business's admins ----
  const PAYOUT = {
    not_available: [
      "Payouts are not switched on yet",
      "Coverdit is still setting up payouts to businesses. Nothing is needed from you now. When they open, you will add your bank details here and what neighbors paid for is sent to you.",
      null,
    ],
    not_set_up: [
      "Add your payout account",
      "Tell us where to send what neighbors pay for. Your bank details go to Stripe, our payments partner, never to Coverdit.",
      "Set up payouts",
    ],
    pending: [
      "Your payout account is being checked",
      "Stripe is checking the details you gave. This usually takes a day or two.",
      "Finish or change the details",
    ],
    ready: [
      "Your payout account is ready",
      "You are paid for each covered item when you hand it over. Stripe then sends it on to the bank account you gave.",
      "Change the payout account",
    ],
  };
  const PAID = {
    waiting: "Waiting on the wall",
    held: "Being held for someone",
    handed_over: "Handed over",
    paid_out: "Paid to you",
  };
  function moneyCard(wall) {
    const card = el(
      "section",
      { className: "manage-card" },
      el("h3", {}, "Money"),
    );
    const body = el("div", {}, el("p", { className: "note" }, "Loading…"));
    card.append(body);
    call(`/business/walls/${wall.id}/payments`)
      .then((data) => {
        const [title, words, action] =
          PAYOUT[data.account.status] ?? PAYOUT.not_available;
        const problem = el("p", { className: "form-error", hidden: true });
        const open = action
          ? el("button", { type: "button", className: "btn btn-navy" }, action)
          : null;
        open?.addEventListener("click", async () => {
          problem.hidden = true;
          open.disabled = true;
          try {
            const { url } = await call(
              `/business/walls/${wall.id}/payout-account`,
              { body: {} },
            );
            location.assign(url);
          } catch (err) {
            if (err.message === "signed_out") return;
            problem.textContent =
              PROBLEMS[err.message] ?? "That did not open. Please try again.";
            problem.hidden = false;
            open.disabled = false;
          }
        });
        // What may be shown of where the money goes, and a way to disconnect it.
        const bank = data.account.bank;
        const paidTo = bank
          ? el(
              "p",
              {},
              el("strong", {}, `${bank.name ?? "Account"} ···· ${bank.last4}`),
              bank.holder ? ` · in the name of ${bank.holder}` : "",
            )
          : null;
        const cut = data.account.canDisconnect
          ? el(
              "button",
              { type: "button", className: "btn-link" },
              "Disconnect this payout account",
            )
          : null;
        cut?.addEventListener("click", async () => {
          if (
            !confirm(
              "Disconnect your payout account?\n\nAnything you are owed for items already handed over is sent to this account first. After that, money for items you hand over waits with Coverdit until you connect an account again.",
            )
          ) {
            return;
          }
          problem.hidden = true;
          cut.disabled = true;
          try {
            await call(`/business/walls/${wall.id}/payout-account`, {
              method: "DELETE",
            });
            card.replaceWith(moneyCard(wall));
          } catch (err) {
            if (err.message === "signed_out") return;
            problem.textContent = "That did not disconnect. Please try again.";
            problem.hidden = false;
            cut.disabled = false;
          }
        });
        // Money, so nothing reads "Free" as a price does.
        const money = (cents) => `$${(cents / 100).toFixed(2)}`;
        const line = (label, cents) =>
          el(
            "div",
            { className: "manage-row" },
            el("span", {}, label),
            el("strong", {}, money(cents)),
          );
        body.replaceChildren(
          el("h4", {}, title),
          el("p", { className: "note" }, words),
          ...(paidTo ? [paidTo] : []),
          ...(open ? [open] : []),
          ...(cut ? [el("p", {}, cut)] : []),
          problem,
          el("h4", {}, "Paid for by neighbors"),
          line("Handed over", data.handedOverCents),
          line("Still waiting on your wall", data.waitingCents),
          line("Paid to you so far", data.paidOutCents),
          el(
            "p",
            { className: "note" },
            "At each item's menu price. Items you put up yourself are free to the person and are not counted.",
          ),
          el("h4", {}, "Latest"),
          data.recent.length
            ? el(
                "ul",
                { className: "manage-list" },
                data.recent.map((row) =>
                  el(
                    "li",
                    { className: "manage-row" },
                    el(
                      "span",
                      {},
                      el(
                        "strong",
                        {},
                        `${row.giver?.name || "A neighbor"} CoverdIt`,
                      ),
                      ` · ${row.itemName}. ${PAID[row.status] ?? ""}, ${new Date(row.at).toLocaleDateString()}`,
                      row.giver
                        ? el(
                            "span",
                            { className: "note manage-giver" },
                            giverLine(row.giver),
                          )
                        : null,
                    ),
                    el("strong", {}, money(row.amountCents)),
                  ),
                ),
              )
            : el(
                "p",
                { className: "note" },
                "Nothing yet. When a neighbor pays for something on your wall, it shows up here.",
              ),
        );
      })
      .catch((err) => {
        if (err.message === "signed_out") return;
        body.replaceChildren(
          el(
            "p",
            { className: "note" },
            "We could not load your payments. Reload the page to try again.",
          ),
        );
      });
    return card;
  }

  // ---- The team, for the business's admins ----
  const ROLE = { admin: "Admin", employee: "Employee" };
  function teamCard(wall) {
    const list = el("ul", { className: "manage-list" });
    const status = el("p", { role: "status" });
    const say = (text, bad = false) => {
      status.textContent = text;
      status.className = bad ? "form-error" : "note";
    };
    const button = (label, action) => {
      const node = el(
        "button",
        { type: "button", className: "btn-link" },
        label,
      );
      node.addEventListener("click", action);
      return node;
    };
    const change = async (path, options, done) => {
      say("");
      try {
        const data = await call(path, options);
        show(data);
        if (done) say(done(data));
        return true;
      } catch (err) {
        if (err.message !== "signed_out") {
          say(PROBLEMS[err.message] ?? "That did not save. Try again.", true);
        }
        return false;
      }
    };
    const base = `/business/walls/${wall.id}`;
    function show(data) {
      list.replaceChildren(
        ...data.members.map((member) =>
          el(
            "li",
            { className: "manage-row" },
            el(
              "span",
              {},
              el("strong", {}, member.name ?? member.email),
              member.you ? " (you)" : "",
              ` · ${ROLE[member.role]}${member.name ? `, ${member.email}` : ""}`,
            ),
            member.you
              ? null
              : el(
                  "span",
                  { className: "manage-actions" },
                  button(
                    member.role === "admin" ? "Make employee" : "Make admin",
                    () =>
                      change(`${base}/team/${member.userId}`, {
                        method: "PUT",
                        body: {
                          role: member.role === "admin" ? "employee" : "admin",
                        },
                      }),
                  ),
                  button("Remove", () => {
                    if (confirm(`Take ${member.email} off the team?`)) {
                      change(`${base}/team/${member.userId}`, {
                        method: "DELETE",
                      });
                    }
                  }),
                ),
          ),
        ),
        ...data.invites.map((invite) =>
          el(
            "li",
            { className: "manage-row" },
            el(
              "span",
              {},
              el("strong", {}, invite.email),
              ` · invited as ${ROLE[invite.role].toLowerCase()}, code good until ${new Date(invite.expiresAt).toLocaleDateString()}`,
            ),
            button("Cancel", () =>
              change(`${base}/invites/${invite.id}`, { method: "DELETE" }),
            ),
          ),
        ),
      );
    }
    const email = el("input", {
      type: "email",
      maxLength: 254,
      autocomplete: "off",
      placeholder: "Their email address",
      ariaLabel: "Email of the person to add",
    });
    const role = el(
      "select",
      { ariaLabel: "What they will be" },
      el("option", { value: "employee" }, "Employee"),
      el("option", { value: "admin" }, "Admin"),
    );
    const form = el(
      "form",
      { className: "manage-row", noValidate: true },
      email,
      branded(role),
      el("button", { type: "submit", className: "btn btn-navy" }, "Add"),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const value = email.value.trim();
      if (!value) return email.focus();
      const mistyped = window.coverditEmailProblem?.(value) ?? "";
      if (mistyped) return say(mistyped, true);
      const added = await change(
        `${base}/team`,
        { body: { email: value, role: role.value } },
        (data) =>
          data.outcome === "added"
            ? `${value} can sign in and work here now.`
            : data.outcome === "invited"
              ? `We emailed ${value} a code to set up their sign-in.`
              : `${value} is invited, but the email could not be sent. Ask Coverdit for a code to pass on.`,
      );
      if (added) email.value = "";
    });
    call(`${base}/team`)
      .then(show)
      .catch((err) => {
        if (err.message !== "signed_out") {
          say("We could not load your team. Reload the page.", true);
        }
      });
    return el(
      "section",
      { className: "manage-card" },
      el("h3", {}, "Your team"),
      el(
        "p",
        { className: "note" },
        "An employee hands over tickets and sees the pickup times. An admin can also change the menu, the times, the team and the payout account.",
      ),
      list,
      el("h4", {}, "Add someone"),
      form,
      el(
        "p",
        { className: "note" },
        "Add only someone you know works here. A person with no Coverdit account yet is emailed a one-time code to set up their sign-in.",
      ),
      status,
    );
  }

  // What a business with more than one location calls this one. It is shown
  // on a person's ticket, under the logo.
  function storeNumberCard(wall) {
    const input = el("input", {
      type: "text",
      maxLength: 24,
      autocomplete: "off",
      placeholder: "Like 12, or Main St",
      ariaLabel: "Store number or location name",
      value: wall.storeNumber ?? "",
    });
    const status = el("p", { className: "note", role: "status" });
    const form = el(
      "form",
      { className: "manage-store" },
      input,
      el("button", { type: "submit", className: "btn btn-primary" }, "Save"),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await call(`/business/walls/${wall.id}/store-number`, {
          method: "PUT",
          body: { storeNumber: input.value.trim() || null },
        });
        await load();
      } catch {
        status.textContent = "That did not save. Try again.";
      }
    });
    return el(
      "section",
      { className: "manage-card" },
      el("h3", {}, "Store number or location name"),
      el(
        "p",
        { className: "note" },
        "Shown on a person's ticket with your logo, so your team can see it is for this location.",
      ),
      form,
      status,
    );
  }

  function wallSection(wall) {
    const adding = itemForm(wall, null);
    return el(
      "article",
      { className: "manage-wall" },
      el("h2", {}, wall.name),
      el(
        "p",
        { className: "note" },
        wall.role === "employee"
          ? "You are an employee here: you hand over tickets and see the pickup times."
          : "You are an admin here: you run this business on Coverdit.",
      ),
      wall.live
        ? el(
            "p",
            { className: "note" },
            "Your wall is public. ",
            el("a", { href: `/wall/${wall.id}` }, "See it as a neighbor does"),
          )
        : el(
            "p",
            { className: "manage-waiting" },
            can(wall).items
              ? "Your wall is not public yet. Get it ready now: add what you offer and when people can pick up. People will see it once Coverdit has approved your business, and we will email you when that happens."
              : "This wall is not public yet. People will see it once Coverdit has approved the business.",
          ),
      // The counter comes first: it is what the page is open for all day.
      wall.live ? handOverCard(wall) : null,
      can(wall).logo && (wall.kind === "many_locations" || wall.storeNumber)
        ? storeNumberCard(wall)
        : null,
      el(
        "section",
        { className: "manage-card" },
        el("h3", {}, "What you offer"),
        wall.items.length
          ? el(
              "ul",
              { className: "manage-items" },
              wall.items.map((item) => itemCard(wall, item)),
            )
          : el(
              "p",
              { className: "note" },
              can(wall).items
                ? "Nothing yet. Add your first item below: something a neighbor can pay ahead for, like a meal, a haircut or a bag of groceries."
                : "Nothing on the menu yet. An admin of the business adds items.",
            ),
        can(wall).items ? el("h4", {}, "Add an item") : null,
        can(wall).items ? adding : null,
      ),
      pickupCard(wall),
      can(wall).payments ? moneyCard(wall) : null,
      can(wall).team ? teamCard(wall) : null,
    );
  }

  // ---- The page ----
  function showSignIn() {
    $("manage-loading").hidden = true;
    $("manage-main").hidden = true;
    $("manage-signin").hidden = false;
    $("signin-email").value = store.get(EMAIL) ?? "";
  }
  async function load() {
    if (!store.get(TOKEN)) return showSignIn();
    const { walls } = await call("/business");
    $("manage-loading").hidden = true;
    $("manage-signin").hidden = true;
    $("manage-main").hidden = false;
    $("manage-empty").hidden = walls.length > 0;
    clocks = [];
    $("manage-walls").replaceChildren(...walls.map(wallSection));
  }

  $("signin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const fail = (text) => {
      $("signin-error").textContent = text;
      $("signin-error").hidden = false;
    };
    $("signin-error").hidden = true;
    const email = $("signin-email").value.trim();
    const password = $("signin-password").value;
    if (!email || !password) return fail("Enter your email and password.");
    $("signin-submit").disabled = true;
    try {
      const response = await fetch("/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: "password",
          email,
          password,
          create: false,
        }),
      });
      if (!response.ok) {
        return fail(
          response.status === 429
            ? "Too many tries. Wait a few minutes and try again."
            : "That email and password do not match.",
        );
      }
      const { token, account } = await response.json();
      store.set(TOKEN, token);
      store.set(EMAIL, email);
      store.set("coverdit.persona", account?.persona ?? null);
      await load();
    } catch {
      fail("We could not reach Coverdit. Check your connection.");
    } finally {
      $("signin-submit").disabled = false;
    }
  });
  $("manage-signout").addEventListener("click", () => {
    const token = store.get(TOKEN);
    store.set(TOKEN, null);
    store.set("coverdit.persona", null);
    if (token) {
      fetch("/auth/sign-out", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    showSignIn();
  });

  load().catch((err) => {
    if (err.message === "signed_out") return;
    $("manage-loading").textContent =
      "We could not load your business. Check your connection and reload the page.";
  });
})();
