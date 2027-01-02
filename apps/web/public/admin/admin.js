// The Coverdit admin portal: sign in, review sign-ups, change website settings.
// Everything shown comes from /admin/api, which checks the session on every call.

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

async function api(path, options = {}) {
  const response = await fetch(`/admin/api${path}`, {
    method: options.method ?? (options.body ? "POST" : "GET"),
    headers: options.body ? { "content-type": "application/json" } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "/login" && path !== "/me") {
    showGate();
  }
  return { ok: response.ok, status: response.status, data };
}

const dateText = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

function notify(message, isError = false) {
  const notice = $("notice");
  notice.textContent = message;
  notice.classList.toggle("is-error", isError);
  notice.hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => {
    notice.hidden = true;
  }, 5000);
}

// ---- Signed out

function showGate(form = "login") {
  $("loading").hidden = true;
  $("portal").hidden = true;
  $("who").hidden = true;
  $("gate").hidden = false;
  $("login-form").hidden = form !== "login";
  $("setup-form").hidden = form !== "setup";
  $("gate-title").textContent =
    form === "login" ? "Sign in" : "Set up your admin account";
}

for (const button of document.querySelectorAll("[data-show]")) {
  button.addEventListener("click", () => showGate(button.dataset.show));
}

function wireForm(form, path, messages) {
  const error = form.querySelector(".form-error");
  const submit = form.querySelector("button[type=submit]");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    const body = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    const result = await api(path, { body }).catch(() => ({ status: 0 }));
    submit.disabled = false;
    if (result.ok) {
      form.reset();
      showPortal(result.data.email);
      return;
    }
    error.textContent = messages[result.status] ?? messages.other;
    error.hidden = false;
  });
}

wireForm($("login-form"), "/login", {
  401: "That email and password did not work. After five wrong tries an account is locked for 15 minutes.",
  other: "We could not sign you in just now. Try again in a moment.",
});

wireForm($("setup-form"), "/setup", {
  400: "Use a valid email and a password of at least 12 characters.",
  403: "That did not work. Check the setup code, and that your email is on the admin list.",
  409: "That email already has an admin account. Go back and sign in.",
  other: "We could not set up the account just now. Try again in a moment.",
});

$("sign-out").addEventListener("click", async () => {
  await api("/logout", { method: "POST" });
  showGate();
});

// ---- Signed in

const TABS = [
  "signups",
  "prospects",
  "people",
  "gifts",
  "site",
  "app",
  "activity",
];
const loaders = {
  signups: loadSignups,
  prospects: loadProspects,
  people: loadPeople,
  gifts: loadGifts,
  site: loadSite,
  app: loadApp,
  activity: loadActivity,
};

function showTab(name) {
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    $(`view-${tab}`).hidden = tab !== name;
  }
  loaders[name]();
}

for (const tab of TABS) {
  $(`tab-${tab}`).addEventListener("click", () => showTab(tab));
}

function showPortal(email) {
  $("loading").hidden = true;
  $("gate").hidden = true;
  $("portal").hidden = false;
  $("who").hidden = false;
  $("who-email").textContent = email;
  showTab("signups");
}

// ---- Sign-ups

// A delete button that asks once more before doing it. `run` returns true when the
// thing is gone.
function deleteButton(label, question, run, before = []) {
  const wrap = el("div", { className: "row-actions" });
  const ask = el(
    "button",
    { type: "button", className: "btn btn-danger" },
    label,
  );
  const sure = el(
    "button",
    { type: "button", className: "btn btn-danger is-sure", hidden: true },
    "Yes, delete for good",
  );
  const cancel = el(
    "button",
    { type: "button", className: "btn btn-outline", hidden: true },
    "Cancel",
  );
  const text = el(
    "span",
    { className: "confirm-text", hidden: true },
    question,
  );
  const asking = (on) => {
    for (const node of [...before, ask]) node.hidden = on;
    for (const node of [text, sure, cancel]) node.hidden = !on;
    (on ? cancel : ask).focus();
  };
  ask.addEventListener("click", () => asking(true));
  cancel.addEventListener("click", () => asking(false));
  sure.addEventListener("click", async () => {
    sure.disabled = true;
    cancel.disabled = true;
    if (!(await run())) {
      sure.disabled = false;
      cancel.disabled = false;
      notify("That was not deleted. Try again.", true);
    }
  });
  wrap.append(...before, ask, text, sure, cancel);
  return wrap;
}

// A button that puts an admin's mark on something, or takes it off: a business
// made for testing, or a person who is shown those businesses.
function markButton(on, path, labels, messages, reload) {
  const button = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    on ? labels.off : labels.on,
  );
  button.addEventListener("click", async () => {
    button.disabled = true;
    const result = await api(path, { method: "PUT", body: { on: !on } });
    if (result.ok) {
      notify(on ? messages.off : messages.on);
      await reload();
    } else {
      button.disabled = false;
      notify("That did not save. Try again.", true);
    }
  });
  return button;
}

// A button that puts something away, or brings it back. Nothing is lost either way.
function hideButton(hidden, path, messages, reload) {
  const button = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    hidden ? "Bring back" : "Hide",
  );
  button.addEventListener("click", async () => {
    button.disabled = true;
    const result = await api(`${path}/${hidden ? "unhide" : "hide"}`, {
      method: "POST",
    });
    if (result.ok) {
      notify(hidden ? messages.shown : messages.hidden);
      await reload();
    } else {
      button.disabled = false;
      notify("That did not save. Try again.", true);
    }
  });
  return button;
}

const KIND = {
  organization: "Business or group",
  donor: "Giver",
  user: "Needs something",
};
const ORG_TYPE = {
  one_location: "One location",
  many_locations: "Many locations",
  gives_for_free: "Gives things for free",
};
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
  other: "Something else",
};

// The map library is only fetched when an admin opens a pin editor.
const MAP_LIB = "https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl";
let mapLib = null;
function loadMapLib() {
  mapLib ??= new Promise((resolve, reject) => {
    document.head.append(
      el("link", {
        rel: "stylesheet",
        href: `${MAP_LIB}.css`,
        integrity:
          "sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK",
        crossOrigin: "anonymous",
      }),
      el("script", {
        src: `${MAP_LIB}.js`,
        integrity:
          "sha384-X6kbdejl82fAIaiA17OIV7LfhWyT6rQvwuUjE6h1+vcrMM+DMjVkzy6lgHDrNksF",
        crossOrigin: "anonymous",
        onload: () => resolve(window.maplibregl),
        onerror: () => reject(new Error("map library did not load")),
      }),
    );
  });
  return mapLib;
}

// Buttons and, on request, a small map for putting a business's pin in the right
// place. Returns the nodes to add to the row.
function mapControls(signup) {
  const hasPin = signup.latitude !== null && signup.longitude !== null;
  const post = async (path, body, okMessage) => {
    const result = await api(`/signups/${signup.id}/${path}`, {
      method: "POST",
      body,
    });
    if (result.ok) {
      notify(okMessage);
      await loadSignups();
    } else {
      notify(
        result.status === 422
          ? "That address was not found. Place the pin by hand instead."
          : "That did not save. Try again.",
        true,
      );
    }
  };

  const actions = el("div", { className: "row-actions" });
  const editor = el("div", { className: "pin-editor", hidden: true });

  const toggle = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    signup.showOnMap ? "Hide from map" : "Show on map",
  );
  toggle.addEventListener("click", () =>
    post(
      "map",
      { showOnMap: !signup.showOnMap },
      signup.showOnMap ? "Hidden from the map." : "Back on the map.",
    ),
  );

  const move = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    hasPin ? "Move pin" : "Place pin by hand",
  );
  move.addEventListener("click", async () => {
    if (!editor.hidden) {
      editor.hidden = true;
      editor.replaceChildren();
      return;
    }
    move.disabled = true;
    try {
      const maplibregl = await loadMapLib();
      const holder = el("div", { className: "pin-map" });
      const save = el(
        "button",
        { type: "button", className: "btn btn-navy" },
        "Save pin",
      );
      editor.replaceChildren(
        el(
          "p",
          { className: "note" },
          "Drag the pin, or click the map, to where the front door is.",
        ),
        holder,
        save,
      );
      editor.hidden = false;
      const start = hasPin ? [signup.longitude, signup.latitude] : [-96, 38.5];
      const pinMap = new maplibregl.Map({
        container: holder,
        style: "https://tiles.openfreemap.org/styles/positron",
        center: start,
        zoom: hasPin ? 15 : 3,
      });
      pinMap.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
      );
      const marker = new maplibregl.Marker({
        draggable: true,
        color: "#1f3359",
      })
        .setLngLat(start)
        .addTo(pinMap);
      pinMap.on("click", (event) => marker.setLngLat(event.lngLat));
      save.addEventListener("click", () => {
        const at = marker.getLngLat();
        post(
          "map",
          { latitude: at.lat, longitude: at.lng },
          "Pin saved. The map updates within a few minutes.",
        );
      });
    } catch {
      notify("The map could not load. Try again.", true);
    } finally {
      move.disabled = false;
    }
  });

  actions.append(toggle, move);
  if (!hasPin && signup.address) {
    const find = el(
      "button",
      { type: "button", className: "btn btn-outline" },
      "Look up address again",
    );
    find.addEventListener("click", () => {
      find.disabled = true;
      post("geocode", undefined, "Found it. The pin is placed.");
    });
    actions.append(find);
  }
  return [actions, editor];
}

