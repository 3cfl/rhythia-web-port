(function () {
  "use strict";

  var started = Date.now();
  var logs = [];

  function keep(line) {
    logs.push(Date.now() - started + "ms " + line);
    if (logs.length > 120) logs.shift();
  }

  ["log", "warn", "error", "info"].forEach(function (level) {
    var original = console[level];
    console[level] = function () {
      var args = Array.prototype.map.call(arguments, function (a) {
        if (typeof a === "string") return a;
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      });
      keep("[" + level + "] " + args.join(" ").slice(0, 600));
      return original.apply(console, arguments);
    };
  });

  window.addEventListener("error", function (e) {
    keep("[windowerror] " + (e.message || "") + " @ " + (e.filename || "") + ":" + (e.lineno || 0));
  });
  window.addEventListener("unhandledrejection", function (e) {
    keep("[rejection] " + String((e.reason && e.reason.message) || e.reason));
  });

  function state() {
    var canvas = document.querySelector("canvas");
    var status = document.getElementById("status");
    return {
      t: Date.now() - started,
      title: document.title,
      url: location.href,
      canvas: canvas ? canvas.width + "x" + canvas.height : "no canvas",
      isolated: globalThis.crossOriginIsolated === true,
      sab: typeof SharedArrayBuffer !== "undefined",
      statusVisible: status ? getComputedStyle(status).visibility : "none",
      statusText: status ? status.innerText.replace(/\s+/g, " ").slice(0, 300) : "",
      mods: window.RhythiaMods ? window.RhythiaMods.report() : "no RhythiaMods",
      scripts: Array.prototype.map.call(document.scripts, function (s) { return s.src; }),
      logs: logs.slice(-40)
    };
  }

  function post(body, type, name) {
    var url = "./report" + (name ? "?name=" + encodeURIComponent(name) : "");
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": type },
      body: body
    }).catch(function () {});
  }

  function capture(tag) {
    var canvas = document.querySelector("canvas");
    if (!canvas) return Promise.resolve();
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        try {
          var copy = document.createElement("canvas");
          copy.width = canvas.width;
          copy.height = canvas.height;
          copy.getContext("2d").drawImage(canvas, 0, 0);
          var data = copy.toDataURL("image/png");
          post(atob(data.split(",")[1]), "application/octet-stream", tag).then(resolve);
        } catch (err) {
          keep("[capture] " + err.message);
          resolve();
        }
      });
    });
  }

  function tick(seconds) {
    post(JSON.stringify(state()), "application/json");
    return capture("shot-" + seconds + "s");
  }

  function run() {
    [8, 20, 35, 50].forEach(function (seconds) {
      setTimeout(function () { tick(seconds); }, seconds * 1000);
    });
  }

  if (document.readyState === "complete") run();
  else window.addEventListener("load", run);
})();
