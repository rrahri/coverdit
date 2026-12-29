// Offers matching addresses while someone types a street address, and fills in the
// city, state and ZIP when they pick one. Typing the whole address by hand still
// works; this only saves time. Wrapped in a function because page scripts share one
// global scope.
(() => {
  const input = document.getElementById("address");
  if (!input) return;
  const form = input.form;
  const WAIT_MS = 250;
  const MIN_LETTERS = 3;

  const list = document.createElement("ul");
  list.id = "address-options";
  list.className = "suggest";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Matching addresses");
  list.hidden = true;
  const status = document.createElement("span");
  status.className = "sr-only";
  status.setAttribute("role", "status");
  input.after(list, status);
  input.parentElement.classList.add("has-suggest");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");

  let options = [];
  let active = -1;
  let timer = 0;
  let asked = 0;

  const close = () => {
    list.hidden = true;
    active = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };

  const mark = (index) => {
    active = index;
    [...list.children].forEach((item, i) => {
      item.setAttribute("aria-selected", String(i === index));
    });
    if (index >= 0) {
      input.setAttribute("aria-activedescendant", list.children[index].id);
      list.children[index].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  };

  const set = (name, value) => {
    const field = form.elements[name];
    if (!field || !value) return;
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const pick = (option) => {
    set("address", option.address);
    set("city", option.city);
    set("state", option.state);
    set("postalCode", option.postalCode);
    close();
    status.textContent = `Filled in ${option.address}, ${option.city}, ${option.state}.`;
    // On to the first thing still empty, usually the ZIP or the next question.
    // A street with no building number yet: stay here so they can add it.
    const next = /^\d/.test(option.address)
      ? ["postalCode", "city", "state"]
          .map((name) => form.elements[name])
          .find((field) => field && !field.value)
      : null;
    (next ?? input).focus();
    if (!next) input.setSelectionRange(0, 0);
  };

  const show = (found) => {
    options = found;
    list.replaceChildren(
      ...found.map((option, i) => {
        const item = document.createElement("li");
        item.id = `address-option-${i}`;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", "false");
        const street = document.createElement("strong");
        street.textContent = option.address;
        const place = document.createElement("span");
        place.textContent = `${option.city}, ${option.state} ${option.postalCode}`;
        item.append(street, place);
        // mousedown, not click: the field must not lose focus and close the list first.
        item.addEventListener("mousedown", (event) => {
          event.preventDefault();
          pick(option);
        });
        return item;
      }),
    );
    list.hidden = found.length === 0;
    input.setAttribute("aria-expanded", String(found.length > 0));
    active = -1;
    status.textContent =
      found.length === 0
        ? ""
        : `${found.length} matching ${found.length === 1 ? "address" : "addresses"}. Use the arrow keys to choose.`;
  };

  const ask = async () => {
    const query = input.value.trim();
    if (query.length < MIN_LETTERS) return show([]);
    const mine = ++asked;
    try {
      const response = await fetch(
        `/address-suggest?q=${encodeURIComponent(query)}`,
      );
      const body = response.ok ? await response.json() : { suggestions: [] };
      // A slower, older answer must not replace a newer one.
      if (mine === asked && document.activeElement === input) {
        show(body.suggestions ?? []);
      }
    } catch {
      if (mine === asked) show([]);
    }
  };

  input.addEventListener("input", (event) => {
    // Filling the field from a pick fires this too; only real typing should search.
    if (!event.isTrusted) return;
    clearTimeout(timer);
    timer = setTimeout(ask, WAIT_MS);
  });

  input.addEventListener("keydown", (event) => {
    if (list.hidden) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      // Down from the last, or up from the first, goes back to the typed text.
      const count = options.length;
      const next =
        event.key === "ArrowDown"
          ? active + 1 >= count
            ? -1
            : active + 1
          : active < 0
            ? count - 1
            : active - 1;
      mark(next);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      pick(options[active]);
    } else if (event.key === "Escape") {
      close();
    }
  });

  input.addEventListener("blur", () => {
    clearTimeout(timer);
    asked++;
    close();
  });
})();