// Who may manage this business's wall from the app. Opens on demand, so the list of
// sign-ups does not ask the server about every business.
const ROLE_WORDS = { admin: "an admin", employee: "an employee" };
function managerControls(signup) {
  const wrap = el("div", { className: "managers" });
  const open = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    "Who manages the wall",
  );
  const panel = el("div", { className: "managers-panel", hidden: true });
  const list = el("ul", { className: "managers-list" });
  const email = el("input", {
    type: "email",
    maxLength: 254,
    autocomplete: "off",
    placeholder: "Their email address",
  });
  email.setAttribute("aria-label", "Email of the person to add");
  const role = el(
    "select",
    {},
    el("option", { value: "admin" }, "Admin"),
    el("option", { value: "employee" }, "Employee"),
  );
  role.setAttribute("aria-label", "What they will be at the business");
  const noEmail = el("input", { type: "checkbox" });
  // Branded once it is on the page, which is after this row is built.
  queueMicrotask(() => brandSelect(role));
  const codeBox = el("p", { className: "invite-code", hidden: true });
  const waiting = el("ul", { className: "managers-list" });
  const add = el(
    "button",
    { type: "button", className: "btn btn-navy" },
    "Add",
  );

  // People invited who have not used their code yet.
  const showInvites = (invites = []) => {
    waiting.replaceChildren(
      ...invites.map((invite) => {
        const cancel = el(
          "button",
          { type: "button", className: "btn btn-outline" },
          "Cancel",
        );
        cancel.addEventListener("click", async () => {
          cancel.disabled = true;
          const result = await api(
            `/signups/${signup.id}/invites/${invite.id}`,
            { method: "DELETE" },
          );
          if (result.ok) {
            show(result.data.managers, result.data.invites);
            notify(`The invitation to ${invite.email} is cancelled.`);
          } else {
            cancel.disabled = false;
            notify("That did not save. Try again.", true);
          }
        });
        return el(
          "li",
          {},
          el(
            "span",
            {},
            `${invite.email} (invited as ${ROLE_WORDS[invite.role] ?? "an admin"}; code good until ${new Date(invite.expiresAt).toLocaleDateString()})`,
          ),
          cancel,
        );
      }),
    );
  };
  const show = (managers, invites) => {
    showInvites(invites);
    list.replaceChildren(
      ...(managers.length
        ? managers.map((person) => {
            const remove = el(
              "button",
              { type: "button", className: "btn btn-outline" },
              "Remove",
            );
            remove.addEventListener("click", async () => {
              remove.disabled = true;
              const result = await api(
                `/signups/${signup.id}/managers/${person.userId}`,
                { method: "DELETE" },
              );
              if (result.ok) {
                show(result.data.managers, result.data.invites);
                notify(`${person.email} no longer manages this wall.`);
              } else {
                remove.disabled = false;
                notify("That did not save. Try again.", true);
              }
            });
            const other = person.role === "employee" ? "admin" : "employee";
            const swap = el(
              "button",
              { type: "button", className: "btn btn-outline" },
              other === "admin" ? "Make admin" : "Make employee",
            );
            swap.addEventListener("click", async () => {
              swap.disabled = true;
              const result = await api(
                `/signups/${signup.id}/managers/${person.userId}`,
                { method: "PUT", body: { role: other } },
              );
              if (result.ok) {
                show(result.data.managers, result.data.invites);
                return notify(
                  `${person.email} is now ${ROLE_WORDS[other]} here.`,
                );
              }
              swap.disabled = false;
              notify(
                result.status === 409
                  ? "A business needs at least one admin. Make someone else an admin first, or remove this person."
                  : "That did not save. Try again.",
                true,
              );
            });
            return el(
              "li",
              {},
              el(
                "span",
                {},
                el(
                  "strong",
                  {},
                  person.role === "employee" ? "Employee" : "Admin",
                ),
                ` · ${person.email}`,
                person.emailChecked
                  ? ""
                  : " (signs in with a password; nobody has checked this email)",
              ),
              swap,
              remove,
            );
          })
        : [el("li", {}, "Nobody yet.")]),
    );
  };

  open.addEventListener("click", async () => {
    if (!panel.hidden) {
      panel.hidden = true;
      return;
    }
    const result = await api(`/signups/${signup.id}/managers`);
    if (!result.ok) return notify("That did not load. Try again.", true);
    show(result.data.managers, result.data.invites);
    panel.hidden = false;
  });
  add.addEventListener("click", async () => {
    const value = email.value.trim();
    if (!value) return email.focus();
    add.disabled = true;
    const result = await api(`/signups/${signup.id}/managers`, {
      body: { email: value, showCode: noEmail.checked, role: role.value },
    });
    add.disabled = false;
    codeBox.hidden = true;
    if (!result.ok) {
      return notify(
        "That did not save. Check the email for a typing slip, such as .con for .com, and try again.",
        true,
      );
    }
    email.value = "";
    show(result.data.managers, result.data.invites);
    const invited = result.data.invited;
    if (!invited) {
      return notify(
        `${value} is now ${ROLE_WORDS[role.value]} here, and sees the business side of the app once signed in.`,
      );
    }
    if (invited.emailed) {
      return notify(
        `We emailed ${invited.email} a code to set up their sign-in.`,
      );
    }
    // Shown once. Nothing keeps the code itself, so it cannot be shown again.
    const code = `${invited.code.slice(0, 4)}-${invited.code.slice(4)}`;
    codeBox.replaceChildren(
      `Give ${invited.email} this code: `,
      el("strong", {}, code),
      ". They enter it at coverdit.org/invite, or in the app under “I have a sign-in code”. It is shown only this once.",
    );
    codeBox.hidden = false;
    notify(
      noEmail.checked
        ? "Code made. Pass it on by phone or in person."
        : "The email could not be sent. Pass the code on yourself.",
    );
  });

  const resend = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    "Send the getting-started email again",
  );
  resend.addEventListener("click", async () => {
    resend.disabled = true;
    const result = await api(`/signups/${signup.id}/onboarding-email`, {
      body: {},
    });
    resend.disabled = false;
    codeBox.hidden = true;
    if (!result.ok) return notify("That did not send. Try again.", true);
    const { email: to, emailed, code } = result.data;
    showInvites(result.data.invites);
    if (emailed) {
      // The email was handed over, but a wrong address never gets it.
      codeBox.replaceChildren(
        `Sent to ${to}. If it does not arrive, press “Show me a new code” and pass the code on yourself.`,
      );
      codeBox.hidden = false;
      return notify(`We sent ${to} the getting-started email again.`);
    }
    if (!code) {
      return notify(
        `The email to ${to} could not be sent. They can sign in at coverdit.org/manage.`,
        true,
      );
    }
    // Shown once. Nothing keeps the code itself, so it cannot be shown again.
    codeBox.replaceChildren(
      `The email could not be sent. Give ${to} this code: `,
      el("strong", {}, `${code.slice(0, 4)}-${code.slice(4)}`),
      ". They enter it at coverdit.org/invite, or in the app under “I have a sign-in code”. It is shown only this once.",
    );
    codeBox.hidden = false;
    notify("The email could not be sent. Pass the code on yourself.", true);
  });

  // Corrects a mistyped address on the sign-up, then sends the getting-started
  // email to the new one.
  const newEmail = el("input", {
    type: "email",
    maxLength: 254,
    autocomplete: "off",
    placeholder: "The correct email address",
  });
  newEmail.setAttribute("aria-label", "The correct email for this sign-up");
  const sentTo = el(
    "p",
    { className: "note" },
    `The getting-started email goes to ${signup.email}, the address on the sign-up. If nobody has set up a sign-in for this business yet, it carries a new one-time code and any earlier code for that address stops working.`,
  );
  const change = el(
    "button",
    { type: "button", className: "btn btn-navy" },
    "Change the email and send again",
  );
  change.addEventListener("click", async () => {
    const value = newEmail.value.trim();
    if (!value) return newEmail.focus();
    const mistyped = window.coverditEmailProblem?.(value) ?? "";
    if (mistyped) return notify(mistyped, true);
    change.disabled = true;
    codeBox.hidden = true;
    const saved = await api(`/signups/${signup.id}/email`, {
      body: { email: value },
    });
    if (!saved.ok) {
      change.disabled = false;
      return notify(
        saved.status === 409
          ? "Another sign-up already uses that email. Remove one of them first."
          : "That did not save. Check the email for a typing slip, such as .con for .com.",
        true,
      );
    }
    const to = saved.data.email;
    const result = await api(`/signups/${signup.id}/onboarding-email`, {
      body: {},
    });
    change.disabled = false;
    if (result.ok && result.data.emailed) {
      notify(`Saved. We sent ${to} the getting-started email.`);
      // The whole list shows the old address, so draw it again.
      return loadSignups();
    }
    // Stay here: there may be a code to pass on, shown only once.
    signup.email = to;
    newEmail.value = "";
    sentTo.textContent = `The getting-started email goes to ${to}, the address on the sign-up.`;
    const code = result.ok ? result.data.code : null;
    if (result.ok) showInvites(result.data.invites);
    codeBox.replaceChildren(
      ...(code
        ? [
            `The email is now ${to}, but the email could not be sent. Give them this code: `,
            el("strong", {}, `${code.slice(0, 4)}-${code.slice(4)}`),
            ". They enter it at coverdit.org/invite, or in the app under “I have a sign-in code”. It is shown only this once.",
          ]
        : [
            `The email is now ${to}, but the getting-started email could not be sent. Press “Send the getting-started email again” to try once more.`,
          ]),
    );
    codeBox.hidden = false;
    notify("The email was changed, but the email could not be sent.", true);
  });

  // A code with no email at all, for when the address on the sign-up is wrong or
  // the email does not arrive. No typing needed.
  const showCode = el(
    "button",
    { type: "button", className: "btn btn-outline" },
    "Show me a new code",
  );
  showCode.addEventListener("click", async () => {
    showCode.disabled = true;
    const result = await api(`/signups/${signup.id}/onboarding-email`, {
      body: { showCode: true },
    });
    showCode.disabled = false;
    codeBox.hidden = true;
    if (!result.ok) return notify("That did not work. Try again.", true);
    const { email: to, code, hasManager } = result.data;
    showInvites(result.data.invites);
    if (!code) {
      codeBox.replaceChildren(
        hasManager
          ? "There is no code to show: someone already signs in for this business (listed above). They sign in at coverdit.org/manage with their own email and password. To let a different person in, type their email above, tick the box and press Add."
          : "No code could be made. Try again.",
      );
      codeBox.hidden = false;
      return notify("No code was made. See the note below.", true);
    }
    // Shown once. Nothing keeps the code itself, so it cannot be shown again.
    codeBox.replaceChildren(
      "Give the business this code: ",
      el("strong", {}, `${code.slice(0, 4)}-${code.slice(4)}`),
      `. At coverdit.org/invite, or in the app under “I have a sign-in code”, they enter it with the email ${to} and choose a password. Any earlier code has stopped working. It is shown only this once.`,
    );
    codeBox.hidden = false;
    notify("Code made. Pass it on by phone or in person.");
  });

  panel.append(
    el(
      "p",
      { className: "note" },
      "An admin runs the business on Coverdit: the menu, pickup times, the team and the money. An employee works the counter: hands over what people claim and sees the pickup times. Add only someone you know belongs to the business. If they have no app account yet, they are sent a one-time code to set up their sign-in.",
    ),
    list,
    waiting,
    el(
      "div",
      { className: "managers-add" },
      email,
      el("span", { className: "pick-wrap" }, role),
      add,
    ),
    el(
      "label",
      { className: "switch" },
      noEmail,
      " When I press Add, do not email. Show me a code to pass on.",
    ),
    sentTo,
    el("div", { className: "managers-add" }, resend, showCode),
    el(
      "p",
      { className: "note" },
      "Wrong address on the sign-up? Type the correct one. It replaces the old one, any code sent to the old one stops working, and the getting-started email goes out again.",
    ),
    el("div", { className: "managers-add" }, newEmail, change),
    codeBox,
  );
  wrap.append(open, panel);
  return wrap;
}

const FILTERS = {
  hidden: () => true,
  all: () => true,
  organization: (s) => s.kind === "organization",
  pending: (s) => s.kind === "organization" && !s.approvedAt,
  nopin: (s) =>
    s.kind === "organization" && Boolean(s.address) && s.latitude === null,
  atlanta: (s) => s.source === "atlanta",
  donor: (s) => s.kind === "donor",
  user: (s) => s.kind === "user",
};
let signups = [];
let filter = "all";

for (const button of $("filters").querySelectorAll("button")) {
  button.addEventListener("click", () => {
    filter = button.dataset.filter;
    for (const other of $("filters").querySelectorAll("button")) {
      other.setAttribute("aria-pressed", String(other === button));
    }
    renderSignups();
  });
}

async function loadSignups() {
  const result = await api("/signups");
  if (!result.ok) return;
  signups = result.data.signups;
  renderSignups();
}

// Sends a picture as a business's logo, for one that sent none or a poor one.
async function sendLogo(signup, file, button) {
  if (!file) return;
  button.disabled = true;
  const response = await fetch(`/admin/api/signups/${signup.id}/logo`, {
    method: "PUT",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
    credentials: "same-origin",
  }).catch(() => null);
  button.disabled = false;
  if (response?.status === 401) return showGate();
  if (!response?.ok) {
    const data = (await response?.json().catch(() => ({}))) ?? {};
    return notify(
      response?.status === 413
        ? `That picture is too big. The most is ${Math.round(data.maxBytes / 1024 / 1024)} MB.`
        : response?.status === 415
          ? "It must be a PNG, JPEG or WebP picture."
          : response?.status === 503
            ? "Pictures cannot be stored just now."
            : "The logo was not saved. Try again.",
      true,
    );
  }
  notify(
    `Logo saved for ${signup.organizationName ?? "the business"}. It shows wherever the business does.`,
  );
  await loadSignups();
}

// A button that opens the file chooser and sends what is picked.
function logoChooser(signup, button) {
  const input = el("input", {
    type: "file",
    accept: "image/png,image/jpeg,image/webp",
    hidden: true,
  });
  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = "";
    void sendLogo(signup, file, button);
  });
  button.addEventListener("click", () => input.click());
  button.append(input);
  return button;
}

// The empty logo spot: pressing it adds one for the business.
function logoAdder(signup) {
  const button = el(
    "button",
    { type: "button", className: "row-logo is-empty is-add" },
    "Add a logo",
  );
  button.setAttribute(
    "aria-label",
    `Add a logo for ${signup.organizationName ?? "this business"}`,
  );
  return logoChooser(signup, button);
}

function signupRow(signup) {
  const isOrg = signup.kind === "organization";
  const logo = signup.hasLogo
    ? el("img", {
        className: "row-logo",
        src: `/admin/api/signups/${signup.id}/logo`,
        alt: `Logo sent by ${signup.organizationName ?? "this organization"}`,
        loading: "lazy",
      })
    : isOrg
      ? logoAdder(signup)
      : "";

  const tags = el("div", { className: "tags" });
  tags.append(el("span", { className: "tag" }, KIND[signup.kind]));
  if (isOrg && signup.organizationType) {
    tags.append(
      el("span", { className: "tag" }, ORG_TYPE[signup.organizationType] ?? ""),
    );
  }
  if (isOrg && signup.category) {
    tags.append(
      el(
        "span",
        { className: "tag" },
        signup.categoryOther || (CATEGORY[signup.category] ?? ""),
      ),
    );
  }
  if (signup.source) {
    tags.append(el("span", { className: "tag" }, `From: ${signup.source}`));
  }
  if (isOrg && signup.address) {
    const hasPin = signup.latitude !== null && signup.longitude !== null;
    tags.append(
      !hasPin
        ? el("span", { className: "tag is-pending" }, "No pin yet")
        : !signup.showOnMap
          ? el("span", { className: "tag" }, "Hidden from map")
          : signup.hiddenAt
            ? el("span", { className: "tag" }, "Off the map while hidden")
            : signup.approvedAt
              ? el(
                  "span",
                  { className: "tag is-approved" },
                  signup.isTest ? "On the map for testers" : "On the map",
                )
              : el("span", { className: "tag" }, "Pin ready"),
    );
  }
  if (signup.hiddenAt) {
    tags.append(el("span", { className: "tag is-hidden" }, "Hidden"));
  }
  if (signup.isTest) {
    tags.append(el("span", { className: "tag is-pending" }, "Test business"));
  }
  if (isOrg) {
    tags.append(
      signup.approvedAt
        ? el("span", { className: "tag is-approved" }, "Approved")
        : el("span", { className: "tag is-pending" }, "Waiting for approval"),
    );
  }

  const contact = [signup.email, signup.phone, signup.postalCode]
    .filter(Boolean)
    .join(" · ");
  const main = el(
    "div",
    { className: "row-main" },
    el("strong", {}, signup.organizationName ?? signup.name ?? signup.email),
    el(
      "span",
      {},
      isOrg && signup.name ? `${signup.name} · ${contact}` : contact,
    ),
    isOrg && signup.applicantEmail
      ? el(
          "span",
          {},
          signup.approvedAt
            ? `Sent from the app by ${signup.applicantEmail}, who manages the wall.`
            : `Sent from the app by ${signup.applicantEmail}. Approving lets this account manage the wall.`,
        )
      : null,
    isOrg && signup.address
      ? el(
          "span",
          {},
          `${signup.address}, ${signup.city}, ${signup.state} ${signup.postalCode ?? ""}`,
        )
      : "",
    signup.description ? el("span", {}, signup.description) : "",
    signup.website ? el("span", {}, signup.website) : "",
    signup.hours ? el("span", {}, `Hours: ${signup.hours}`) : "",
    el("span", {}, `Signed up ${dateText(signup.createdAt)}`),
    tags,
  );

  const row = el("li", { className: "row" }, logo, main);
  if (isOrg) {
    const approved = Boolean(signup.approvedAt);
    const button = el(
      "button",
      {
        type: "button",
        className: approved ? "btn btn-outline" : "btn btn-navy",
      },
      approved ? "Remove approval" : "Approve",
    );
    button.addEventListener("click", async () => {
      button.disabled = true;
      const action = approved ? "unapprove" : "approve";
      const result = await api(`/signups/${signup.id}/${action}`, {
        method: "POST",
      });
      if (result.ok) {
        const name = signup.organizationName ?? "The organization";
        // Whether the business was sent a code to set up its sign-in.
        const invited = result.data?.invited;
        const sign = !invited
          ? ""
          : invited.emailed
            ? ` We emailed ${invited.email} a code to set up their sign-in.`
            : ` We could not email ${invited.email} a sign-in code. Open "Who manages the wall" to make one to pass on.`;
        notify(
          approved
            ? `${name} is no longer approved. Its logo is off the home page.`
            : `${name} is approved.${sign}`,
        );
        await loadSignups();
      } else {
        button.disabled = false;
        notify("That did not save. Try again.", true);
      }
    });
    row.append(button);
    if (signup.address) row.append(...mapControls(signup));
    row.append(managerControls(signup));
    const menu = el(
      "button",
      { type: "button", className: "btn btn-outline" },
      "Menu",
    );
    menu.addEventListener("click", () => showMenu(signup));
    row.append(menu);
    const money = el(
      "button",
      { type: "button", className: "btn btn-outline" },
      "Gifts and money",
    );
    money.addEventListener("click", () => showMoney(signup));
    row.append(money);
    if (signup.hasLogo) {
      row.append(
        logoChooser(
          signup,
          el(
            "button",
            { type: "button", className: "btn btn-outline" },
            "Replace logo",
          ),
        ),
      );
      const remove = el(
        "button",
        { type: "button", className: "btn btn-outline" },
        "Remove logo",
      );
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        const result = await api(`/signups/${signup.id}/logo`, {
          method: "DELETE",
        });
        if (result.ok) {
          notify(
            "The logo is removed. The business can add another in the app.",
          );
          await loadSignups();
        } else {
          remove.disabled = false;
          notify("That did not save. Try again.", true);
        }
      });
      row.append(remove);
    }
  }
  const who = signup.organizationName ?? signup.name ?? signup.email;
  row.append(
    deleteButton(
      "Delete sign-up",
      isOrg
        ? `Delete ${who}? Its logo and map pin go too. This cannot be undone.`
        : `Delete the sign-up from ${who}? This cannot be undone.`,
      async () => {
        const result = await api(`/signups/${signup.id}`, { method: "DELETE" });
        if (result.status === 409) {
          notify(
            `${who} cannot be deleted yet: items a giver paid for are still waiting on its wall. Hide it instead.`,
            true,
          );
          await loadSignups();
          return true;
        }
        if (!result.ok) return false;
        notify(`The sign-up from ${who} is deleted.`);
        await loadSignups();
        return true;
      },
      [
        hideButton(
          Boolean(signup.hiddenAt),
          `/signups/${signup.id}`,
          {
            hidden: isOrg
              ? `${who} is hidden. It is off the home page and the map, and listed under Hidden.`
              : `The sign-up from ${who} is hidden. It is listed under Hidden.`,
            shown: `${who} is back in the list.`,
          },
          loadSignups,
        ),
        ...(isOrg
          ? [
              markButton(
                Boolean(signup.isTest),
                `/signups/${signup.id}/test`,
                { on: "Mark as a test", off: "No longer a test" },
                {
                  on: `${who} is a test business. Only testers see it, and it is kept out of the feed, the city lists and invitations.`,
                  off: `${who} is no longer a test business. Once approved, everyone sees it.`,
                },
                loadSignups,
              ),
            ]
          : []),
      ],
    ),
  );
  return row;
}

