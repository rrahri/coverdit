// Small behaviours for coverdit.org: header border, reveal on scroll, sign-up form.

const header = document.querySelector(".site-header");
if (header) {
  const onScroll = () =>
    header.classList.toggle("is-stuck", window.scrollY > 40);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });
}

// Reveal sections as they scroll into view. Without IntersectionObserver, show everything.
const revealed = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  for (const el of revealed) observer.observe(el);
} else {
  for (const el of revealed) el.classList.add("is-visible");
}

const COPY = {
  organization: {
    title: "Sign up your organization",
    lede: "Joining is free. Once we have confirmed your sign-up, your place shows on the partner map and we write to you with the next steps to open your wall.",
    button: "Sign up my organization",
    done: "We will look at your sign-up. Once it is confirmed, your place shows on the partner map, and we will write to you with the next steps to open your wall.",
  },
  donor: {
    title: "Sign up to give",
    lede: "We will tell you when you can give in your town.",
    button: "Sign up to give",
    done: "We will tell you when you can give in your town.",
  },
  user: {
    title: "Hear when Coverdit opens near you",
    lede: "You never need an account to pick something up. Leave an email and we will tell you when it opens near you.",
    button: "Tell me when it opens",
    done: "We will tell you when Coverdit opens near you. You will not need an account to pick something up.",
  },
};

const MESSAGES = {
  email: "Enter an email address, like you@example.org.",
  logo: "We could not use that picture. Choose a PNG or JPG.",
  organizationName: "Enter the name of your business or group.",
  contactName: "Enter your name.",
  category: "Choose what kind of place it is.",
  categoryOther: "Tell us what kind of place it is.",
  address: "Enter the street address.",
  city: "Enter the city.",
  state: "Choose a state.",
  postalCode: "Enter a 5-digit ZIP code.",
  websiteUrl: "Enter the full address, starting with https://",
};

