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
  address: "Enter the street address.",
  city: "Enter the city.",
  state: "Choose a state.",
  postalCode: "Enter a 5-digit ZIP code.",
  websiteUrl: "Enter the full address, starting with https://",
};

const form = document.getElementById("signup-form");
if (form) {
  const fields = document.getElementById("signup-fields");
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
    if (animate) {
      fields.classList.remove("swap");
      void fields.offsetWidth;
      fields.classList.add("swap");
    }
  };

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

  const params = new URLSearchParams(location.search);
  const from = params.get("from") ?? "";
  const source = /^[a-z0-9-]{1,40}$/.test(from) ? from : "";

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

    const body = { kind: kind() };
    let firstInvalid = null;
    for (const input of fields.querySelectorAll("input, select")) {
      if (input.disabled || input.type === "file") continue;
      const value = input.value.trim();
      const bad =
        (input.required && !value) || (value && !input.checkValidity());
      setError(input.name, bad ? (MESSAGES[input.name] ?? "Check this.") : "");
      if (bad && !firstInvalid) firstInvalid = input;
      if (value) body[input.name] = value;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    if (form.elements.website.value) body.website = form.elements.website.value;
    if (logo && kind() === "organization") body.logo = logo;
    if (source) body.source = source;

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
          setError(name, MESSAGES[name] ?? "Check this.");
        }
        if (names.length > 0 && form.elements[names[0]]) {
          form.elements[names[0]].focus();
          return;
        }
      }
      if (!response.ok) throw new Error(`status ${response.status}`);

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