function renderSignups() {
  // Hidden sign-ups are put away: they show under "Hidden" and nowhere else.
  const wantHidden = filter === "hidden";
  const shown = signups.filter(
    (s) => Boolean(s.hiddenAt) === wantHidden && FILTERS[filter](s),
  );
  const total = signups.filter((s) => !s.hiddenAt).length;
  $("signups-count").textContent =
    shown.length === 0
      ? wantHidden
        ? "Nothing is hidden."
        : "Nothing here yet."
      : wantHidden
        ? `${shown.length} hidden.`
        : `Showing ${shown.length} of ${total}.`;
  $("signups").replaceChildren(...shown.map(signupRow));
}

// ---- App accounts

const SIGN_IN = {
  apple: "Apple",
  google: "Google",
  password: "Email and password",
};

let people = [];
let peopleFilter = "active";

for (const button of $("people-filters").querySelectorAll("button")) {
  button.addEventListener("click", () => {
    peopleFilter = button.dataset.people;
    for (const other of $("people-filters").querySelectorAll("button")) {
      other.setAttribute("aria-pressed", String(other === button));
    }
    renderPeople();
  });
}

// ---- Gifts of money, by the city the giver chose

const giftDollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const areaName = (area) => area ?? "Anywhere";
let giftsData = { areas: [], gifts: [], extraCents: 0, extraCount: 0 };
// undefined shows every city; null is "Anywhere"; otherwise a city's name.
let giftsArea;
// "open" is still to apply, "applied" is done, "all" is both.
let giftsShow = "open";

async function loadGifts() {
  const result = await api("/gifts");
  if (!result.ok) return;
  giftsData = result.data;
  if (
    giftsArea !== undefined &&
    !giftsData.areas.some((one) => one.area === giftsArea)
  ) {
    giftsArea = undefined;
  }
  renderGifts();
}

const UNIT_TEXT = {
  waiting: "Waiting on the wall",
  held: "On someone's ticket",
  handed: "Handed over",
  void: "Taken off the wall",
};

function moneyTile(label, value, note) {
  return el(
    "div",
    {},
    el("dt", {}, label),
    el("dd", {}, value),
    el("span", { className: "note" }, note),
  );
}

// One line for one covered item: where it is, and whether the business has
// been paid for it. It never says who received it.
function unitLine(unit, giftStatus) {
  const parts = [`${giftDollars(unit.cents)}: ${UNIT_TEXT[unit.status]}`];
  if (unit.handedAt) parts[0] += ` ${dateText(unit.handedAt)}`;
  if (unit.paidCents !== null) {
    parts.push(
      `paid to the business ${giftDollars(unit.paidCents)}${unit.paidAt ? ` ${dateText(unit.paidAt)}` : ""}`,
    );
    if (unit.transferId) parts.push(`Stripe transfer ${unit.transferId}`);
  } else if (unit.status === "handed") {
    parts.push(
      giftStatus === "refunded"
        ? "not paid, the gift was refunded"
        : "still owed to the business",
    );
  }
  return el("li", {}, parts.join(", "));
}

$("money-close").addEventListener("click", () => $("money-box").close());

// ---- A business's menu, set up for it by an admin ----
let menuFor = null;
$("menu-close").addEventListener("click", () => $("menu-box").close());

const menuSay = (text, isError = false) => {
  $("menu-note").textContent = text;
  $("menu-note").classList.toggle("form-error", isError);
};
const menuProblem = (status, data) =>
  status === 413
    ? `That ${data.kind === "video" ? "video" : "photo"} is too big. The most is ${Math.round(data.maxBytes / 1024 / 1024)} MB.`
    : status === 415
      ? "It must be a JPEG, PNG or WebP photo, or an MP4 or MOV video."
      : status === 503
        ? "Photos and videos cannot be stored just now."
        : status === 409
          ? "The business has saved this item, so it is theirs to change now."
          : status === 422
            ? `This business already has the most items a wall can hold${data.max ? ` (${data.max})` : ""}.`
            : "That did not save. Try again.";

// Sends an item's photo or video. Answers true when it is kept.
async function sendItemMedia(itemId, file) {
  const response = await fetch(`/admin/api/items/${itemId}/media`, {
    method: "PUT",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
    credentials: "same-origin",
  }).catch(() => null);
  if (response?.status === 401) {
    showGate();
    return false;
  }
  if (response?.ok) return true;
  const data = (await response?.json().catch(() => ({}))) ?? {};
  menuSay(menuProblem(response?.status, data), true);
  return false;
}

function menuPicture(item) {
  if (!item.media) {
    return el("div", { className: "row-logo is-empty" }, "No picture");
  }
  if (item.media.kind === "video") {
    const video = el("video", {
      className: "row-logo",
      src: item.media.url,
      muted: true,
      loop: true,
      playsInline: true,
      preload: "metadata",
    });
    video.setAttribute("aria-label", `Video of ${item.name}`);
    video.addEventListener("mouseenter", () => video.play().catch(() => {}));
    video.addEventListener("mouseleave", () => video.pause());
    return video;
  }
  return el("img", {
    className: "row-logo",
    src: item.media.url,
    alt: `Photo of ${item.name}`,
    loading: "lazy",
  });
}

function menuRow(item) {
  const main = el("div", { className: "row-main" });
  const row = el("li", { className: "row" }, menuPicture(item), main);
  if (!item.pricePending) {
    main.append(
      el("strong", {}, item.name),
      el(
        "p",
        { className: "note" },
        `${item.priceCents ? giftDollars(item.priceCents) : "Free"}. The business's own item${item.active ? "" : ", paused"}.`,
      ),
    );
    return row;
  }
  const name = el("input", { type: "text", maxLength: 60, value: item.name });
  name.setAttribute("aria-label", "What it is");
  const words = el("input", {
    type: "text",
    maxLength: 140,
    value: item.description ?? "",
    placeholder: "A few words about it",
  });
  words.setAttribute("aria-label", `A few words about ${item.name}`);
  const button = (label) =>
    el("button", { type: "button", className: "btn btn-outline" }, label);
  const save = button("Save");
  save.addEventListener("click", async () => {
    if (!name.value.trim()) return menuSay("Give the item a name.", true);
    save.disabled = true;
    const result = await api(`/items/${item.id}`, {
      method: "PUT",
      body: {
        name: name.value.trim(),
        description: words.value.trim() || undefined,
      },
    });
    save.disabled = false;
    if (!result.ok)
      return menuSay(menuProblem(result.status, result.data), true);
    menuSay("Saved.");
    await loadMenu();
  });
  const file = el("input", {
    type: "file",
    accept: "image/jpeg,image/png,image/webp,video/mp4,video/quicktime",
    hidden: true,
  });
  const pick = button(
    item.media ? "Change the photo or video" : "Add a photo or video",
  );
  pick.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    file.value = "";
    if (!chosen) return;
    pick.disabled = true;
    menuSay("Sending…");
    const kept = await sendItemMedia(item.id, chosen);
    pick.disabled = false;
    if (kept) {
      menuSay("Saved.");
      await loadMenu();
    }
  });
  const remove = button("Remove");
  remove.addEventListener("click", async () => {
    if (!confirm(`Remove ${item.name}? Its picture goes too.`)) return;
    remove.disabled = true;
    const result = await api(`/items/${item.id}`, { method: "DELETE" });
    remove.disabled = false;
    if (!result.ok)
      return menuSay(menuProblem(result.status, result.data), true);
    menuSay("Removed.");
    await loadMenu();
  });
  main.append(
    el(
      "span",
      { className: "tag" },
      `Waiting for the business to set a price. ${item.interested === 1 ? "1 person has" : `${item.interested} people have`} asked to cover it`,
    ),
    el("div", { className: "field" }, name),
    el("div", { className: "field" }, words),
    el("div", { className: "row-actions" }, save, pick, file, remove),
  );
  return row;
}

async function loadMenu() {
  if (!menuFor) return;
  const result = await api(`/signups/${menuFor.id}/items`);
  if (!result.ok) {
    return menuSay("That did not load. Close this and try again.", true);
  }
  const { items } = result.data;
  $("menu-items").replaceChildren(
    ...(items.length
      ? items.map(menuRow)
      : [el("li", { className: "note" }, "Nothing on this menu yet.")]),
  );
}

async function showMenu(signup) {
  menuFor = signup;
  $("menu-title").textContent =
    `Menu: ${signup.organizationName ?? "this business"}`;
  $("menu-items").replaceChildren();
  $("menu-add").reset();
  menuSay("");
  $("menu-box").showModal();
  await loadMenu();
}

$("menu-add").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!menuFor) return;
  const name = $("menu-name").value.trim();
  if (!name) return menuSay("Give the item a name.", true);
  const file = $("menu-file").files[0];
  const go = $("menu-add-go");
  go.disabled = true;
  menuSay(file ? "Adding and sending the picture…" : "Adding…");
  const result = await api(`/signups/${menuFor.id}/items`, {
    body: { name, description: $("menu-words").value.trim() || undefined },
  });
  if (!result.ok) {
    go.disabled = false;
    return menuSay(menuProblem(result.status, result.data), true);
  }
  // The item is kept even when its picture is refused, so say which happened.
  const kept = file ? await sendItemMedia(result.data.id, file) : true;
  go.disabled = false;
  $("menu-add").reset();
  if (kept) menuSay(`Added ${name}.`);
  else {
    $("menu-note").textContent =
      `Added ${name}, without its picture. ${$("menu-note").textContent}`;
  }
  await loadMenu();
  $("menu-name").focus();
});

// A business's gifts, balance, history and its city's gifts, in a pop-up.
async function showMoney(signup) {
  const box = $("money-box");
  $("money-title").textContent = signup.organizationName ?? "This business";
  $("money-lead").textContent = "Loading.";
  for (const id of ["money-totals", "money-city", "money-gifts"]) {
    $(id).replaceChildren();
  }
  $("money-count").textContent = "";
  box.showModal();
  const result = await api(`/signups/${signup.id}/money`);
  if (!result.ok) {
    $("money-lead").textContent =
      "That did not load. Close this and try again.";
    return;
  }
  const { business, totals, city, gifts } = result.data;
  const items = (count) => (count === 1 ? "1 item" : `${count} items`);
  $("money-lead").textContent = `${business.area ?? "No city on file"}. ${
    business.payouts === "ready"
      ? "Its bank account is connected, so it is paid as items are handed over."
      : business.payouts === "started"
        ? "It started connecting a bank account and has not finished, so nothing can be paid to it yet."
        : "It has not connected a bank account, so nothing can be paid to it yet."
  } Amounts leave out the extra and the processing fee, which are not passed on.`;
  $("money-totals").replaceChildren(
    moneyTile(
      "Covered by givers",
      giftDollars(totals.givenCents),
      `${totals.gifts === 1 ? "1 paid gift" : `${totals.gifts} paid gifts`}${totals.refundedCents > 0 ? `, and ${giftDollars(totals.refundedCents)} refunded` : ""}`,
    ),
    moneyTile(
      "Paid to the business",
      giftDollars(totals.paidCents),
      "For items it has handed over.",
    ),
    moneyTile(
      "Owed to the business",
      giftDollars(totals.owedCents),
      "Handed over and not paid yet. Paid at its next hand-over, or when it opens its Money screen.",
    ),
    moneyTile(
      "Still on the wall",
      giftDollars(totals.waitingCents),
      `${items(totals.waiting)} not handed over yet; ${items(totals.handed)} handed over so far. Held by Coverdit until then.`,
    ),
  );
  $("money-city").replaceChildren(
    city
      ? moneyTile(
          `Gifts of money for ${city.area}`,
          giftDollars(city.giftCents - city.appliedCents),
          `Still to apply, of ${giftDollars(city.giftCents)} given in ${city.count === 1 ? "1 gift" : `${city.count} gifts`}. These are for people in the city, not for this business; apply them on the Gifts tab.`,
        )
      : moneyTile(
          "Gifts of money for its city",
          giftDollars(0),
          "This business has no city on file.",
        ),
  );
  $("money-count").textContent =
    gifts.length === 0
      ? "No gift has covered an item here yet."
      : `${gifts.length === 1 ? "1 gift" : `${gifts.length} gifts`}, newest first. Open one to see each item.`;
  $("money-gifts").replaceChildren(
    ...gifts.map((gift) => {
      const handed = gift.units.filter((one) => one.status === "handed").length;
      const paid = gift.units.reduce(
        (sum, one) => sum + (one.paidCents ?? 0),
        0,
      );
      const giver =
        [gift.giverName, gift.giverEmail].filter(Boolean).join(", ") ||
        "Account since deleted";
      return el(
        "li",
        { className: "row" },
        el(
          "div",
          { className: "row-main" },
          el(
            "strong",
            {},
            `${giftDollars(gift.giftCents)}: ${gift.quantity} × ${gift.item}`,
          ),
          el("span", {}, `${giver} · ${dateText(gift.paidAt)}`),
          el(
            "span",
            {},
            gift.status === "refunded"
              ? "Refunded."
              : `${handed} of ${gift.units.length} handed over, ${giftDollars(paid)} paid to the business.`,
          ),
          el(
            "details",
            {},
            el("summary", {}, "Details"),
            el(
              "span",
              {},
              `Gift ${giftDollars(gift.giftCents)}, extra ${giftDollars(gift.tipCents)}, processing fee ${giftDollars(gift.feeCents)}; the giver paid ${giftDollars(gift.giftCents + gift.tipCents + gift.feeCents)}.${gift.paymentId ? ` Stripe payment ${gift.paymentId}.` : ""}`,
            ),
            el(
              "ul",
              { className: "money-units" },
              ...(gift.units.length
                ? gift.units.map((unit) => unitLine(unit, gift.status))
                : [el("li", {}, "Its items are no longer on the wall.")]),
            ),
          ),
        ),
        el(
          "span",
          {
            className: `tag ${gift.status === "refunded" ? "is-hidden" : "is-approved"}`,
          },
          gift.status === "refunded" ? "Refunded" : "Paid",
        ),
      );
    }),
  );
}

