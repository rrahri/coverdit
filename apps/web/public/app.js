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
    lede: "Joining is free. We will write to you with the next steps to open your wall.",
    button: "Sign up my organization",
    done: "We will write to you with the next steps to open your wall.",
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
  organizationName: "Enter the name of your business or group.",
  contactName: "Enter your name.",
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

  const requested = new URLSearchParams(location.search).get("for");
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
      if (input.disabled) continue;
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
