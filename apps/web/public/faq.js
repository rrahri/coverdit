// The FAQ page: shows one audience's questions at a time. Without this script every
// part stays on the page, one after another. Wrapped in a function because page
// scripts share one global scope.
(() => {
  const who = document.getElementById("faq-who");
  const parts = [...document.querySelectorAll(".faq-part")];
  if (!who || parts.length === 0) return;

  const chosen = () => who.querySelector("input:checked").value;
  const show = (name, animate) => {
    for (const part of parts) {
      part.hidden = part.dataset.who !== name;
      part.classList.toggle("swap", animate && !part.hidden);
    }
  };
  // A link such as /faq#donors opens on that part.
  const fromAddress = () => {
    const name = location.hash.slice(1);
    const radio = who.querySelector(`input[value="${CSS.escape(name)}"]`);
    if (radio) radio.checked = true;
    show(chosen(), false);
  };

  who.hidden = false;
  who.addEventListener("change", () => {
    const name = chosen();
    history.replaceState(null, "", `#${name}`);
    show(name, true);
  });
  addEventListener("hashchange", fromAddress);
  fromAddress();
})();