// Coverdit's own pop-up in place of the browser's confirm(). Resolves true
// when the admin says yes.
function ask(title, lead, yes) {
  const box = $("ask-box");
  $("ask-title").textContent = title;
  $("ask-lead").textContent = lead;
  $("ask-yes").textContent = yes;
  return new Promise((resolve) => {
    const done = (answer) => {
      $("ask-yes").onclick = null;
      $("ask-no").onclick = null;
      box.onclose = null;
      if (box.open) box.close();
      resolve(answer);
    };
    $("ask-yes").onclick = () => done(true);
    $("ask-no").onclick = () => done(false);
    box.onclose = () => done(false);
    box.showModal();
  });
}

// The form for applying a gift: how much, what it went to, and a note.
// `leftCents` is the most that may be applied; `fill` starts the amount with
// all of it. Only a gift with no city may be kept to help run Coverdit.
// Resolves with what the admin entered, or null when they cancel.
function askApply({ title, lead, leftCents, fill, anywhere }) {
  const box = $("apply-box");
  const error = $("apply-error");
  $("apply-title").textContent = title;
  $("apply-lead").textContent = lead;
  $("apply-amount").value = fill ? (leftCents / 100).toFixed(2) : "";
  $("apply-note").value = "";
  $("apply-purpose").hidden = !anywhere;
  $("apply-city-note").hidden = anywhere;
  document.querySelector(
    'input[name="apply-purpose"][value="person"]',
  ).checked = true;
  error.hidden = true;
  return new Promise((resolve) => {
    const done = (answer) => {
      $("apply-form").onsubmit = null;
      $("apply-cancel").onclick = null;
      box.onclose = null;
      if (box.open) box.close();
      resolve(answer);
    };
    $("apply-form").onsubmit = (event) => {
      event.preventDefault();
      const cents = Math.round(
        Number($("apply-amount").value.replace(/[$,\s]/g, "")) * 100,
      );
      const problem =
        !Number.isFinite(cents) || cents <= 0
          ? "Enter an amount in dollars, such as 12.50."
          : cents > leftCents
            ? `Only ${giftDollars(leftCents)} is still to apply.`
            : "";
      if (problem) {
        error.textContent = problem;
        error.hidden = false;
        $("apply-amount").focus();
        return;
      }
      done({
        cents,
        purpose: anywhere
          ? document.querySelector('input[name="apply-purpose"]:checked').value
          : "person",
        note: $("apply-note").value.trim().slice(0, 200),
      });
    };
    $("apply-cancel").onclick = () => done(null);
    box.onclose = () => done(null);
    box.showModal();
    $("apply-amount").focus();
    $("apply-amount").select();
  });
}

const appliedText = (cents, purpose) =>
  purpose === "coverdit"
    ? `${giftDollars(cents)} marked as kept to help run Coverdit`
    : `${giftDollars(cents)} marked as applied`;

async function applyGift(gift) {
  const left = gift.giftCents - gift.appliedCents;
  const answer = await askApply({
    title: "How much of this gift was used?",
    lead: `${giftDollars(left)} of this ${giftDollars(gift.giftCents)} gift is still to apply. Enter all of it, or a smaller amount to split the gift.`,
    leftCents: left,
    fill: true,
    anywhere: gift.area === null,
  });
  if (!answer) return;
  const result = await api(`/gifts/${gift.id}/apply`, { body: answer });
  notify(
    result.ok
      ? `${appliedText(answer.cents, answer.purpose)}.`
      : "That did not save. The gift may already be applied, or refunded.",
    !result.ok,
  );
  loadGifts();
}

// One amount from a whole city's gifts, drawn from the oldest gift first.
async function applyArea(one) {
  const left = one.giftCents - one.appliedCents;
  const answer = await askApply({
    title:
      one.area === null
        ? "How much was used from the gifts with no city?"
        : `How much was used from the ${one.area} gifts?`,
    lead: `${giftDollars(left)} is still to apply. It is taken from the oldest gift first.`,
    leftCents: left,
    fill: false,
    anywhere: one.area === null,
  });
  if (!answer) return;
  const result = await api("/gifts/apply", {
    body: { area: one.area, ...answer },
  });
  notify(
    result.ok
      ? `${appliedText(answer.cents, answer.purpose)}, from ${result.data.gifts === 1 ? "1 gift" : `${result.data.gifts} gifts`}.`
      : "That did not save. There may be less left than the page showed.",
    !result.ok,
  );
  loadGifts();
}

// The businesses gifts can be used at, with their priced items. Read once.
let giftPlaces = null;
async function loadGiftPlaces() {
  if (giftPlaces) return giftPlaces;
  const result = await api("/gifts/places");
  giftPlaces = result.ok ? result.data.places : null;
  return giftPlaces ?? [];
}

const fillSelect = (select, options) => {
  select.replaceChildren(
    ...options.map(([value, label]) => el("option", { value }, label)),
  );
  brandSelect(select);
};

// The drop-downs' own look is shared with the business page: see /pick.js.
const brandSelect = window.coverditPick;
const focusPick = (select) =>
  select.nextElementSibling?.querySelector(".pick-button")?.focus();

// Puts items on a business's wall, paid for from one tile's gifts.
async function coverAtBusiness(one) {
  const left = one.giftCents - one.appliedCents;
  const places = (await loadGiftPlaces()).filter(
    (place) =>
      one.area === null ||
      (place.area ?? "").toLowerCase() === one.area.toLowerCase(),
  );
  if (places.length === 0) {
    notify(
      one.area === null
        ? "No approved business has a priced item yet."
        : `No approved business in ${one.area} has a priced item yet.`,
      true,
    );
    return;
  }
  const box = $("cover-box");
  const error = $("cover-error");
  error.hidden = true;
  $("cover-lead").textContent =
    `${giftDollars(left)} is still to apply from ${one.area === null ? "the gifts with no city" : `the ${one.area} gifts`}. It is taken from the oldest gift first.`;
  $("cover-quantity").value = "1";
  fillSelect(
    $("cover-place"),
    places.map((place) => [
      place.id,
      place.area ? `${place.name} (${place.area})` : place.name,
    ]),
  );
  const placeNow = () =>
    places.find((place) => place.id === $("cover-place").value) ?? places[0];
  const itemNow = () =>
    placeNow().items.find((item) => item.id === $("cover-item").value) ??
    placeNow().items[0];
  const quantityNow = () => Number($("cover-quantity").value.trim());
  const total = () => {
    const quantity = quantityNow();
    const cents = itemNow().priceCents * quantity;
    $("cover-total").textContent =
      Number.isInteger(quantity) && quantity > 0
        ? `${quantity} × ${itemNow().name} comes to ${giftDollars(cents)}.`
        : "";
    return cents;
  };
  const items = () => {
    fillSelect(
      $("cover-item"),
      placeNow().items.map((item) => [
        item.id,
        `${item.name}, ${giftDollars(item.priceCents)} each`,
      ]),
    );
    total();
  };
  items();
  const changed = (then) => () => {
    error.hidden = true;
    then();
  };
  $("cover-place").onchange = changed(items);
  $("cover-item").onchange = changed(total);
  $("cover-quantity").oninput = changed(total);
  const answer = await new Promise((resolve) => {
    const done = (value) => {
      $("cover-form").onsubmit = null;
      $("cover-cancel").onclick = null;
      box.onclose = null;
      if (box.open) box.close();
      resolve(value);
    };
    $("cover-form").onsubmit = (event) => {
      event.preventDefault();
      const quantity = quantityNow();
      const problem =
        !Number.isInteger(quantity) || quantity < 1 || quantity > 50
          ? "Enter how many, from 1 to 50."
          : total() > left
            ? `That comes to ${giftDollars(total())}, and only ${giftDollars(left)} is still to apply.`
            : "";
      if (problem) {
        error.textContent = problem;
        error.hidden = false;
        $("cover-quantity").focus();
        return;
      }
      done({ itemId: itemNow().id, quantity, place: placeNow().name });
    };
    $("cover-cancel").onclick = () => done(null);
    box.onclose = () => done(null);
    box.showModal();
    focusPick($("cover-place"));
  });
  if (!answer) return;
  const result = await api("/gifts/apply-business", {
    body: { area: one.area, itemId: answer.itemId, quantity: answer.quantity },
  });
  notify(
    result.ok
      ? `${giftDollars(result.data.cents)} now covers ${answer.quantity === 1 ? "1 item" : `${answer.quantity} items`} on the wall at ${answer.place}.`
      : "That did not save. There may be less left than the page showed, or the item changed.",
    !result.ok,
  );
  loadGifts();
}

// Moves a gift with no city to a city, or back.
async function moveGift(gift) {
  if (gift.area !== null) {
    const sure = await ask(
      "Move this gift back to no city?",
      "It will count with the gifts that can help anyone, anywhere.",
      "Move it back",
    );
    if (!sure) return;
    const result = await api(`/gifts/${gift.id}/city`, {
      method: "PUT",
      body: { area: null },
    });
    notify(result.ok ? "Moved back." : "That did not work.", !result.ok);
    loadGifts();
    return;
  }
  const cities = [
    ...new Set(
      (await loadGiftPlaces())
        .map((place) => place.area)
        .filter((area) => area),
    ),
  ].sort();
  if (cities.length === 0) {
    notify("No approved business has a city and a priced item yet.", true);
    return;
  }
  const box = $("city-box");
  fillSelect(
    $("city-choice"),
    cities.map((area) => [area, area]),
  );
  const area = await new Promise((resolve) => {
    const done = (value) => {
      $("city-form").onsubmit = null;
      $("city-cancel").onclick = null;
      box.onclose = null;
      if (box.open) box.close();
      resolve(value);
    };
    $("city-form").onsubmit = (event) => {
      event.preventDefault();
      done($("city-choice").value);
    };
    $("city-cancel").onclick = () => done(null);
    box.onclose = () => done(null);
    box.showModal();
    focusPick($("city-choice"));
  });
  if (!area) return;
  // The list names a city as "City, ST".
  const cut = area.lastIndexOf(", ");
  const result = await api(`/gifts/${gift.id}/city`, {
    method: "PUT",
    body: { area: { city: area.slice(0, cut), state: area.slice(cut + 2) } },
  });
  notify(
    result.ok ? `Moved to the ${area} gifts.` : "That did not work.",
    !result.ok,
  );
  loadGifts();
}

async function unapplyGift(gift, use) {
  const sure = await ask(
    "Take this amount back?",
    use.purpose === "business"
      ? "The items it covered come off the business's wall, and the money counts as still to apply again. This cannot be done once one of them is claimed."
      : `${giftDollars(use.cents)} of this gift will count as still to apply again.`,
    "Take it back",
  );
  if (!sure) return;
  const result = await api(`/gifts/${gift.id}/apply/${use.id}`, {
    method: "DELETE",
  });
  notify(
    result.ok
      ? "Taken back."
      : result.data?.error === "in_use"
        ? "One of those items is already claimed or handed over, so it cannot be taken back."
        : "That did not work. Try again.",
    !result.ok,
  );
  loadGifts();
}

function renderGifts() {
  const { areas, gifts } = giftsData;
  const kept = areas.reduce((sum, one) => sum + one.coverditCents, 0);
  $("gifts-extras").replaceChildren(
    el(
      "div",
      {},
      el("dt", {}, "Extras to help run Coverdit"),
      el("dd", {}, giftDollars(giftsData.extraCents ?? 0)),
      el(
        "span",
        { className: "note" },
        `Added on top by givers, on ${giftsData.extraCount === 1 ? "1 gift" : `${giftsData.extraCount ?? 0} gifts`} of any kind. Coverdit's already; nothing to apply.`,
      ),
    ),
    el(
      "div",
      {},
      el("dt", {}, "Gifts kept to help run Coverdit"),
      el("dd", {}, giftDollars(kept)),
      el(
        "span",
        { className: "note" },
        "From gifts with no city that an admin marked as kept.",
      ),
    ),
  );
  $("gifts-areas").replaceChildren(
    ...areas.map((one) => {
      const tile = el(
        "div",
        {},
        el("dt", {}, `${areaName(one.area)}, still to apply`),
        el("dd", {}, giftDollars(one.giftCents - one.appliedCents)),
        el(
          "span",
          { className: "note" },
          `${giftDollars(one.giftCents)} given in ${one.count === 1 ? "1 gift" : `${one.count} gifts`}, ${giftDollars(one.appliedCents)} applied${one.coverditCents > 0 ? ` (${giftDollars(one.coverditCents)} of it kept to help run Coverdit)` : ""}`,
        ),
      );
      if (one.giftCents > one.appliedCents) {
        const apply = el(
          "button",
          { type: "button", className: "btn btn-outline" },
          "Apply from here",
        );
        apply.addEventListener("click", () => applyArea(one));
        const cover = el(
          "button",
          { type: "button", className: "btn btn-outline" },
          "Cover items at a business",
        );
        cover.addEventListener("click", () => coverAtBusiness(one));
        tile.append(apply, cover);
      }
      return tile;
    }),
  );
  const chip = (label, on, press) => {
    const button = el("button", { type: "button" }, label);
    button.setAttribute("aria-pressed", String(on));
    button.addEventListener("click", () => {
      press();
      renderGifts();
    });
    return button;
  };
  $("gifts-filters").replaceChildren(
    ...[
      ["To apply", "open"],
      ["Applied", "applied"],
      ["All", "all"],
    ].map(([label, value]) =>
      chip(label, giftsShow === value, () => {
        giftsShow = value;
      }),
    ),
    ...(areas.length > 1
      ? [
          el("span", { className: "note" }, "in"),
          chip("Every city", giftsArea === undefined, () => {
            giftsArea = undefined;
          }),
          ...areas.map((one) =>
            chip(areaName(one.area), giftsArea === one.area, () => {
              giftsArea = one.area;
            }),
          ),
        ]
      : []),
  );
  // A gift that is partly applied is in both "To apply" and "Applied".
  const shown = gifts.filter(
    (gift) =>
      (giftsArea === undefined || gift.area === giftsArea) &&
      (giftsShow === "all" ||
        (giftsShow === "applied"
          ? gift.appliedCents > 0
          : gift.appliedCents < gift.giftCents && gift.status === "paid")),
  );
  $("gifts-count").textContent = gifts.length
    ? `${shown.length === 1 ? "1 gift" : `${shown.length} gifts`}, newest first.${gifts.length >= 500 ? " Only the latest 500 are listed; the totals above count them all." : ""}`
    : "No gifts of money yet. When someone gives an amount that is not tied to a business, it shows here.";
  $("gifts").replaceChildren(
    ...shown.map((gift) => {
      const left = gift.giftCents - gift.appliedCents;
      const tags = el(
        "div",
        { className: "tags" },
        el("span", { className: "tag" }, areaName(gift.area)),
      );
      if (gift.status === "refunded") {
        tags.append(el("span", { className: "tag is-hidden" }, "Refunded"));
      }
      if (gift.appliedCents > 0) {
        tags.append(
          el(
            "span",
            { className: "tag is-approved" },
            left > 0 ? "Partly applied" : "Applied",
          ),
        );
      }
      const uses = el("ul", { className: "gift-uses" });
      for (const use of gift.applications) {
        const undo = el(
          "button",
          { type: "button", className: "link-button" },
          "Undo",
        );
        undo.addEventListener("click", () => unapplyGift(gift, use));
        uses.append(
          el(
            "li",
            {},
            `${giftDollars(use.cents)} ${use.purpose === "coverdit" ? "kept to help run Coverdit" : use.purpose === "business" ? "covered items at a business" : "applied"} ${dateText(use.appliedAt)} by ${use.appliedBy}${use.note ? `: ${use.note}` : ""} `,
            undo,
          ),
        );
      }
      const actions = el("div", { className: "row-actions" });
      if (gift.status === "paid" && left > 0) {
        const apply = el(
          "button",
          { type: "button", className: "btn btn-navy" },
          gift.appliedCents > 0 ? "Apply more" : "Apply",
        );
        apply.addEventListener("click", () => applyGift(gift));
        actions.append(apply);
      }
      // Only a gift nobody chose a city for, and none of which is applied.
      if (
        gift.status === "paid" &&
        gift.appliedCents === 0 &&
        (gift.area === null || gift.cityAssigned)
      ) {
        const move = el(
          "button",
          { type: "button", className: "btn btn-outline" },
          gift.area === null ? "Use in a city" : "Move back to no city",
        );
        move.addEventListener("click", () => moveGift(gift));
        actions.append(move);
      }
      return el(
        "li",
        { className: "row" },
        el(
          "div",
          { className: "row-main" },
          el("strong", {}, giftDollars(gift.giftCents)),
          gift.appliedCents > 0 && left > 0
            ? el(
                "span",
                {},
                `${giftDollars(gift.appliedCents)} applied, ${giftDollars(left)} still to apply`,
              )
            : "",
          el(
            "span",
            {},
            gift.giverEmail
              ? `${gift.giverName ? `${gift.giverName}, ` : ""}${gift.giverEmail}`
              : "From an account that was deleted",
          ),
          el("span", {}, `Given ${dateText(gift.paidAt)}`),
          gift.applications.length ? uses : "",
          tags,
        ),
        actions.childElementCount ? actions : "",
      );
    }),
  );
}

