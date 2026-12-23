const $ = (id) => document.getElementById(id);
const rsvpForm = $("rsvp");

// The invite link looks like https://example.com/#invite=CODE. Browsers never send the
// part after # to the server, so the code stays out of request logs.
function readInviteFromLink() {
  const code = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (code) localStorage.setItem("invite-code", code);
}

function guestId() {
  let id = localStorage.getItem("guest-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("guest-id", id);
  }
  return id;
}

export async function api(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Invite-Code": encodeURIComponent(localStorage.getItem("invite-code") ?? ""),
        "X-Guest-Id": guestId(),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error ?? "Something went wrong. Please try again.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("error", isError);
}

function showDetail(id, value) {
  $(id).textContent = value ?? "To be confirmed";
  $(id).classList.toggle("unset", !value);
}

function render({ event, rsvps }) {
  $("title").textContent = document.title = event.title;
  for (const id of ["date", "time", "place"]) showDetail(id, event[id]);

  const coming = rsvps.filter((r) => r.coming).length;
  $("count").textContent = rsvps.length ? `${coming} coming so far` : "No replies yet";
  $("guests").replaceChildren(...rsvps.map(guestRow));
  $("save").textContent = rsvps.some((r) => r.mine) ? "Update reply" : "Send reply";
  document.dispatchEvent(new Event("party:updated"));
}

function guestRow({ name, coming, allergies, mine }) {
  const row = document.createElement("li");
  const who = document.createElement("strong");
  who.textContent = mine ? `${name} (you)` : name;
  row.append(who);
  if (!coming) {
    row.className = "away";
    row.append(" can’t come");
  } else if (allergies) {
    const note = document.createElement("p");
    note.textContent = `Allergies or doesn’t eat: ${allergies}`;
    row.append(note);
  }
  return row;
}

function fillForm(mine) {
  if (!mine) return;
  rsvpForm.name.value = mine.name;
  rsvpForm.allergies.value = mine.allergies;
  rsvpForm.coming.value = mine.coming ? "yes" : "no";
  toggleAllergies();
}

function toggleAllergies() {
  $("allergies-field").hidden = rsvpForm.coming.value === "no";
}

async function load() {
  $("invite").hidden = true;
  showMessage($("status"), "Loading…");
  try {
    if (!localStorage.getItem("invite-code")) {
      $("invite").hidden = false;
      return showMessage($("status"), "");
    }
    const party = await api("GET", "/api/party");
    render(party);
    fillForm(party.rsvps.find((r) => r.mine));
    $("party").hidden = false;
    showMessage($("status"), "");
  } catch (error) {
    if (error.status === 401) $("invite").hidden = false;
    showMessage($("status"), error.message, true);
  }
}

$("invite").addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem("invite-code", $("code").value.trim());
  load();
});

rsvpForm.addEventListener("change", toggleAllergies);

rsvpForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const coming = rsvpForm.coming.value === "yes";
  $("save").disabled = true;
  showMessage($("form-message"), "Saving…");
  try {
    render(await api("PUT", "/api/rsvp", {
      name: rsvpForm.name.value,
      coming,
      allergies: coming ? rsvpForm.allergies.value : "",
    }));
    showMessage($("form-message"), "Your reply is saved. You can change it here any time.");
  } catch (error) {
    showMessage($("form-message"), error.message, true);
  } finally {
    $("save").disabled = false;
  }
});

window.addEventListener("hashchange", () => {
  readInviteFromLink();
  load();
});

readInviteFromLink();
load();
