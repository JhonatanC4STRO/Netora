import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { unzipSync, strFromU8 } from "fflate";
import { demo } from "./public/model.mjs";
// The browser loads fflate from /zip.js; in Node use the package itself.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "./zip.js" && context.parentURL?.endsWith("/exchange.mjs")
      ? next("fflate", context)
      : next(specifier, context),
});
const { kml, csv } = await import("./public/exchange.mjs");

test("KML con coordenadas lng,lat, fichas y texto escapado", () => {
  const n = demo();
  n.nodes[0].name = "Central <Norte> & Co";
  Object.assign(n.cables[0], { price: 2550.5, color: "#aabbcc", slackA: 12 });
  n.regions = [
    { id: "r", name: "Sector", color: "#16866a", points: [[0, 0], [1, 0], [1, 1]] },
  ];
  const doc = kml(n, false);
  assert.match(doc, /^<\?xml/);
  assert.match(doc, /Central &lt;Norte&gt; &amp; Co/);
  assert.match(doc, /<coordinates>-74\.067,4\.6582,0<\/coordinates>/);
  assert.match(doc, /<Data name="price"><value>2550\.5<\/value>/);
  assert.match(doc, /<Data name="slackA"><value>12<\/value>/);
  assert.match(doc, /<Data name="a"><value>o<\/value>/);
  assert.match(doc, /<color>ffccbbaa<\/color>/);
  assert.match(doc, /0,0,0 0,1,0 1,1,0 0,0,0<\/coordinates>/);
});

test("KMZ contiene doc.kml idéntico al KML", () => {
  const n = demo();
  const files = unzipSync(kml(n, true));
  assert.deepEqual(Object.keys(files), ["doc.kml"]);
  assert.equal(strFromU8(files["doc.kml"]), kml(n, false));
});

test("CSV para Excel en español sin fórmulas", () => {
  assert.equal(
    csv([
      ["Nombre", 1234.5, "=SUMA(A1)", ' x"y', null],
      ["-5", 3, "+1", "@a", ""],
    ]),
    '\ufeff"Nombre";1234,5;"\'=SUMA(A1)";" x""y";""\r\n' +
      '"\'-5";3;"\'+1";"\'@a";""',
  );
});