async function loadPeople() {
  const result = await api("/users");
  if (!result.ok) return;
  people = result.data.users;
  renderPeople();
}

function personRow(person) {
  const tags = el("div", { className: "tags" });
  if (person.hiddenAt) {
    tags.append(el("span", { className: "tag is-hidden" }, "Hidden"));
  }
  if (person.isTester) {
    tags.append(el("span", { className: "tag is-pending" }, "Tester"));
  }
  for (const way of person.signInWith) {
    tags.append(el("span", { className: "tag" }, SIGN_IN[way] ?? way));
  }
  if (person.gifts > 0) {
    tags.append(
      el(
        "span",
        { className: "tag is-approved" },
        person.gifts === 1 ? "1 gift" : `${person.gifts} gifts`,
      ),
    );
  }
  return el(
    "li",
    { className: "row" },
    el(
      "div",
      { className: "row-main" },
      el("strong", {}, person.name ?? person.email),
      person.name ? el("span", {}, person.email) : "",
      el("span", {}, `Joined ${dateText(person.createdAt)}`),
      tags,
      person.handle ? handleControls(person) : null,
      person.avatar ? avatarControls(person) : null,
    ),
    deleteButton(
      "Delete account",
      person.gifts > 0
        ? `Delete ${person.email}? Their gifts stay in the records with no name. This cannot be undone.`
        : `Delete ${person.email}? This cannot be undone.`,
      async () => {
        const result = await api(`/users/${person.id}`, { method: "DELETE" });
        if (!result.ok) return false;
        notify(`${person.email} is deleted. That email can sign up again.`);
        await loadPeople();
        return true;
      },
      [
        hideButton(
          Boolean(person.hiddenAt),
          `/users/${person.id}`,
          {
            hidden: `${person.email} is hidden. They are signed out and cannot sign in.`,
            shown: `${person.email} is back and can sign in again.`,
          },
          loadPeople,
        ),
        markButton(
          Boolean(person.isTester),
          `/users/${person.id}/tester`,
          { on: "Make a tester", off: "Stop being a tester" },
          {
            on: `${person.email} is a tester and also sees test businesses.`,
            off: `${person.email} is no longer a tester.`,
          },
          loadPeople,
        ),
      ],
    ),
  );
}

// A person's public name, and the way to take it away.
function handleControls(person) {
  const remove = el(
    "button",
    { type: "button", className: "link-button" },
    "Remove public name",
  );
  remove.addEventListener("click", async () => {
    const sure = await ask(
      "Remove this public name?",
      `${person.email} goes back to first name and last initial. They can choose another.`,
      "Remove it",
    );
    if (!sure) return;
    const result = await api(`/users/${person.id}/handle`, {
      method: "DELETE",
    });
    notify(
      result.ok
        ? "The public name is removed."
        : "That did not work. Try again.",
      !result.ok,
    );
    loadPeople();
  });
  return el("span", {}, `Public name: ${person.handle} · `, remove);
}

// A person's picture, to look at, and the way to take it down.
function avatarControls(person) {
  const remove = el(
    "button",
    { type: "button", className: "link-button" },
    "Remove picture",
  );
  remove.addEventListener("click", async () => {
    const sure = await ask(
      "Remove this picture?",
      `${person.email} goes back to initials. They can add another.`,
      "Remove it",
    );
    if (!sure) return;
    const result = await api(`/users/${person.id}/avatar`, {
      method: "DELETE",
    });
    notify(
      result.ok ? "The picture is removed." : "That did not work. Try again.",
      !result.ok,
    );
    loadPeople();
  });
  return el(
    "span",
    {},
    el(
      "a",
      { href: person.avatar.url, target: "_blank", rel: "noopener" },
      person.avatar.kind === "video" ? "See their video" : "See their picture",
    ),
    " · ",
    remove,
  );
}

function renderPeople() {
  const wantHidden = peopleFilter === "hidden";
  const shown = people.filter((p) => Boolean(p.hiddenAt) === wantHidden);
  $("people-count").textContent =
    shown.length === 0
      ? wantHidden
        ? "No account is hidden."
        : "Nobody has made an account in the app yet."
      : shown.length === 1
        ? wantHidden
          ? "1 hidden account."
          : "1 account."
        : wantHidden
          ? `${shown.length} hidden accounts.`
          : `${shown.length} accounts.`;
  $("people").replaceChildren(...shown.map(personRow));
}

// ---- Website settings

// Shows the saved time even if it is not one of the choices offered.
function setListCache(seconds) {
  const select = $("list-cache");
  const value = String(seconds);
  if (![...select.options].some((option) => option.value === value)) {
    select.append(
      el("option", { value, textContent: `Within ${value} seconds` }),
    );
  }
  select.value = value;
}

async function loadSite() {
  loadBrandLogo();
  const result = await api("/settings");
  if (!result.ok) return;
  const { trust, contactEmail, about, team, listCacheSeconds } = result.data;
  $("contact-email").value = contactEmail;
  setListCache(listCacheSeconds);
  $("about-text").value = about;
  $("team-intro").value = result.data.teamIntro ?? "";
  $("team-videos").value = result.data.teamVideos ?? "touch";
  $("team-card-width").value = result.data.teamCardWidth ?? "wide";
  $("team-bio-lines").value = result.data.teamBioLines ?? 4;
  for (const [id, value] of [
    ["team-photo-opacity", result.data.teamPhotoOpacity ?? 100],
    ["team-photo-scrim", result.data.teamPhotoScrim ?? 0],
  ]) {
    const slider = $(id);
    const say = () => {
      $(`${id}-now`).textContent = `${slider.value}%`;
    };
    slider.value = value;
    slider.oninput = say;
    say();
  }
  $("team-fields").replaceChildren(...team.map(teamItem));
  syncTeamAdd();
  $("trust-fields").replaceChildren(
    ...trust.map((signal, i) => {
      const toggle = el("input", { type: "checkbox", checked: signal.enabled });
      toggle.dataset.trust = "enabled";
      const title = el("input", {
        type: "text",
        maxLength: 60,
        value: signal.title,
        id: `trust-title-${i}`,
      });
      title.dataset.trust = "title";
      const text = el("input", {
        type: "text",
        maxLength: 200,
        value: signal.text,
        id: `trust-text-${i}`,
      });
      text.dataset.trust = "text";
      return el(
        "div",
        { className: "trust-item" },
        el("label", { className: "switch" }, toggle, "Show on the home page"),
        el(
          "div",
          { className: "field" },
          el("label", { htmlFor: title.id }, "Heading"),
          title,
        ),
        el(
          "div",
          { className: "field" },
          el("label", { htmlFor: text.id }, "One sentence"),
          text,
        ),
      );
    }),
  );
}

const TEAM_MAX = 12;
const TEAM_BIO_MAX = 2000;
let teamCount = 0;

// One person on the Team page: name, role, a few sentences, and a way to remove them.
function teamItem(person = { name: "", role: "", bio: "", media: null }) {
  const n = teamCount++;
  // Their own words, with how much room is left. A blank line starts a new
  // paragraph, and words in square brackets link to the contact email.
  const bioBox = el("textarea", {
    rows: 6,
    maxLength: TEAM_BIO_MAX,
    value: person.bio,
  });
  const bioCount = el("p", { className: "note" });
  const countBio = () => {
    bioCount.textContent = `${bioBox.value.length.toLocaleString()} of ${TEAM_BIO_MAX.toLocaleString()} characters. Leave a blank line to start a new paragraph.`;
    bioBox.style.height = "auto";
    bioBox.style.height = `${Math.min(bioBox.scrollHeight + 2, 480)}px`;
  };
  bioBox.addEventListener("input", countBio);
  queueMicrotask(countBio);
  // Their picture: what is saved with the page is `item.teamMedia`.
  const preview = el("div", { className: "team-media-now" });
  const pictureState = el("span", { className: "note" });
  const choose = el("input", {
    type: "file",
    accept: "image/jpeg,image/png,image/webp,video/mp4,video/quicktime",
    id: `team-media-${n}`,
  });
  const removePicture = el(
    "button",
    { type: "button", className: "link" },
    "Remove the picture",
  );
  const showPicture = (media) => {
    item.teamMedia = media;
    removePicture.hidden = !media;
    choose.value = "";
    if (!media) {
      preview.replaceChildren();
      pictureState.textContent =
        "No picture yet. Their initials are shown in its place.";
      return;
    }
    const src = `/team/media/${media.key}`;
    const video = media.type.startsWith("video/");
    const shown = video
      ? el("video", { src, muted: true, loop: true, playsInline: true })
      : el("img", { src, alt: "" });
    if (video) shown.autoplay = true;
    preview.replaceChildren(shown);
    pictureState.textContent = video
      ? "A video, which loops without sound."
      : "A photo.";
  };
  choose.addEventListener("change", async () => {
    const file = choose.files[0];
    if (!file) return;
    pictureState.textContent = "Uploading…";
    choose.disabled = true;
    const response = await fetch("/admin/api/team-media", {
      method: "POST",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
      credentials: "same-origin",
    }).catch(() => null);
    choose.disabled = false;
    if (response?.status === 401) return showGate();
    const data = (await response?.json().catch(() => ({}))) ?? {};
    if (!response?.ok) {
      showPicture(item.teamMedia);
      return notify(
        response?.status === 413
          ? `That file is too big. The most is ${Math.round(data.maxBytes / 1024 / 1024)} MB.`
          : response?.status === 415
            ? "It must be a JPEG, PNG or WebP photo, or an MP4 or MOV video."
            : response?.status === 503
              ? "Pictures cannot be stored just now."
              : "The picture was not uploaded. Try again.",
        true,
      );
    }
    // Shown from a copy on this computer until the page is saved.
    showPicture(data);
    const local = URL.createObjectURL(file);
    preview.firstElementChild.src = local;
    notify("Picture added. Press Save to put it on the Team page.");
  });
  removePicture.addEventListener("click", () => {
    showPicture(null);
    notify("Picture removed. Press Save to take it off the Team page.");
  });
  const field = (key, label, control) => {
    control.id = `team-${key}-${n}`;
    control.dataset.team = key;
    return el(
      "div",
      { className: "field" },
      el("label", { htmlFor: control.id }, label),
      control,
    );
  };
  const remove = el(
    "button",
    { type: "button", className: "link" },
    "Remove this person",
  );
  const bioField = field("bio", "Their own words", bioBox);
  bioField.append(bioCount);
  const item = el(
    "div",
    { className: "trust-item" },
    field(
      "name",
      "Name",
      el("input", { type: "text", maxLength: 80, value: person.name }),
    ),
    field(
      "role",
      "Role",
      el("input", { type: "text", maxLength: 80, value: person.role }),
    ),
    bioField,
    el(
      "div",
      { className: "field" },
      el(
        "label",
        { htmlFor: choose.id },
        "Photo, or a short video that loops without sound",
      ),
      preview,
      pictureState,
      choose,
      removePicture,
    ),
    remove,
  );
  showPicture(person.media ?? null);
  remove.addEventListener("click", () => {
    item.remove();
    syncTeamAdd();
  });
  return item;
}

function syncTeamAdd() {
  $("team-add").hidden = $("team-fields").children.length >= TEAM_MAX;
}

$("team-add").addEventListener("click", () => {
  const item = teamItem();
  $("team-fields").append(item);
  syncTeamAdd();
  item.querySelector("input").focus();
});

