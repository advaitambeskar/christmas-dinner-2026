import { api } from "/app.js";

const $ = (id) => document.getElementById(id);
const form = $("add-item");
const message = $("items-message");

function show(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

function render({ items, coming }) {
  const open = items.filter((item) => !item.by).length;
  $("items-open").textContent = open ? `${open} still open. Each one needs just one person.` : "Everything is taken. You can still add something else.";
  $("items-reply-first").hidden = coming;
  form.hidden = !coming;
  $("item-list").replaceChildren(...items.map((item) => row(item, coming)));
}

function row(item, coming) {
  const li = document.createElement("li");
  const what = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = item.name;
  what.append(name);
  li.append(what);

  if (item.by) {
    li.className = item.mine ? "mine" : "taken";
    const who = document.createElement("p");
    who.textContent = item.mine ? "You’re bringing this" : `${item.by} is bringing this`;
    what.append(who);
  }
  if (coming && (item.mine || !item.by)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.item = item.id;
    button.textContent = item.mine ? "I can’t" : "I’ll bring it";
    button.setAttribute("aria-label", `${button.textContent}: ${item.name}`);
    button.addEventListener("click", () => {
      button.disabled = true;
      change(item.mine ? "DELETE" : "PUT", `/api/items/${item.id}/claim`, undefined,
        item.mine ? `You’re no longer bringing ${item.name}.` : `You’re bringing ${item.name}.`);
    });
    li.append(button);
  }
  return li;
}

async function change(method, path, body, done) {
  const focused = document.activeElement?.dataset.item;
  try {
    render(await api(method, path, body));
    show(done);
    return true;
  } catch (error) {
    await refresh(); // Show who has it now.
    show(error.message, true);
    return false;
  } finally {
    if (focused) document.querySelector(`[data-item="${focused}"]`)?.focus();
  }
}

async function refresh() {
  try {
    render(await api("GET", "/api/items"));
    show("");
  } catch (error) {
    show(error.message, true);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  const name = form.item.value.trim();
  if (await change("POST", "/api/items", { name }, `You’re bringing ${name}.`)) form.reset();
  button.disabled = false;
});

document.addEventListener("party:updated", refresh);
// Friends claim things while this page is open in the background.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !$("party").hidden) refresh();
});
// The page may have finished loading before this file did.
if (!$("party").hidden) refresh();
