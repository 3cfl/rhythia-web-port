(function () {
  "use strict";

  var API_VERSION = 1;
  var MAX_MEMORY = 16 * 1024 * 1024;
  var PALETTE_SIZE = 9;
  var HOST_IMPORTS = ["log", "set_note_color", "set_window_scale", "get_time_ms"];
  var GAMEPLAY_IMPORTS = ["set_window_scale"];

  var state = {
    mods: [],
    palette: new Array(PALETTE_SIZE).fill(null),
    windowScale: 1000,
    log: [],
    ready: false,
    error: ""
  };

  function byte(value) {
    var n = Math.round(Number(value) || 0);
    if (n < 0) return 0;
    if (n > 255) return 255;
    return n;
  }

  function decode(instance, ptr, len) {
    var memory = instance.exports.memory;
    if (!memory || !(memory.buffer instanceof ArrayBuffer)) return "";
    var bytes = new Uint8Array(memory.buffer, ptr >>> 0, len >>> 0);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function addLog(modId, text) {
    var line = modId + ": " + text;
    state.log.push(line);
    if (state.log.length > 200) state.log.shift();
    if (window.console && console.log) console.log("[mod] " + line);
  }

  function buildImports(modId, instanceRef) {
    return {
      host: {
        log: function (ptr, len) {
          var instance = instanceRef.instance;
          if (!instance) return;
          addLog(modId, decode(instance, ptr, len));
        },
        set_note_color: function (index, r, g, b) {
          var slot = index | 0;
          if (slot < 0 || slot >= PALETTE_SIZE) return;
          state.palette[slot] = [byte(r), byte(g), byte(b)];
        },
        set_window_scale: function (permille) {
          var value = permille | 0;
          if (value < 250 || value > 4000) return;
          state.windowScale = value;
        },
        get_time_ms: function () {
          return Date.now() | 0;
        }
      }
    };
  }

  function inspect(module, mod) {
    var imports = WebAssembly.Module.imports(module);
    var used = [];
    for (var i = 0; i < imports.length; i++) {
      var entry = imports[i];
      if (entry.module !== "host") throw new Error("imports from \"" + entry.module + "\" are not allowed");
      if (HOST_IMPORTS.indexOf(entry.name) === -1) throw new Error("unknown host import \"" + entry.name + "\"");
      if (entry.kind !== "function") throw new Error("host import \"" + entry.name + "\" must be a function");
      if (GAMEPLAY_IMPORTS.indexOf(entry.name) !== -1) used.push(entry.name);
    }
    var exports = WebAssembly.Module.exports(module).map(function (e) { return e.name; });
    if (exports.indexOf("on_frame") === -1) throw new Error("missing on_frame export");
    if (exports.indexOf("memory") === -1) throw new Error("missing memory export");
    if (exports.indexOf("api_version") !== -1) {
      mod.versionProbe = true;
    }
    mod.usesGameplay = used.length > 0;
    if (used.length > 0 && mod.cosmetic) {
      mod.undeclared = true;
    }
    return mod;
  }

  function checkMemory(instance, mod) {
    var memory = instance.exports.memory;
    if (!memory) return;
    if (memory.buffer.byteLength > MAX_MEMORY) throw new Error("memory above 16 MiB");
    mod.memoryBytes = memory.buffer.byteLength;
  }

  async function loadMod(entry) {
    var mod = {
      id: entry.id,
      name: entry.id,
      cosmetic: true,
      usesGameplay: false,
      undeclared: false,
      error: "",
      memoryBytes: 0,
      instance: null
    };

    try {
      var base = "mods/" + entry.id + "/";
      var manifestRes = await fetch(base + "manifest.json", { cache: "no-store" });
      if (!manifestRes.ok) throw new Error("manifest " + manifestRes.status);
      var manifest = await manifestRes.json();

      if (manifest.id !== entry.id) throw new Error("manifest id does not match directory");
      if (!manifest.entry || manifest.entry.indexOf("..") !== -1) throw new Error("unsafe entry path");
      if (manifest.api !== API_VERSION) throw new Error("api " + manifest.api + " is not " + API_VERSION);

      mod.name = manifest.name || manifest.id;
      mod.cosmetic = manifest.cosmetic !== false;

      var wasmRes = await fetch(base + manifest.entry, { cache: "no-store" });
      if (!wasmRes.ok) throw new Error("wasm " + wasmRes.status);
      var module = await WebAssembly.compile(await wasmRes.arrayBuffer());

      inspect(module, mod);
      var ref = { instance: null };
      var instance = await WebAssembly.instantiate(module, buildImports(mod.id, ref));
      ref.instance = instance;
      checkMemory(instance, mod);
      if (instance.exports.api_version) {
        var reported = instance.exports.api_version() | 0;
        if (reported !== API_VERSION) throw new Error("api " + reported + " is not " + API_VERSION);
      }
      mod.instance = instance;
    } catch (err) {
      mod.error = String(err && err.message ? err.message : err);
      mod.instance = null;
    }

    state.mods.push(mod);
    return mod;
  }

  async function load() {
    try {
      var res = await fetch("mods/index.json", { cache: "no-store" });
      if (!res.ok) throw new Error("index " + res.status);
      var index = await res.json();
      var entries = index.mods || [];
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (!entry || !entry.id) continue;
        if (entry.enabled === false) {
          state.mods.push({ id: entry.id, name: entry.id, cosmetic: true, usesGameplay: false, disabled: true, error: "", memoryBytes: 0 });
          continue;
        }
        await loadMod(entry);
      }
    } catch (err) {
      state.error = String(err && err.message ? err.message : err);
    }
    state.ready = true;
    return state;
  }

  function activeMods() {
    return state.mods.filter(function (m) { return !m.disabled && !m.error; });
  }

  function frame(now) {
    var mods = activeMods();
    var ms = now | 0;
    for (var i = 0; i < mods.length; i++) {
      var mod = mods[i];
      if (!mod.instance) continue;
      try {
        mod.instance.exports.on_frame(ms);
      } catch (err) {
        mod.error = String(err && err.message ? err.message : err);
        mod.instance = null;
      }
    }
  }

  function report() {
    var mods = state.mods.map(function (m) {
      return {
        id: m.id,
        name: m.name,
        cosmetic: m.cosmetic,
        usesGameplay: !!m.usesGameplay,
        undeclared: !!m.undeclared,
        disabled: !!m.disabled,
        error: m.error || "",
        memoryBytes: m.memoryBytes || 0
      };
    });
    var unranked = activeMods().some(function (m) { return m.usesGameplay || m.undeclared; });
    return JSON.stringify({
      ready: state.ready,
      error: state.error,
      mods: mods,
      palette: state.palette,
      windowScale: state.windowScale,
      unranked: unranked,
      log: state.log.slice(-40)
    });
  }

  window.RhythiaMods = {
    load: load,
    frame: frame,
    report: report,
    get windowScale() { return state.windowScale; },
    get unranked() {
      return activeMods().some(function (m) { return m.usesGameplay || m.undeclared; });
    }
  };

  if (document.readyState === "complete" || document.readyState === "interactive") {
    load();
  } else {
    window.addEventListener("DOMContentLoaded", load);
  }
})();