$("site-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = $("site-form").querySelector(".form-error");
  error.hidden = true;
  const body = {
    contactEmail: $("contact-email").value.trim(),
    about: $("about-text").value,
    teamIntro: $("team-intro").value,
    teamVideos: $("team-videos").value,
    teamCardWidth: $("team-card-width").value,
    teamBioLines: Number($("team-bio-lines").value),
    teamPhotoOpacity: Number($("team-photo-opacity").value),
    teamPhotoScrim: Number($("team-photo-scrim").value),
    listCacheSeconds: Number($("list-cache").value),
    // A card left with no name is dropped, so an accidental "Add a person" is harmless.
    team: [...$("team-fields").children]
      .map((item) => ({
        name: item.querySelector("[data-team=name]").value.trim(),
        role: item.querySelector("[data-team=role]").value,
        bio: item.querySelector("[data-team=bio]").value,
        media: item.teamMedia ?? null,
      }))
      .filter((person) => person.name),
    trust: [...$("trust-fields").children].map((item) => ({
      enabled: item.querySelector("[data-trust=enabled]").checked,
      title: item.querySelector("[data-trust=title]").value,
      text: item.querySelector("[data-trust=text]").value,
    })),
  };
  const result = await api("/settings", { method: "PUT", body });
  if (result.ok) {
    notify("Saved. The website picks it up within a minute.");
    return;
  }
  error.textContent =
    result.status === 400
      ? "Check the fields. A trust signal needs a heading and a sentence before it can be shown, and the email must be a real address or empty."
      : "That did not save. Try again.";
  error.hidden = false;
});

// ---- Mobile app settings

const dollars = (cents) => String(cents / 100);
const toCents = (text) => Math.round(Number(text.replace("$", "")) * 100);
const list = (text) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
// An empty box is a mistake here, not a zero. The API refuses null.
const number = (text) => (text.trim() ? Number(text) : null);

// Each field the API can object to, and what to say about it.
const APP_FIELDS = [
  ["outreach.minDaysBetween", "the days between invitations (1 to 365)"],
  ["outreach.maxEmails", "the most invitations to one business (1 to 10)"],
  ["outreach.minInterested", "how many neighbors must ask first (0 to 1000)"],
  ["outreach.followUpsPerDay", "the most follow-ups in one day (1 to 25)"],
  ["outreach.mission", "what Coverdit is for (up to 600 characters)"],
  [
    "outreach.opening",
    "the line an invitation opens with (1 to 200 characters)",
  ],
  ["outreach.postalAddress", "the postal address (up to 200 characters)"],
  [
    "payments.presetCents",
    "the suggested amounts (up to four, each between the smallest and largest gift)",
  ],
  [
    "payments.minCents",
    "the smallest gift (at least $1, and not more than the largest)",
  ],
  ["payments.maxCents", "the largest gift (up to $1,000)"],
  [
    "payments.tipPercents",
    "the percent choices (up to four whole numbers, 0 to 30)",
  ],
  [
    "payments.defaultTipPercent",
    "the percent chosen at first (it must be one of the choices)",
  ],
  [
    "payments.feePercent",
    "the processing fee (0 to 10 percent, to one decimal place)",
  ],
  [
    "payments.feeFixedCents",
    "the fixed part of the processing fee (0 to 500 cents)",
  ],
  ["wall.holdMinutes", "how long a claim is held (5 to 1440 minutes)"],
  [
    "wall.lastClaimMinutes",
    "how long before pickup ends claims stop (0 to 120 minutes)",
  ],
  [
    "wall.pickupTimeMaxMinutes",
    "the latest a pickup time can be (15 to 720 minutes after the claim)",
  ],
  [
    "wall.approvalMinutes",
    "how long a business has to confirm a pickup (2 to 120 minutes)",
  ],
  [
    "wall.pickupTimeGraceMinutes",
    "how long an item is held after the chosen time (0 to 120 minutes)",
  ],
  ["wall.maxActiveTickets", "how many a person may hold at once (1 to 5)"],
  ["wall.maxClaimsPerDay", "the claims a person may make in a day (1 to 20)"],
  [
    "wall.guestHoldMinutes",
    "how long a claim without an account is held (5 to 1440 minutes)",
  ],
  [
    "wall.guestMaxClaimsPerDay",
    "the claims without an account in a day (1 to 20)",
  ],
  [
    "wall.guestMaxClaimsPerNetworkPerDay",
    "the claims without an account from one connection (1 to 500)",
  ],
  ["wall.maxItemCents", "the highest price for one item (up to $1,000)"],
  ["welcome.videoUrl", "the video address (it must start with https://)"],
  ["loading.maxMs", "the longest wait (0 to 6 seconds)"],
  ["motion.speed", "the length of animations (0.5 to 2)"],
  ["signIn.resetMinutes", "how long the password link works (10 to 1440)"],
  ["signIn.resetsPerDay", "the most password links in a day (1 to 10)"],
  ["loading.retrySeconds", "the first wait before trying again (3 to 30)"],
];

let savedWall = {};

async function loadApp() {
  const result = await api("/app-settings");
  if (!result.ok) return;
  const {
    payments,
    wall,
    business,
    welcome,
    loading,
    motion,
    notifications,
    signIn,
  } = result.data;
  $("app-push-on").checked = notifications.enabled;
  $("app-push-claim").checked = notifications.claimToBusiness;
  $("app-push-covered").checked = notifications.coveredToBusiness;
  $("app-push-picked").checked = notifications.pickedUpToGiver;
  $("app-push-thanks").checked = notifications.thanks;
  $("app-push-pickup").checked = notifications.pickupToClaimer;
  $("app-approval-on").checked = wall.approvalEnabled;
  $("app-approval-minutes").value = wall.approvalMinutes;
  $("app-email-covered").checked = notifications.coveredEmailToBusiness;
  $("app-email-claim").checked = notifications.claimEmailToBusiness;
  const outreach = result.data.outreach;
  $("app-outreach-on").checked = outreach.enabled;
  $("app-outreach-address").value = outreach.postalAddress;
  $("app-outreach-mission").value = outreach.mission;
  $("app-outreach-opening").value = outreach.opening;
  $("app-outreach-days").value = outreach.minDaysBetween;
  $("app-outreach-max").value = outreach.maxEmails;
  $("app-outreach-ask").checked = outreach.askNeighbors;
  $("app-outreach-min").value = outreach.minInterested;
  $("app-outreach-follow").checked = outreach.followUps;
  $("app-outreach-follow-max").value = outreach.followUpsPerDay;
  $("app-checklist-on").checked = business.checklistEnabled;
  $("app-logo-on").checked = business.logoUploadEnabled;
  $("app-logo-max").value = business.maxLogoMb;
  $("app-confirm-on").checked = business.confirmationEmailEnabled;
  $("app-prefill-on").checked = business.prefillEnabled;
  $("app-invite-on").checked = business.inviteOnApproval;
  $("app-setup-on").checked = business.setupBeforeApproval;
  $("app-persona-lock").checked = business.businessOnlyWhenSignedIn;
  $("app-team-on").checked = business.teamEnabled;
  $("app-employee-stock").checked = business.employeesCanChangeStock;
  $("app-claimer-details").checked = business.claimerDetailsShown;
  $("app-giver-details").checked = business.giverDetailsShown;
  $("app-employee-pickup").checked = business.employeesCanChangePickup;
  $("app-business-money").checked = business.paymentsEnabled;
  $("app-payouts-on").checked = business.payoutsEnabled;
  $("app-payouts-disconnect").checked = business.payoutDisconnectEnabled;
  $("app-coming-soon").checked = business.comingSoonOnGive;
  $("app-suggestions-on").checked = business.suggestionsEnabled;
  $("app-suggestions-per-day").value = business.suggestionsPerDay;
  $("app-claim-warn").value = business.claimWarnMinutes;
  $("app-invite-headline").value = business.inviteHeadline;
  $("app-invite-email-on").checked = business.inviteEmailEnabled;
  $("app-invite-emails-per-day").value = business.inviteEmailsPerDay;
  $("app-invite-days").value = business.inviteDays;
  $("app-prefill-limit").value = business.prefillDailyLimit;
  $("app-prefill-model").value = business.prefillModel;
  // Kept whole, so wall settings this form does not show are saved back unchanged.
  savedWall = wall;
  $("app-claims-on").checked = wall.claimsEnabled;
  $("app-claim-needs-payout").checked = wall.claimNeedsPayoutAccount;
  $("app-media-on").checked = wall.mediaEnabled;
  $("app-autoplay-on").checked = wall.videoAutoplay;
  $("app-hold").value = wall.holdMinutes;
  $("app-holding").value = wall.maxActiveTickets;
  $("app-per-day").value = wall.maxClaimsPerDay;
  $("app-scan-on").checked = wall.scanEnabled;
  $("app-guest-on").checked = wall.guestClaimsEnabled;
  $("app-pickup-on").checked = wall.pickupTimesEnforced;
  $("app-last-claim").value = wall.lastClaimMinutes;
  $("app-pickup-time-on").checked = wall.pickupTimeEnabled;
  $("app-pickup-time-max").value = wall.pickupTimeMaxMinutes;
  $("app-pickup-time-grace").value = wall.pickupTimeGraceMinutes;
  $("app-thanks-on").checked = wall.thanksEnabled;
  $("app-cover-limits").checked = wall.coverLimitsEnabled;
  $("app-own-stock").checked = wall.ownStockEnabled;
  $("app-feed-on").checked = wall.feedEnabled;
  $("app-avatars-on").checked = wall.avatarsEnabled;
  $("app-handles-on").checked = wall.handlesEnabled;
  $("app-givers-cover-only").checked = wall.giversCoverOnly;
  $("app-item-interest").checked = wall.itemInterestEnabled;
  $("app-item-interest-guests").checked = wall.itemInterestGuests;
  $("app-intent-on").checked = wall.intentEnabled;
  $("app-avatar-mb").value = wall.avatarMaxVideoMb;
  $("app-avatar-seconds").value = wall.avatarMaxVideoSeconds;
  $("app-feed-audience").value = wall.feedAudience;
  $("app-places-view").value = wall.placesView;
  $("app-giver-focus").checked = wall.giverFocus;
  $("app-cover-hold").value = wall.coverHoldMinutes;
  $("app-guest-hold").value = wall.guestHoldMinutes;
  $("app-guest-per-day").value = wall.guestMaxClaimsPerDay;
  $("app-guest-per-net").value = wall.guestMaxClaimsPerNetworkPerDay;
  $("app-item-max").value = dollars(wall.maxItemCents);
  $("app-pay-on").checked = payments.enabled;
  $("app-presets").value = payments.presetCents.map(dollars).join(", ");
  $("app-min").value = dollars(payments.minCents);
  $("app-max").value = dollars(payments.maxCents);
  $("app-tips").value = payments.tipPercents.join(", ");
  $("app-tip").value = payments.defaultTipPercent;
  $("app-fee-on").checked = payments.feeEnabled;
  $("app-fee").value = payments.feePercent;
  $("app-fee-fixed").value = payments.feeFixedCents;
  $("app-fee-optional").checked = payments.feeOptional;
  $("app-receipt-email").checked = payments.receiptEmail;
  $("app-web-giving").checked = payments.webEnabled;
  $("app-web-wallets").checked = payments.webWalletsEnabled;
  $("app-city-choice").checked = payments.cityChoiceEnabled;
  $("app-video-on").checked = welcome.videoEnabled;
  $("app-video-url").value = welcome.videoUrl;
  $("app-splash-on").checked = loading.videoEnabled;
  $("app-soft-pictures").checked = loading.softPictures;
  $("app-optimistic-thanks").checked = loading.optimisticThanks;
  $("app-retry-on").checked = loading.retryCountdown;
  $("app-retry-seconds").value = loading.retrySeconds;
  $("app-splash-length").value = loading.logoMs / 1000;
  $("app-splash-max").value = loading.maxMs / 1000;
  $("app-reset-on").checked = signIn.passwordResetEnabled;
  $("app-reset-minutes").value = signIn.resetMinutes;
  $("app-resets-per-day").value = signIn.resetsPerDay;
  $("app-motion-on").checked = motion.enabled;
  $("app-haptics-on").checked = motion.haptics;
  $("app-motion-web").checked = motion.webEnabled;
  $("app-motion-style").value = motion.style;
  $("app-hold-create").checked = motion.holdToCreate;
  $("app-moment-heart").checked = motion.heart;
  $("app-moment-pulse").checked = motion.pulse;
  $("app-moment-grow").checked = motion.grow;
  $("app-speed").value = motion.speed;
  previewMotion();
}