const form = document.getElementById("signup-form");
if (form) {
  const fields = document.getElementById("signup-fields");
  // The form's drop-downs in Coverdit's own look. See pick.js.
  for (const select of form.querySelectorAll("select")) {
    window.coverditPick?.(select);
  }
  const title = document.getElementById("signup-title");
  const lede = document.getElementById("signup-lede");
  const button = form.querySelector("button[type=submit]");
  const formError = document.getElementById("form-error");
  const done = document.getElementById("signup-done");

  const kind = () => form.elements.kind.value;

  const showKind = (animate) => {
    const copy = COPY[kind()];
    title.textContent = copy.title;
    lede.textContent = copy.lede;
    button.textContent = copy.button;
    for (const field of fields.querySelectorAll(".field")) {
      const only = field.dataset.only;
      const show = !only || only.split(" ").includes(kind());
      field.hidden = !show;
      const input = field.querySelector("input, select");
      input.disabled = !show;
    }
    // A business has to say where it is so it can go on the map. Everyone else may
    // leave the ZIP code out.
    const isOrg = kind() === "organization";
    const zip = form.elements.postalCode;
    zip.required = isOrg;
    if (isOrg) zip.pattern = "\\d{5}(-\\d{4})?";
    else zip.removeAttribute("pattern");
    document.getElementById("zip-hint").textContent = isOrg
      ? ""
      : "Optional. So we know where to open next.";
    step = 1;
    showStep(animate ? "swap" : "");
  };

  // A business signs up in four short steps. Everyone else has one short form.
  const STEPS = [
    "Your business",
    "Where and when",
    "About you",
    "Finishing touches",
  ];
  const stepsBox = document.getElementById("steps");
  const stepsWhere = document.getElementById("steps-where");
  const stepsFill = document.getElementById("steps-fill");
  const stepsDots = document.getElementById("steps-dots");
  const backButton = document.getElementById("step-back");
  const nextButton = document.getElementById("step-next");
  let step = 1;
  stepsDots.replaceChildren(...STEPS.map(() => document.createElement("li")));

  const stepOf = (input) => Number(input.closest(".field").dataset.step);
  const showStep = (motion) => {
    const stepped = kind() === "organization";
    stepsBox.hidden = !stepped;
    // Asked only of a business that chose "Something else".
    const own = form.elements.categoryOther;
    own.disabled = !(stepped && form.elements.category.value === "other");
    if (own.disabled) own.closest(".field").hidden = true;
    for (const field of fields.querySelectorAll(".field")) {
      // A field for another audience is disabled by showKind and stays hidden.
      if (field.querySelector("input, select").disabled) continue;
      field.hidden = stepped && Number(field.dataset.step) !== step;
    }
    stepsWhere.textContent = `Step ${step} of ${STEPS.length}: ${STEPS[step - 1]}`;
    stepsFill.style.width = `${(step / STEPS.length) * 100}%`;
    [...stepsDots.children].forEach((dot, i) => {
      dot.classList.toggle("is-done", i + 1 < step);
      dot.classList.toggle("is-now", i + 1 === step);
    });
    // After the first step the question of who is signing up is settled.
    form.querySelector(".seg").hidden = stepped && step > 1;
    lede.hidden = stepped && step > 1;
    backButton.hidden = !stepped || step === 1;
    nextButton.hidden = !stepped || step === STEPS.length;
    button.hidden = stepped && step < STEPS.length;
    if (motion) {
      fields.classList.remove("swap", "swap-back");
      void fields.offsetWidth;
      fields.classList.add(motion);
    }
  };
  const goToStep = (to) => {
    const motion = to < step ? "swap-back" : "swap";
    step = to;
    showStep(motion);
    stepsWhere.scrollIntoView({ block: "nearest" });
    fields.querySelector(".field:not([hidden]) :is(input, select)")?.focus();
  };

  // What is wrong with an email address, in words, or "" when it is fine. The
  // rule lives in site.js, which every page loads first.
  const emailProblem = (address) =>
    window.coverditEmailProblem?.(address) ?? "";

  // Marks what is wrong among these inputs and returns the first of them.
  const firstProblem = (inputs) => {
    let first = null;
    for (const input of inputs) {
      if (input.disabled || input.type === "file") continue;
      const value = input.value.trim();
      const mistyped =
        input.type === "email" && value ? emailProblem(value) : "";
      const bad =
        (input.required && !value) ||
        (value && !input.checkValidity()) ||
        Boolean(mistyped);
      setError(
        input.name,
        bad ? mistyped || (MESSAGES[input.name] ?? "Check this.") : "",
      );
      if (bad && !first) first = input;
    }
    return first;
  };
  const next = () => {
    const bad = firstProblem(
      [...fields.querySelectorAll("input, select")].filter(
        (input) => stepOf(input) === step,
      ),
    );
    if (bad) bad.focus();
    else goToStep(step + 1);
  };
  nextButton.addEventListener("click", next);
  form.elements.category.addEventListener("change", () => {
    showStep("");
    if (form.elements.category.value === "other") {
      form.elements.categoryOther.focus();
    }
  });
  backButton.addEventListener("click", () => goToStep(step - 1));

  const setError = (name, message) => {
    const input = form.elements[name];
    // The audience radios share one name and have no error slot.
    if (!(input instanceof HTMLElement)) return;
    const field = input.closest(".field");
    const error = field.querySelector(".error");
    field.classList.toggle("has-error", Boolean(message));
    error.hidden = !message;
    error.textContent = message ?? "";
    input.setAttribute("aria-invalid", message ? "true" : "false");
  };

  // The logo is shrunk in the browser before it is sent, so a phone photo of a
  // sign is fine. Redrawing it also drops anything hidden in the original file.
  const LOGO_SIDE = 400;
  const LOGO_MAX_BYTES = 200_000;
  const logoInput = document.getElementById("logo");
  const logoPreview = document.getElementById("logo-preview");
  let logo = null;

  const toBlob = (canvas, type, quality) =>
    new Promise((resolve) => canvas.toBlob(resolve, type, quality));

  const prepareLogo = async (file) => {
    const picture = await createImageBitmap(file);
    const scale = Math.min(
      1,
      LOGO_SIDE / Math.max(picture.width, picture.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas
      .getContext("2d")
      .drawImage(picture, 0, 0, canvas.width, canvas.height);

    // PNG keeps a see-through background. Fall back to JPEG if it is too heavy.
    let blob = await toBlob(canvas, "image/png");
    if (!blob || blob.size > LOGO_MAX_BYTES) {
      blob = await toBlob(canvas, "image/jpeg", 0.85);
    }
    if (!blob || blob.size > LOGO_MAX_BYTES) throw new Error("too large");

    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return {
      type: blob.type,
      data: btoa(binary),
      url: URL.createObjectURL(blob),
    };
  };

  logoInput.addEventListener("change", async () => {
    logo = null;
    logoPreview.hidden = true;
    setError("logo", "");
    const file = logoInput.files[0];
    if (!file) return;
    try {
      const prepared = await prepareLogo(file);
      logo = { type: prepared.type, data: prepared.data };
      logoPreview.src = prepared.url;
      logoPreview.hidden = false;
    } catch {
      logoInput.value = "";
      setError("logo", MESSAGES.logo);
    }
  });

  // A business can give its website and have the form fill itself in. Offered only
  // when the server says it is switched on.
  const prefill = document.getElementById("prefill");
  const prefillNote = document.getElementById("prefill-note");
  const say = (text) => {
    prefillNote.textContent = text;
    prefillNote.hidden = !text;
  };
  fetch("/signup-prefill")
    .then((response) => (response.ok ? response.json() : null))
    .then((status) => {
      if (!status?.enabled) return;
      prefill.hidden = false;
      document.getElementById("website-hint").textContent =
        "Optional. Give it and we can fill in the rest for you.";
    })
    .catch(() => {});
  prefill.addEventListener("click", async () => {
    const input = form.elements.websiteUrl;
    let url = input.value.trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    input.value = url;
    if (!url || !input.checkValidity()) {
      setError("websiteUrl", MESSAGES.websiteUrl);
      return input.focus();
    }
    setError("websiteUrl", "");
    prefill.disabled = true;
    prefill.classList.add("is-busy");
    say("Reading your website…");
    try {
      const response = await fetch("/signup-prefill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      if (!response.ok) {
        say(
          response.status === 429
            ? "That is enough for now. Fill in your details below."
            : "We could not read that website. Fill in your details below.",
        );
        return;
      }
      const { suggestion } = await response.json();
      // Only empty fields are filled, so nothing typed is ever replaced.
      let filled = 0;
      for (const [name, value] of Object.entries(suggestion)) {
        const target = form.elements[name];
        if (!value || !(target instanceof HTMLElement) || target.value.trim()) {
          continue;
        }
        target.value = value;
        // A choice the list does not have stays unchosen.
        if (target.value !== value) continue;
        filled += 1;
        setError(name, "");
        const field = target.closest(".field");
        field.classList.remove("was-filled");
        void field.offsetWidth;
        field.classList.add("was-filled");
      }
      say(
        filled > 0
          ? `We filled in ${filled} ${filled === 1 ? "detail" : "details"} from your website. Check each one as you go.`
          : "We could not find your details on that page. Fill them in below.",
      );
    } catch {
      say("We could not read that website. Fill in your details below.");
    } finally {
      prefill.disabled = false;
      prefill.classList.remove("is-busy");
    }
  });

  const params = new URLSearchParams(location.search);
  const from = params.get("from") ?? "";
  const source = /^[a-z0-9-]{1,40}$/.test(from) ? from : "";
  // The link a customer showed or sent the business, so we know who to thank.
  const ref = /^[0-9a-f-]{36}$/.test(params.get("ref") ?? "")
    ? params.get("ref")
    : "";

  const requested = params.get("for");
  if (requested && COPY[requested]) form.elements.kind.value = requested;
  showKind(false);

  for (const radio of form.querySelectorAll("input[name=kind]")) {
    radio.addEventListener("change", () => showKind(true));
  }
  form.addEventListener("input", (event) => {
    if (event.target.name) setError(event.target.name, "");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formError.hidden = true;

    // Enter on an earlier step moves on; only the last step sends.
    if (kind() === "organization" && step < STEPS.length) return next();

    const body = { kind: kind() };
    const inputs = [...fields.querySelectorAll("input, select")];
    for (const input of inputs) {
      if (input.disabled || input.type === "file") continue;
      const value = input.value.trim();
      if (value) body[input.name] = value;
    }
    const firstInvalid = firstProblem(inputs);
    if (firstInvalid) {
      if (kind() === "organization") goToStep(stepOf(firstInvalid));
      firstInvalid.focus();
      return;
    }
    if (form.elements.website.value) body.website = form.elements.website.value;
    if (logo && kind() === "organization") body.logo = logo;
    if (source) body.source = source;
    if (ref && kind() === "organization") body.ref = ref;

    button.disabled = true;
    try {
      const response = await fetch("/signups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.status === 400) {
        const result = await response.json().catch(() => ({}));
        const names = result.fields ?? [];
        for (const name of names) {
          const mistyped =
            name === "email" ? emailProblem(form.elements.email.value) : "";
          setError(name, mistyped || (MESSAGES[name] ?? "Check this."));
        }
        if (names.length > 0 && form.elements[names[0]]) {
          if (kind() === "organization") {
            goToStep(stepOf(form.elements[names[0]]));
          }
          form.elements[names[0]].focus();
          return;
        }
      }
      if (!response.ok) throw new Error(`status ${response.status}`);

      const result = await response.json().catch(() => ({}));
      const sentTo = document.getElementById("done-email");
      sentTo.hidden = !result.confirmation;
      sentTo.textContent = `We sent a confirmation to ${body.email}. If you do not see it, check your spam folder.`;
      document.getElementById("done-text").textContent = COPY[kind()].done;
      title.textContent = "Thank you";
      form.hidden = true;
      done.hidden = false;
      done.focus();
    } catch {
      formError.textContent =
        "We could not save that just now. Your details are still here. Try again in a moment.";
      formError.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

// Logo strip on the home page. Stays hidden unless at least one organization has
// been approved. A handful sit in a row; more than that scroll past.
const partnersSection = document.getElementById("partners");
if (partnersSection) {
  const track = document.getElementById("partners-track");
  const SCROLL_FROM = 6;

  const addLogos = (partners, decorative) => {
    for (const partner of partners) {
      const item = document.createElement("li");
      const img = document.createElement("img");
      img.src = partner.logoUrl;
      img.alt = decorative ? "" : partner.name;
      img.loading = "lazy";
      img.decoding = "async";
      item.append(img);
      if (decorative) item.setAttribute("aria-hidden", "true");
      track.append(item);
    }
  };

  fetch("/partners")
    .then((response) => (response.ok ? response.json() : { partners: [] }))
    .then(({ partners = [] }) => {
      if (partners.length === 0) return;
      addLogos(partners, false);
      if (partners.length >= SCROLL_FROM) {
        // A second copy lets the strip loop without a visible jump.
        addLogos(partners, true);
        track.style.setProperty("--ticker-seconds", `${partners.length * 4}s`);
        partnersSection.classList.add("is-scrolling");
      }
      partnersSection.hidden = false;
    })
    .catch(() => {});
}

// Things an admin can change without a release: the contact address and the trust
// signals. The pages work with what is written in the HTML if this fails.
fetch("/site-settings")
  .then((response) => (response.ok ? response.json() : null))
  .then((site) => {
    if (!site) return;
    for (const link of document.querySelectorAll("[data-contact]")) {
      link.hidden = !site.contactEmail;
      link.href = `mailto:${site.contactEmail}`;
      link.textContent = site.contactEmail;
    }
    for (const wrap of document.querySelectorAll("[data-contact-wrap]")) {
      wrap.hidden = !site.contactEmail;
    }

    const slots = document.querySelectorAll("[data-trust]");
    let shown = 0;
    site.trust.forEach((signal, i) => {
      const slot = slots[i];
      if (!slot || !signal.enabled) return;
      slot.querySelector("h3").textContent = signal.title;
      slot.querySelector("p").textContent = signal.text;
      slot.hidden = false;
      shown += 1;
    });
    const section = document.getElementById("trust");
    if (section) section.hidden = shown === 0;
  })
  .catch(() => {});
