"use strict";
(() => {
  const version = "4.2c";
  const schema = "true-vector-library/1";
  const feetPerMetre = 3.280839895;
  const copy = value => JSON.parse(JSON.stringify(value));
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const validTarget = t => isObject(t) && typeof t.name === "string" &&
    Number.isFinite(t.lat) && Math.abs(t.lat) <= 90 && Number.isFinite(t.lon) &&
    Math.abs(t.lon) <= 180 && (t.elevation == null || Number.isFinite(t.elevation));
  const validAngle = value => value === null || Number.isFinite(value) && value >= 2.6 && value <= 6;
  const validRoute = targets => Array.isArray(targets) && targets.length >= 1 &&
    targets.length <= 5 && targets.every(validTarget);

  function validate(data) {
    if (!isObject(data) || data.schema !== schema || !["targets", "routes", "backup"].includes(data.kind))
      throw Error("Choose a True Vector library export");
    if (!Array.isArray(data.targets) || !data.targets.every(validTarget)) throw Error("Invalid target data");
    if (!Array.isArray(data.routes) || !data.routes.every(r => isObject(r) &&
        typeof r.name === "string" && r.name.trim() && validRoute(r.targets) && validAngle(r.angle)))
      throw Error("Invalid route, waypoint or glide angle");
    const names = data.routes.map(r => r.name);
    if (new Set(names).size !== names.length) throw Error("Duplicate route names in file");
    if (data.kind === "backup" && (!isObject(data.settings) || !validAngle(data.settings.angle) ||
        data.settings.angle === null || !Number.isFinite(data.settings.flash) || data.settings.flash < 0))
      throw Error("Invalid backup settings");
    return data;
  }

  // Escape spreadsheet formula prefixes and reverse that escape on import.
  function csvCell(value) {
    let str = String(value ?? "");
    if (typeof value === "string" && (/^[\s]*[=+\-@\t\r\n]/.test(str) || str.startsWith("'"))) str = "'" + str;
    return '"' + str.replaceAll('"', '""') + '"';
  }

  function csv(rows) {
    return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  function readCsv(input) {
    const rows = [];
    let row = [], field = "", quoted = false, closed = false;
    const push = () => { row.push(field.startsWith("'") ? field.slice(1) : field); field = ""; closed = false; };
    const end = () => { push(); if (row.some(Boolean)) rows.push(row); row = []; };
    const text = input.replace(/^\uFEFF/, "");
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch !== '"') field += ch;
        else if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (ch === ",") push();
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; end(); }
      else if (ch === '"' && !field && !closed) quoted = true;
      else if (closed || ch === '"') throw Error("Malformed CSV field");
      else field += ch;
    }
    if (quoted) throw Error("Unclosed CSV quote");
    if (row.length || field || closed) end();
    return rows;
  }

  const columns = ["kind", "route", "position", "glide_deg", "name", "latitude", "longitude", "elevation_ft", "path", "sequence"];
  function libraryCsv(data) {
    const waypoint = t => [t.name, t.lat, t.lon, t.elevation, t.path, t.sequence];
    return csv([columns, ...data.targets.map(t => ["target", "", "", "", ...waypoint(t)]),
      ...data.routes.flatMap(r => r.targets.map((t, i) => ["route", r.name, i + 1, r.angle, ...waypoint(t)]))]);
  }

  function parseLibraryCsv(text) {
    const [header, ...rows] = readCsv(text);
    if (header?.join(",") !== columns.join(",")) throw Error("Expected the True Vector CSV header");
    const targets = [], routes = new Map();
    const number = value => value.trim() ? Number(value) : NaN;
    for (const row of rows) {
      if (row.length !== columns.length) throw Error("Wrong number of CSV columns");
      const [kind, routeName, position, glide, name, lat, lon, elevation, path, sequence] = row;
      const t = {name, lat:number(lat), lon:number(lon), elevation:elevation === "" ? null : number(elevation)};
      if (path) t.path = path;
      if (sequence) t.sequence = sequence.padStart(3, "0");
      if (kind === "target") { targets.push(t); continue; }
      if (kind !== "route") throw Error("Unknown CSV record kind");
      const angle = glide === "" ? null : number(glide);
      if (!routes.has(routeName)) routes.set(routeName, {name:routeName, angle, targets:[]});
      const route = routes.get(routeName);
      if (route.angle !== angle || number(position) !== route.targets.length + 1) throw Error("Inconsistent route angle or waypoint order");
      route.targets.push(t);
    }
    return validate({schema, kind:routes.size ? "routes" : "targets", targets, routes:[...routes.values()]});
  }

  function merge(existing, incoming) {
    const targets = copy(existing.targets);
    const routes = copy(existing.routes);
    const changes = [];
    for (const target of incoming.targets) {
      const same = targets.find(t => t.name === target.name && t.lat === target.lat &&
        t.lon === target.lon && (t.elevation ?? null) === (target.elevation ?? null));
      if (same && Object.keys(target).every(key => JSON.stringify(same[key]) === JSON.stringify(target[key]))) {
        changes.push("Target already present: " + target.name);
        continue;
      }
      targets.push(copy(target));
      changes.push("Add target: " + target.name + (same || existing.targets.some(t => t.name === target.name) ? " (separate record)" : ""));
    }
    for (const route of incoming.routes) {
      let name = route.name, suffix = 2;
      while (routes.some(r => r.name === name)) name = route.name + " (import " + suffix++ + ")";
      routes.push({...copy(route), name});
      changes.push("Add route: " + name);
    }
    return {targets, routes, changes};
  }

  const xml = value => String(value ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "").replace(/[&<>"']/g,
    ch => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"})[ch]);
  const iso = time => new Date(time).toISOString();

  function trackKml(track) {
    const description = "GPS altitude is browser-reported ellipsoid height when available. Intended route elevations are entered in feet AMSL. KML absolute height is interpreted as sea-level height. GPS values are written without datum conversion, so the displayed height may be offset. Missing height is placed on terrain.";
    const route = track.intended.targets;
    const point = (name, lon, lat, alt, style, time) =>
      "<Placemark><name>" + xml(name) + "</name><styleUrl>#" + style + "</styleUrl>" +
      (time == null ? "" : "<TimeStamp><when>" + iso(time) + "</when></TimeStamp>") +
      "<Point><altitudeMode>" + (alt == null ? "clampToGround" : "absolute") +
      "</altitudeMode><coordinates>" + [lon, lat, alt ?? 0].join(",") + "</coordinates></Point></Placemark>";
    const actual = [];
    let segment = [];
    function flush() {
      if (segment.length === 1) {
        const s = segment[0];
        actual.push(point("Recorded fix", s.longitude, s.latitude, s.altitude, "actual", s.timestamp));
      } else if (segment.length > 1) {
        actual.push('<Placemark><name>Recorded segment</name><styleUrl>#actual</styleUrl><gx:Track><altitudeMode>' +
          (segment[0].altitude == null ? "clampToGround" : "absolute") + "</altitudeMode>" +
          segment.map(s => "<when>" + iso(s.timestamp) + "</when>").join("") +
          segment.map(s => "<gx:coord>" + [s.longitude, s.latitude, s.altitude ?? 0].join(" ") + "</gx:coord>").join("") +
          "</gx:Track></Placemark>");
      }
      segment = [];
    }
    for (const s of track.samples) {
      const prior = segment.at(-1);
      if (prior && (s.gap || s.timestamp - prior.timestamp >= 15000 || (prior.altitude == null) !== (s.altitude == null))) flush();
      segment.push(s);
    }
    flush();
    const planned = route.map(t => point(t.name, t.lon, t.lat, t.elevation == null ? null : t.elevation / feetPerMetre, "intended"));
    for (let i = 1; i < route.length; i++) {
      const leg = route.slice(i - 1, i + 1), elevated = leg.every(t => Number.isFinite(t.elevation));
      planned.push('<Placemark><name>Intended leg ' + i + '</name><styleUrl>#intended</styleUrl><LineString><altitudeMode>' +
        (elevated ? "absolute" : "clampToGround") + "</altitudeMode><coordinates>" +
        leg.map(t => [t.lon, t.lat, elevated ? t.elevation / feetPerMetre : 0].join(",")).join(" ") +
        "</coordinates></LineString></Placemark>");
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>' +
      xml(track.name) + "</name><description>" + xml(description) + "</description>" +
      '<Style id="intended"><LineStyle><color>ffffcc00</color><width>3</width></LineStyle><IconStyle><color>ffffcc00</color></IconStyle></Style>' +
      '<Style id="actual"><LineStyle><color>ff00a5ff</color><width>4</width></LineStyle><IconStyle><color>ff00a5ff</color></IconStyle></Style>' +
      "<Folder><name>Intended route</name>" + planned.join("") + "</Folder><Folder><name>Recorded track</name>" + actual.join("") + "</Folder></Document></kml>";
  }

  const api = {version, schema, copy, validTarget, validRoute, validAngle, validate, csv, readCsv, libraryCsv, parseLibraryCsv, merge, trackKml, iso};
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.TrueVectorData = api;
})();