$("app-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = $("app-form").querySelector(".form-error");
  error.hidden = true;
  const seconds = number($("app-splash-max").value);
  const logoSeconds = number($("app-splash-length").value);
  const body = {
    payments: {
      enabled: $("app-pay-on").checked,
      presetCents: list($("app-presets").value).map(toCents),
      minCents: toCents($("app-min").value),
      maxCents: toCents($("app-max").value),
      tipPercents: list($("app-tips").value).map(Number),
      defaultTipPercent: number($("app-tip").value),
      feeEnabled: $("app-fee-on").checked,
      feePercent: Number($("app-fee").value.trim() || Number.NaN),
      feeFixedCents: Number($("app-fee-fixed").value.trim() || Number.NaN),
      feeOptional: $("app-fee-optional").checked,
      receiptEmail: $("app-receipt-email").checked,
      webEnabled: $("app-web-giving").checked,
      webWalletsEnabled: $("app-web-wallets").checked,
      cityChoiceEnabled: $("app-city-choice").checked,
    },
    wall: {
      ...savedWall,
      claimsEnabled: $("app-claims-on").checked,
      claimNeedsPayoutAccount: $("app-claim-needs-payout").checked,
      mediaEnabled: $("app-media-on").checked,
      videoAutoplay: $("app-autoplay-on").checked,
      holdMinutes: number($("app-hold").value),
      maxActiveTickets: number($("app-holding").value),
      maxClaimsPerDay: number($("app-per-day").value),
      scanEnabled: $("app-scan-on").checked,
      guestClaimsEnabled: $("app-guest-on").checked,
      pickupTimesEnforced: $("app-pickup-on").checked,
      lastClaimMinutes: number($("app-last-claim").value),
      pickupTimeEnabled: $("app-pickup-time-on").checked,
      pickupTimeMaxMinutes: number($("app-pickup-time-max").value),
      pickupTimeGraceMinutes: number($("app-pickup-time-grace").value),
      approvalEnabled: $("app-approval-on").checked,
      approvalMinutes: number($("app-approval-minutes").value),
      thanksEnabled: $("app-thanks-on").checked,
      coverLimitsEnabled: $("app-cover-limits").checked,
      ownStockEnabled: $("app-own-stock").checked,
      feedEnabled: $("app-feed-on").checked,
      avatarsEnabled: $("app-avatars-on").checked,
      handlesEnabled: $("app-handles-on").checked,
      giversCoverOnly: $("app-givers-cover-only").checked,
      itemInterestEnabled: $("app-item-interest").checked,
      itemInterestGuests: $("app-item-interest-guests").checked,
      intentEnabled: $("app-intent-on").checked,
      avatarMaxVideoMb: number($("app-avatar-mb").value),
      avatarMaxVideoSeconds: number($("app-avatar-seconds").value),
      feedAudience: $("app-feed-audience").value,
      placesView: $("app-places-view").value,
      giverFocus: $("app-giver-focus").checked,
      coverHoldMinutes: number($("app-cover-hold").value),
      guestHoldMinutes: number($("app-guest-hold").value),
      guestMaxClaimsPerDay: number($("app-guest-per-day").value),
      guestMaxClaimsPerNetworkPerDay: number($("app-guest-per-net").value),
      maxItemCents: toCents($("app-item-max").value),
    },
    business: {
      checklistEnabled: $("app-checklist-on").checked,
      logoUploadEnabled: $("app-logo-on").checked,
      maxLogoMb: number($("app-logo-max").value),
      confirmationEmailEnabled: $("app-confirm-on").checked,
      prefillEnabled: $("app-prefill-on").checked,
      inviteOnApproval: $("app-invite-on").checked,
      setupBeforeApproval: $("app-setup-on").checked,
      businessOnlyWhenSignedIn: $("app-persona-lock").checked,
      teamEnabled: $("app-team-on").checked,
      employeesCanChangeStock: $("app-employee-stock").checked,
      claimerDetailsShown: $("app-claimer-details").checked,
      giverDetailsShown: $("app-giver-details").checked,
      employeesCanChangePickup: $("app-employee-pickup").checked,
      paymentsEnabled: $("app-business-money").checked,
      payoutsEnabled: $("app-payouts-on").checked,
      payoutDisconnectEnabled: $("app-payouts-disconnect").checked,
      comingSoonOnGive: $("app-coming-soon").checked,
      suggestionsEnabled: $("app-suggestions-on").checked,
      claimWarnMinutes: Number($("app-claim-warn").value),
      suggestionsPerDay: Number(
        $("app-suggestions-per-day").value.trim() || Number.NaN,
      ),
      inviteHeadline: $("app-invite-headline").value.trim(),
      inviteEmailEnabled: $("app-invite-email-on").checked,
      inviteEmailsPerDay: Number(
        $("app-invite-emails-per-day").value.trim() || Number.NaN,
      ),
      inviteDays: number($("app-invite-days").value),
      prefillDailyLimit: number($("app-prefill-limit").value),
      prefillModel: $("app-prefill-model").value.trim(),
    },
    notifications: {
      enabled: $("app-push-on").checked,
      claimToBusiness: $("app-push-claim").checked,
      coveredToBusiness: $("app-push-covered").checked,
      pickedUpToGiver: $("app-push-picked").checked,
      thanks: $("app-push-thanks").checked,
      pickupToClaimer: $("app-push-pickup").checked,
      coveredEmailToBusiness: $("app-email-covered").checked,
      claimEmailToBusiness: $("app-email-claim").checked,
    },
    outreach: {
      enabled: $("app-outreach-on").checked,
      postalAddress: $("app-outreach-address").value.trim(),
      mission: $("app-outreach-mission").value.trim(),
      opening: $("app-outreach-opening").value.trim(),
      minDaysBetween: Number($("app-outreach-days").value.trim() || Number.NaN),
      maxEmails: Number($("app-outreach-max").value.trim() || Number.NaN),
      askNeighbors: $("app-outreach-ask").checked,
      minInterested: Number($("app-outreach-min").value.trim() || Number.NaN),
      followUps: $("app-outreach-follow").checked,
      followUpsPerDay: Number(
        $("app-outreach-follow-max").value.trim() || Number.NaN,
      ),
    },
    welcome: {
      videoEnabled: $("app-video-on").checked,
      videoUrl: $("app-video-url").value.trim(),
    },
    loading: {
      videoEnabled: $("app-splash-on").checked,
      softPictures: $("app-soft-pictures").checked,
      optimisticThanks: $("app-optimistic-thanks").checked,
      retryCountdown: $("app-retry-on").checked,
      retrySeconds: Number($("app-retry-seconds").value.trim() || Number.NaN),
      logoMs: logoSeconds === null ? null : Math.round(logoSeconds * 1000),
      maxMs: seconds === null ? null : Math.round(seconds * 1000),
    },
    signIn: {
      passwordResetEnabled: $("app-reset-on").checked,
      resetMinutes: Number($("app-reset-minutes").value.trim() || Number.NaN),
      resetsPerDay: Number($("app-resets-per-day").value.trim() || Number.NaN),
    },
    motion: {
      enabled: $("app-motion-on").checked,
      haptics: $("app-haptics-on").checked,
      webEnabled: $("app-motion-web").checked,
      style: $("app-motion-style").value,
      holdToCreate: $("app-hold-create").checked,
      heart: $("app-moment-heart").checked,
      pulse: $("app-moment-pulse").checked,
      grow: $("app-moment-grow").checked,
      speed: number($("app-speed").value),
    },
  };
  const result = await api("/app-settings", { method: "PUT", body });
  if (result.ok) {
    notify("Saved. Phones pick it up the next time the app is opened.");
    return;
  }
  const wrong = APP_FIELDS.filter(([path]) =>
    (result.data.fields ?? []).some((field) => field.startsWith(path)),
  ).map(([, words]) => words);
  error.textContent = wrong.length
    ? `Check ${wrong.join("; ")}.`
    : "That did not save. Try again.";
  error.hidden = false;
});

// ---- Activity

// What happened, in a few words, and its kind: "add", "remove", "change" or "sign".
const ACTIONS = {
  admin_account_created: ["Set up an admin account", "sign"],
  admin_signed_in: ["Signed in", "sign"],
  admin_locked_out: ["Locked out after five wrong passwords", "remove"],
  signup_approved: ["Approved", "add"],
  signup_logo_removed: ["Logo removed", "remove"],
  signup_approval_removed: ["Removed approval from", "remove"],
  site_settings_changed: ["Changed the website settings", "change"],
  app_settings_changed: ["Changed the mobile app settings", "change"],
  map_shown: ["Put back on the map:", "add"],
  map_hidden: ["Hid from the map:", "remove"],
  map_pin_moved: ["Moved the map pin for", "change"],
  map_pin_found: ["Looked up the address of", "change"],
  signup_deleted: ["Deleted the sign-up from", "remove"],
  user_deleted: ["Deleted the app account of", "remove"],
  user_avatar_removed: ["Removed the picture of", "remove"],
  user_handle_removed: ["Removed the public name of", "remove"],
  signup_hidden: ["Hid the sign-up from", "remove"],
  signup_marked_test: ["Marked as a test business", "change"],
  signup_unmarked_test: ["Took the test mark off", "change"],
  user_made_tester: ["Made a tester of", "change"],
  user_unmade_tester: ["Stopped being a tester:", "change"],
  signup_shown: ["Brought back the sign-up from", "add"],
  user_hidden: ["Hid the app account of", "remove"],
  user_shown: ["Brought back the app account of", "add"],
  wall_manager_added: ["Let an app account manage a wall:", "add"],
  wall_invite_sent: ["Invited someone to manage a wall:", "add"],
  signup_email_changed: ["Changed the email on a sign-up from", "add"],
  onboarding_email_resent: ["Sent the getting-started email again to", "add"],
  wall_invite_cancelled: [
    "Cancelled an invitation to manage a wall:",
    "remove",
  ],
  wall_manager_role_changed: ["Changed what someone is at a business:", "add"],
  prospect_added: ["Added a prospect:", "add"],
  prospect_changed: ["Changed a prospect:", "add"],
  prospect_removed: ["Removed a prospect:", "remove"],
  gift_applied: ["Applied a gift:", "add"],
  gifts_applied: ["Applied an amount from the gifts for", "add"],
  gifts_applied_business: ["Covered items from gifts of money at", "add"],
  gift_city_set: ["Moved a gift of money:", "edit"],
  gift_unapplied: ["Took back an amount applied from a gift:", "remove"],
  brand_logo_set: ["Changed the Coverdit logo", "edit"],
  team_media_uploaded: ["Uploaded a picture for the Team page", "add"],
  brand_logo_removed: ["Went back to the original Coverdit logo", "edit"],
  suggestion_dismissed: ["Dismissed a suggested business:", "remove"],
  prospect_logo_set: ["Added a logo to a prospect:", "add"],
  prospect_logo_removed: ["Removed a prospect's logo:", "remove"],
  outreach_sent: ["Sent an invitation to", "add"],
  outreach_followup_sent: ["A follow-up went on its own to", "add"],
  outreach_opted_out: ["Put on the do-not-contact list:", "remove"],
  wall_manager_removed: ["Stopped an app account managing a wall:", "remove"],
};

