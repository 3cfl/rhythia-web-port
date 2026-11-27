(function () {
  if (window.RhythiaRhmImport) return;
  window.RhythiaRhmImport = true;

  const endpoint = new URL("/rhythia-web/build/rhm", location.origin);

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Import .rhm";
  button.title = "Import a modern Rhythia .rhm map, or drop one anywhere on the page";
  Object.assign(button.style, {
    position: "fixed",
    right: "14px",
    bottom: "14px",
    zIndex: "10000",
    padding: "8px 14px",
    border: "1px solid #b06bff",
    borderRadius: "6px",
    background: "rgba(20, 8, 30, 0.88)",
    color: "#e8d9ff",
    font: "13px/1.2 Ubuntu, Lato, system-ui, sans-serif",
    cursor: "pointer",
    letterSpacing: "0.03em",
  });

  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".rhm";
  input.style.display = "none";

  const toast = document.createElement("div");
  Object.assign(toast.style, {
    position: "fixed",
    left: "50%",
    bottom: "24px",
    transform: "translateX(-50%)",
    zIndex: "10000",
    padding: "10px 16px",
    borderRadius: "6px",
    background: "rgba(20, 8, 30, 0.94)",
    border: "1px solid #b06bff",
    color: "#f2e9ff",
    font: "13px/1.35 Ubuntu, Lato, system-ui, sans-serif",
    maxWidth: "70vw",
    textAlign: "center",
    display: "none",
  });

  function say(message, colour) {
    toast.textContent = message;
    toast.style.borderColor = colour || "#b06bff";
    toast.style.display = "block";
  }

  async function upload(file) {
    if (!file) return;
    if (!/\.rhm$/i.test(file.name)) {
      say("That is not an .rhm file.", "#ff6b6b");
      return;
    }
    say("Importing " + file.name + "…");
    try {
      const response = await fetch(endpoint, { method: "POST", body: file });
      if (!response.ok) {
        say("Import failed: " + (await response.text()).trim(), "#ff6b6b");
        return;
      }
      const result = await response.json();
      say("Added " + result.name + " (" + result.notes + " notes). Reloading…", "#7dffb0");
      setTimeout(() => location.reload(), 1600);
    } catch (error) {
      say("Import failed: " + error.message, "#ff6b6b");
    }
  }

  button.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    upload(input.files[0]);
    input.value = "";
  });

  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => {
    if (!event.dataTransfer || !event.dataTransfer.files.length) return;
    if (!Array.from(event.dataTransfer.files).some((file) => /\.rhm$/i.test(file.name))) return;
    event.preventDefault();
    upload(Array.from(event.dataTransfer.files).find((file) => /\.rhm$/i.test(file.name)));
  });

  const mount = () => {
    document.body.appendChild(button);
    document.body.appendChild(input);
    document.body.appendChild(toast);
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();