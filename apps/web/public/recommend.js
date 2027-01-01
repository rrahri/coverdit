// The page where someone signed in adds a business that is not on Coverdit,
// then shows its staff a card with a code to scan, or sends them the link. The
// same as the app's "Invite a business" screen. Wrapped in a function because
// page scripts share one scope.
(() => {
  const $ = (id) => document.getElementById(id);
  // The same three lines as INVITE_POINTS in packages/shared.
  const POINTS = [
    "Givers prepay for items on your menu.",
    "A neighbor picks one up with a code.",
    "You are paid for every item. It is free to join.",
  ];
  // The same sign-in the Give, wall and business pages keep.
  const TOKEN = "coverdit.session";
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
      } catch {
        // Private browsing: the sign-in lasts for this visit only.
        memory[key] = value;
      }
    },
  };
  const memory = {};
  const token = () => store.get(TOKEN) ?? memory[TOKEN] ?? null;

  async function call(path, body) {
    try {
      const response = await fetch(path, {
        method: body ? "POST" : "GET",
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          ...(token() ? { authorization: `Bearer ${token()}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      // A session that has ended is forgotten, so the page asks again.
      if (response.status === 401 && path !== "/auth/sign-in") {
        store.set(TOKEN, null);
        memory[TOKEN] = null;
      }
      return { ok: response.ok, status: response.status, data };
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  }

  const show = (id, on) => {
    $(id).hidden = !on;
  };
  const fail = (id, text) => {
    $(id).textContent = text;
    show(id, true);
  };

  let creating = true;
  let invite = null;

  function render() {
    const signedIn = Boolean(token());
    show("rec-account", !signedIn);
    show("rec-form", signedIn && !invite);
    show("rec-card-part", signedIn && Boolean(invite));
    show("rec-intro", !invite);
  }

  $("rec-account-switch").addEventListener("click", () => {
    creating = !creating;
    $("rec-account-title").textContent = creating
      ? "Create your account"
      : "Sign in";
    $("rec-account-go").textContent = creating
      ? "Create my account"
      : "Sign in";
    $("rec-account-switch").textContent = creating
      ? "I already have an account"
      : "I need an account";
    $("rec-password").autocomplete = creating
      ? "new-password"
      : "current-password";
    show("rec-account-error", false);
  });

  $("rec-account").addEventListener("submit", async (event) => {
    event.preventDefault();
    show("rec-account-error", false);
    const email = $("rec-email").value.trim();
    const password = $("rec-password").value;
    // A slip such as ".con" is only caught for a new account.
    const problem = window.coverditEmailProblem?.(email, creating) ?? "";
    if (!email || problem) {
      return fail(
        "rec-account-error",
        problem || "Enter an email address, like you@example.org.",
      );
    }
    if (password.length < 8) {
      return fail(
        "rec-account-error",
        "Use a password of at least 8 characters.",
      );
    }
    const result = await call("/auth/sign-in", {
      provider: "password",
      email,
      password,
      create: creating,
    });
    if (!result.ok) {
      const { error } = result.data;
      return fail(
        "rec-account-error",
        error === "email_in_use"
          ? "That email already has an account. Choose “I already have an account”."
          : error === "invalid_credentials"
            ? "That email and password do not match."
            : error === "account_hidden"
              ? "This account cannot be used. Write to us if you think that is a mistake."
              : "That did not work. Please try again.",
      );
    }
    store.set(TOKEN, result.data.token);
    store.set("coverdit.email", result.data.account.email);
    $("rec-password").value = "";
    render();
    $("rec-name").focus();
  });

  $("rec-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    show("rec-error", false);
    const businessName = $("rec-name").value.trim();
    if (!businessName) {
      return fail("rec-error", "Enter the name of the business.");
    }
    const result = await call("/suggestions", {
      businessName,
      address: $("rec-address").value.trim(),
      note: $("rec-note").value.trim(),
    });
    if (result.status === 401) return render();
    if (!result.ok) {
      return fail(
        "rec-error",
        result.status === 429
          ? "That is all we can take from you today. Please try the rest tomorrow."
          : result.status === 404
            ? "Inviting a business is switched off right now."
            : "That did not send. Please try again.",
      );
    }
    invite = { ...result.data, name: businessName };
    $("rec-qr").src = `/qr/invite/${invite.id}`;
    show("rec-email-form", Boolean(invite.canEmail));
    show("rec-sent", false);
    show("rec-email-note", false);
    $("rec-share-note").textContent = "";
    $("rec-to").value = "";
    $("rec-form").reset();
    render();
    $("rec-card-part").scrollIntoView({ block: "start" });
  });

  $("rec-share").addEventListener("click", async () => {
    const text = `${$("rec-headline").textContent} Sign up ${invite.name} in about 5 minutes: ${invite.link}`;
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(invite.link);
      $("rec-share-note").textContent =
        "The link is copied. Paste it in a message.";
    } catch {
      // Closing the share sheet is not a failure; with no way to copy, show it.
      if (!navigator.share) $("rec-share-note").textContent = invite.link;
    }
  });

  const EMAIL_PROBLEMS = {
    invalid_email: "Check that email address.",
    already_sent: "The link has already been emailed for this business.",
    cannot_email:
      "We can't email that address. Show the code or share the link instead.",
    too_many:
      "That is all the emails we can send for you today. Show the code or share the link instead.",
  };

  $("rec-email-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    show("rec-email-note", false);
    const email = $("rec-to").value.trim().toLowerCase();
    const problem = window.coverditEmailProblem?.(email, true) ?? "";
    if (!email || problem) {
      return fail(
        "rec-email-note",
        problem || "Enter the email address to send the link to.",
      );
    }
    const result = await call(`/suggestions/${invite.id}/email`, { email });
    if (result.status === 401) return render();
    if (!result.ok) {
      return fail(
        "rec-email-note",
        EMAIL_PROBLEMS[result.data.error] ??
          "We could not send that email. Show the code or share the link instead.",
      );
    }
    show("rec-email-form", false);
    $("rec-sent").textContent = `Sent. The link is on its way to ${email}.`;
    show("rec-sent", true);
  });

  $("rec-another").addEventListener("click", () => {
    invite = null;
    render();
    $("rec-name").focus();
  });

  $("rec-points").replaceChildren(
    ...POINTS.map((point) =>
      Object.assign(document.createElement("li"), { textContent: point }),
    ),
  );
  // The headline is the admin's to change.
  fetch("/app-config")
    .then((response) => response.json())
    .then((config) => {
      const headline = config?.settings?.business?.inviteHeadline;
      if (headline) $("rec-headline").textContent = headline;
    })
    .catch(() => {});
  render();
})();