const dayKey = (date) =>
  `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

function dayLabel(date) {
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (dayKey(date) === dayKey(today)) return "Today";
  if (dayKey(date) === dayKey(yesterday)) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function activityItem(entry, me) {
  const [words, kind] = ACTIONS[entry.action] ?? [entry.action, "change"];
  const what = el("p", { className: "activity-what" }, words);
  if (entry.detail) what.append(" ", el("strong", {}, entry.detail));
  const time = new Date(entry.createdAt).toLocaleTimeString(undefined, {
    timeStyle: "short",
  });
  return el(
    "li",
    { className: `activity-item is-${kind}` },
    el("span", { className: "activity-dot", ariaHidden: "true" }),
    el(
      "div",
      { className: "activity-text" },
      what,
      el(
        "p",
        { className: "activity-who" },
        `${entry.adminEmail === me ? "You" : entry.adminEmail} · ${time}`,
      ),
    ),
  );
}

// One short list per day, so the page reads as a timeline on a phone.
async function loadActivity() {
  const result = await api("/audit");
  if (!result.ok) return;
  const me = $("who-email").textContent;
  const days = [];
  for (const entry of result.data.entries) {
    const label = dayLabel(new Date(entry.createdAt));
    if (days.at(-1)?.label !== label) days.push({ label, entries: [] });
    days.at(-1).entries.push(entry);
  }
  $("activity").replaceChildren(
    ...(days.length === 0
      ? [el("p", { className: "note" }, "Nothing yet.")]
      : days.flatMap((day) => [
          el("h2", { className: "activity-day" }, day.label),
          el(
            "ul",
            { className: "activity-list" },
            ...day.entries.map((entry) => activityItem(entry, me)),
          ),
        ])),
  );
}

// ---- Start

api("/me")
  .then((result) => (result.ok ? showPortal(result.data.email) : showGate()))
  .catch(() => showGate());

// ---- Prospects: businesses to invite ----

const WHY_NOT = {
  opted_out: "Asked us to stop",
  waiting: "Waiting for more neighbors to ask",
  too_soon: "Emailed recently",
  limit: "Has had every email it may get",
  approved: "Already a partner",
  failed: "The email could not be sent",
  not_found: "No longer on the list",
};
const STAGE = {
  not_started: "Not signed up",
  applied: "Signed up, not approved yet",
  approved: "Approved partner",
};
let prospectEditing = null;
// The suggestion the form was filled from, so its sender is kept as referrer.
let prospectSuggestion = null;
let prospectPreviewing = null;
let prospectsReady = false;

const prospectFields = () => ({
  organizationName: $("prospect-name").value.trim(),
  email: $("prospect-email").value.trim(),
  website: $("prospect-website").value.trim(),
  items: $("prospect-items").value.trim(),
  phone: $("prospect-phone").value.trim(),
  contactName: $("prospect-contact").value.trim(),
  ...(prospectSuggestion && !prospectEditing
    ? { suggestionId: prospectSuggestion }
    : {}),
});

function fillProspect(row) {
  prospectEditing = row?.id ?? null;
  prospectSuggestion = null;
  $("prospect-name").value = row?.organizationName ?? "";
  $("prospect-email").value = row?.email ?? "";
  $("prospect-website").value = row?.website ?? "";
  $("prospect-items").value = row?.items ?? "";
  $("prospect-phone").value = row?.phone ?? "";
  $("prospect-contact").value = row?.contactName ?? "";
  $("prospect-logo").value = "";
  $("prospect-logo-link").value = "";
  const logo = $("prospect-logo-now");
  logo.hidden = !row?.logoUrl;
  if (row?.logoUrl) logo.src = row.logoUrl;
  else logo.removeAttribute("src");
  $("prospect-logo-remove").hidden = !row?.logoUrl;
  $("prospect-form-title").textContent = row
    ? `Change ${row.organizationName}`
    : "Add a business";
  $("prospect-save").textContent = row ? "Save changes" : "Add to the list";
  $("prospect-cancel").hidden = !row;
  $("prospect-error").hidden = true;
}

const prospectProblem = (status, data) =>
  status === 409 && data.error === "email_in_use"
    ? "That email is already on the list."
    : status === 400
      ? "Check the name, the email and what could be covered. All three are needed, and the email must be a real address."
      : "That did not save. Try again.";

// Businesses people suggested in the app, waiting for an admin.
async function loadSuggestions() {
  const result = await api("/suggestions");
  if (!result.ok) return;
  const { suggestions } = result.data;
  $("suggestions-part").hidden = suggestions.length === 0;
  $("suggestions").replaceChildren(
    ...suggestions.map((one) => {
      const who = one.referrerEmail
        ? `${one.referrerName ? `${one.referrerName}, ` : ""}${one.referrerEmail}`
        : "someone whose account was deleted";
      const add = el(
        "button",
        { type: "button", className: "btn btn-navy" },
        "Add to the list",
      );
      add.addEventListener("click", () => {
        fillProspect(null);
        prospectSuggestion = one.id;
        $("prospect-name").value = one.businessName;
        $("prospect-website").value = one.website;
        // An email address anywhere in what they typed goes in the email box.
        const email = /[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/i.exec(
          one.contact,
        );
        if (email) $("prospect-email").value = email[0].toLowerCase();
        $("prospect-form-title").textContent =
          `Add ${one.businessName}, suggested by ${who}`;
        $("prospect-cancel").hidden = false;
        $("prospect-form").scrollIntoView({ block: "start" });
        $(email ? "prospect-items" : "prospect-email").focus();
      });
      const drop = el(
        "button",
        { type: "button", className: "btn btn-outline" },
        "Dismiss",
      );
      drop.addEventListener("click", async () => {
        if (!confirm(`Dismiss the suggestion of ${one.businessName}?`)) return;
        const gone = await api(`/suggestions/${one.id}`, { method: "DELETE" });
        notify(
          gone.ok ? "Dismissed." : "That did not work. Try again.",
          !gone.ok,
        );
        loadSuggestions();
      });
      return el(
        "li",
        { className: "row" },
        el(
          "div",
          { className: "row-main" },
          el("strong", {}, one.businessName),
          one.address ? el("span", {}, one.address) : "",
          one.website ? el("span", {}, one.website) : "",
          one.inviteEmail
            ? el(
                "span",
                {},
                `The sign-up link was emailed to ${one.inviteEmail}`,
              )
            : "",
          one.signedUp
            ? el("strong", {}, "A business has signed up from this link")
            : "",
          one.contact ? el("span", {}, `Contact: ${one.contact}`) : "",
          one.note ? el("span", {}, `Note: ${one.note}`) : "",
          el("span", {}, `Suggested by ${who} on ${dateText(one.createdAt)}`),
        ),
        el("div", { className: "row-actions" }, add, drop),
      );
    }),
  );
}

async function loadProspects() {
  loadSuggestions();
  const result = await api("/prospects");
  if (!result.ok) return;
  const { rows, enabled, hasAddress } = result.data;
  prospectsReady = result.data.ready;
  const warning = $("prospects-warning");
  warning.hidden = prospectsReady;
  warning.textContent = !enabled
    ? "Invitations are switched off under App, Inviting businesses. You can build the list, but nothing can be sent."
    : !hasAddress
      ? "Nothing can be sent yet: add Coverdit's postal address under App, Inviting businesses. Every invitation must carry one."
      : "";
  prospectRows = rows;
  const { funnel } = result.data;
  const share = (part, whole) =>
    whole ? ` (${Math.round((part / whole) * 100)}%)` : "";
  $("prospects-funnel").replaceChildren(
    ...[
      ["On the list", funnel.listed],
      ["Emailed", funnel.emailed],
      [
        "Signed up after an email",
        `${funnel.converted}${share(funnel.converted, funnel.emailed)}`,
      ],
      ["Signed up, not approved", funnel.applied],
      ["Approved", funnel.approved],
      ["Asked us to stop", funnel.optedOut],
      ["Neighbors asking in the app", funnel.interested],
    ].map(([label, value]) =>
      el("div", {}, el("dt", {}, label), el("dd", {}, String(value))),
    ),
  );
  const due = funnel.followUpDue;
  $("prospects-follow").textContent =
    `${due} already emailed ${due === 1 ? "business" : "businesses"} may be written to again now. ${
      result.data.followUps
        ? "Follow-ups go on their own once a day."
        : "Follow-ups are not sent on their own; you can switch that on under App, Inviting businesses."
    }`;
  showProspects();
}

// The list, narrowed to what the filter asks for.
let prospectRows = [];
const PROSPECT_FILTERS = {
  all: () => true,
  new: (row) => row.emailsSent === 0 && row.stage === "not_started",
  emailed: (row) => row.emailsSent > 0 && row.stage === "not_started",
  due: (row) => row.emailsSent > 0 && row.blocked === null,
  applied: (row) => row.stage === "applied",
  approved: (row) => row.stage === "approved",
  stopped: (row) => row.optedOut,
};
function showProspects() {
  const rows = prospectRows.filter(
    PROSPECT_FILTERS[$("prospects-filter").value] ?? PROSPECT_FILTERS.all,
  );
  $("prospects-count").textContent =
    prospectRows.length === 0
      ? "Nobody on the list yet."
      : rows.length === prospectRows.length
        ? `${rows.length} on the list.`
        : `Showing ${rows.length} of ${prospectRows.length}.`;
  $("prospects").replaceChildren(...rows.map(prospectRow));
}
$("prospects-filter").addEventListener("change", showProspects);

function prospectRow(row) {
  const sent =
    row.emailsSent === 0
      ? "Not emailed yet"
      : `Emailed ${row.emailsSent} time${row.emailsSent === 1 ? "" : "s"}, last on ${dateText(row.lastSentAt)}`;
  const facts = [
    row.email,
    row.items ? `Would cover: ${row.items}` : "",
    row.kind === "prospect" ? `${row.interested} asked in the app` : "",
    row.contactName,
    row.phone,
    row.website,
    row.referrer ? `Suggested by ${row.referrer}` : "",
  ].filter(Boolean);
  const target = { kind: row.kind, id: row.id };
  const actions = el("div", { className: "row-actions" });
  if (row.blocked) {
    actions.append(
      el("span", { className: "note" }, WHY_NOT[row.blocked] ?? ""),
    );
  } else {
    actions.append(
      el(
        "button",
        {
          className: "btn btn-navy",
          type: "button",
          onclick: () => previewProspect(row),
        },
        "See the email",
      ),
    );
  }
  if (row.kind === "prospect") {
    actions.append(
      el(
        "button",
        {
          className: "btn btn-outline",
          type: "button",
          onclick: () => {
            fillProspect(row);
            $("prospect-name").focus();
          },
        },
        "Change",
      ),
    );
  }
  if (!row.optedOut) {
    actions.append(
      el(
        "button",
        {
          className: "btn btn-outline",
          type: "button",
          onclick: async () => {
            if (
              !confirm(
                `Never email ${row.organizationName || row.email} again? This cannot be undone here.`,
              )
            ) {
              return;
            }
            const result = await api("/outreach/opt-out", { body: target });
            notify(
              result.ok
                ? "They will not be emailed again."
                : "That did not save.",
              !result.ok,
            );
            loadProspects();
          },
        },
        "Do not contact",
      ),
    );
  }
  if (row.kind === "prospect") {
    actions.append(
      el(
        "button",
        {
          className: "btn btn-outline",
          type: "button",
          onclick: async () => {
            if (!confirm(`Remove ${row.organizationName} from the list?`)) {
              return;
            }
            const result = await api(`/prospects/${row.id}`, {
              method: "DELETE",
            });
            notify(result.ok ? "Removed." : "That did not work.", !result.ok);
            loadProspects();
          },
        },
        "Remove",
      ),
    );
  }
  const main = el(
    "div",
    { className: "row-main" },
    el("strong", {}, row.organizationName || row.email),
    el("span", {}, facts.join(" · ")),
    el("span", {}, `${STAGE[row.stage]} · ${sent}`),
  );
  return row.logoUrl
    ? el(
        "li",
        { className: "row" },
        el("img", {
          className: "prospect-logo",
          src: row.logoUrl,
          alt: `${row.organizationName} logo`,
          loading: "lazy",
        }),
        main,
        actions,
      )
    : el("li", { className: "row" }, main, actions);
}

async function previewProspect(row) {
  const result = await api("/outreach/preview", {
    body: { kind: row.kind, id: row.id },
  });
  if (!result.ok) return notify("The email could not be shown.", true);
  prospectPreviewing = row;
  $("prospect-preview-title").textContent = result.data.subject;
  $("prospect-preview-to").textContent =
    `To ${row.email}. This is exactly what they will get.`;
  $("prospect-preview-frame").srcdoc = result.data.html;
  $("prospect-send").hidden = !prospectsReady;
  $("prospect-preview").showModal();
}

$("prospect-close").addEventListener("click", () =>
  $("prospect-preview").close(),
);
$("prospect-send").addEventListener("click", async () => {
  const row = prospectPreviewing;
  if (!row) return;
  $("prospect-send").disabled = true;
  const result = await api("/outreach/send", {
    body: { targets: [{ kind: row.kind, id: row.id }] },
  });
  $("prospect-send").disabled = false;
  $("prospect-preview").close();
  const outcome = result.ok ? result.data.results[0] : null;
  if (outcome?.sent) notify(`Sent to ${row.email}.`);
  else if (result.data.error === "address_missing") {
    notify("Add Coverdit's postal address under App first.", true);
  } else if (result.data.error === "outreach_off") {
    notify("Invitations are switched off under App.", true);
  } else {
    notify(`Not sent. ${WHY_NOT[outcome?.reason] ?? "Try again."}`, true);
  }
  loadProspects();
});

$("prospect-cancel").addEventListener("click", () => fillProspect(null));
$("prospect-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = $("prospect-error");
  error.hidden = true;
  const result = prospectEditing
    ? await api(`/prospects/${prospectEditing}`, {
        method: "PUT",
        body: prospectFields(),
      })
    : await api("/prospects", { body: prospectFields() });
  if (!result.ok) {
    error.textContent = prospectProblem(result.status, result.data);
    error.hidden = false;
    return;
  }
  // The logo goes up on its own, once the business has a row to hold it.
  const id = prospectEditing ?? result.data.id;
  const file = $("prospect-logo").files[0];
  const link = $("prospect-logo-link").value.trim();
  const problem = file
    ? await sendProspectLogo(id, file)
    : link
      ? await sendProspectLogoLink(id, link)
      : "";
  notify(
    problem
      ? `Saved, but not the logo. ${problem}`
      : prospectEditing
        ? "Saved."
        : "Added to the list.",
    Boolean(problem),
  );
  fillProspect(null);
  loadProspects();
});

// Sends the picture as it is; the server checks what it really is. Returns what
// went wrong in words, or "" when it is saved.
async function sendProspectLogo(id, file) {
  const response = await fetch(`/admin/api/prospects/${id}/logo`, {
    method: "PUT",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
    credentials: "same-origin",
  }).catch(() => null);
  if (response?.ok) return "";
  if (response?.status === 401) showGate();
  const data = (await response?.json().catch(() => ({}))) ?? {};
  return response?.status === 413
    ? `That picture is too big. The most is ${Math.round(data.maxBytes / 1024 / 1024)} MB.`
    : response?.status === 415
      ? "It must be a PNG or JPEG picture."
      : response?.status === 503
        ? "Pictures cannot be stored just now."
        : "Try again.";
}

// Asks the server to fetch the logo from a web address and keep a copy.
async function sendProspectLogoLink(id, url) {
  const result = await api(`/prospects/${id}/logo-link`, { body: { url } });
  if (result.ok) return "";
  return result.status === 400
    ? "That link cannot be used. It must be a public web address starting with https://."
    : result.status === 422
      ? "Nothing could be fetched from that link. Check it opens the picture in a browser."
      : result.status === 413
        ? `That picture is too big. The most is ${Math.round(result.data.maxBytes / 1024 / 1024)} MB.`
        : result.status === 415
          ? "That link is not a PNG or JPEG picture. It may be a web page, or another kind of picture such as SVG or WebP."
          : result.status === 503
            ? "Pictures cannot be stored just now."
            : "Try again.";
}

$("prospect-logo-remove").addEventListener("click", async () => {
  if (!prospectEditing) return;
  const result = await api(`/prospects/${prospectEditing}/logo`, {
    method: "DELETE",
  });
  if (!result.ok) return notify("The logo was not removed. Try again.", true);
  notify("Logo removed.");
  fillProspect(null);
  loadProspects();
});

// ---- The brand's own logo, on the Site tab

async function loadBrandLogo() {
  const result = await api("/brand-logo");
  if (!result.ok) return;
  $("brand-logo-state").textContent = result.data.custom
    ? "This is a logo you uploaded."
    : "This is the original logo.";
  $("brand-logo-remove").hidden = !result.data.custom;
  // A new address each time, so the picture just saved is the one shown.
  $("brand-logo-now").src = `/wordmark.png?t=${Date.now()}`;
  $("brand-logo").value = "";
}

$("brand-logo-save").addEventListener("click", async () => {
  const file = $("brand-logo").files[0];
  if (!file) return notify("Choose a picture first.", true);
  const button = $("brand-logo-save");
  button.disabled = true;
  const response = await fetch("/admin/api/brand-logo", {
    method: "PUT",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
    credentials: "same-origin",
  }).catch(() => null);
  button.disabled = false;
  if (response?.status === 401) return showGate();
  if (!response?.ok) {
    const data = (await response?.json().catch(() => ({}))) ?? {};
    return notify(
      response?.status === 413
        ? `That picture is too big. The most is ${Math.round(data.maxBytes / 1024 / 1024)} MB.`
        : response?.status === 415
          ? "It must be a PNG or JPEG picture."
          : response?.status === 503
            ? "Pictures cannot be stored just now."
            : "The logo was not saved. Try again.",
      true,
    );
  }
  notify("Logo saved. The website and emails follow within five minutes.");
  loadBrandLogo();
});

$("brand-logo-remove").addEventListener("click", async () => {
  if (!confirm("Go back to the original Coverdit logo everywhere?")) return;
  const result = await api("/brand-logo", { method: "DELETE" });
  if (!result.ok) return notify("That did not work. Try again.", true);
  notify("Back to the original logo.");
  loadBrandLogo();
});

$("prospect-suggest").addEventListener("click", async () => {
  const url = $("prospect-website").value.trim();
  if (url.length < 4) return notify("Type the website's address first.", true);
  const button = $("prospect-suggest");
  button.disabled = true;
  button.textContent = "Reading…";
  const result = await api("/prospects/suggest", { body: { url } });
  button.disabled = false;
  button.textContent = "Read the website";
  if (!result.ok) {
    return notify(
      "The website could not be read. Fill the form in by hand.",
      true,
    );
  }
  if (!$("prospect-name").value) {
    $("prospect-name").value = result.data.organizationName;
  }
  if (!$("prospect-phone").value) $("prospect-phone").value = result.data.phone;
  notify(
    result.data.description
      ? `It says: ${result.data.description}`
      : "Read. Check what it filled in.",
  );
});

$("prospect-paste").addEventListener("click", async () => {
  const lines = $("prospect-lines")
    .value.split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const left = [];
  let added = 0;
  for (const line of lines) {
    const [organizationName = "", email = "", website = "", items = ""] = line
      .split("|")
      .map((part) => part.trim());
    const result = await api("/prospects", {
      body: { organizationName, email, website, items },
    });
    if (result.ok) added += 1;
    else left.push(line);
  }
  // What could not be added stays in the box to be put right.
  $("prospect-lines").value = left.join("\n");
  $("prospect-paste-result").textContent =
    `${added} added.${left.length ? ` ${left.length} could not be added and ${left.length === 1 ? "is" : "are"} still in the box: check each has a name, a real email not already on the list, and what neighbors would cover.` : ""}`;
  loadProspects();
});

// The sample under Movement: it moves the way the website would with the choices
// in the form, before anything is saved.
function previewMotion() {
  const box = $("motion-preview");
  const speed = Number($("app-speed").value);
  const on = $("app-motion-on").checked && $("app-motion-web").checked;
  box.classList.toggle("motion-off", !on);
  box.style.setProperty(
    "--speed",
    String(speed >= 0.5 && speed <= 2 ? speed : 1),
  );
  const style = $("app-motion-style").value;
  box.dataset.motion = style;
  // Taking the class away and putting it back starts the movement again.
  const rows = box.querySelector(".motion-preview-rows");
  const line = box.querySelector(".motion-preview-line");
  rows.classList.remove("arrive");
  line.hidden = true;
  void box.offsetWidth;
  rows.classList.add("arrive");
  line.hidden = false;
}
for (const id of ["app-motion-on", "app-motion-web", "app-motion-style"]) {
  $(id).addEventListener("change", previewMotion);
}
$("app-speed").addEventListener("change", previewMotion);
$("motion-preview-play").addEventListener("click", previewMotion);

// Every drop-down that is part of the page from the start gets Coverdit's own
// look. Ones filled or made later are branded where that happens.
for (const select of document.querySelectorAll("select")) brandSelect(select);
