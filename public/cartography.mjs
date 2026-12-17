const z = (...values) => ["interpolate", ["linear"], ["zoom"], ...values];
const fill = (source, color, filter) => ({
  id: source,
  type: "fill",
  source: "base",
  "source-layer": source,
  paint: { "fill-color": color },
  ...(filter ? { filter } : {}),
});
const main = [
  "in",
  ["get", "class"],
  ["literal", ["primary", "trunk", "motorway", "secondary", "tertiary"]],
];
const road = (id, outline) => ({
  id,
  type: "line",
  source: "base",
  "source-layer": "transportation",
  filter: [
    "all",
    ["==", ["geometry-type"], "LineString"],
    [
      "!",
      [
        "in",
        ["get", "class"],
        ["literal", ["rail", "transit", "ferry", "aerialway"]],
      ],
    ],
  ],
  layout: { "line-cap": "round", "line-join": "round" },
  paint: {
    "line-color": [
      "case",
      main,
      outline ? "#a2b4c5" : "#c3d3e3",
      outline ? "#b7c6d5" : "#d4dfe9",
    ],
    "line-width": z(
      5,
      0.6,
      11,
      ["case", main, outline ? 3 : 2, 0.7],
      14,
      ["case", main, outline ? 8 : 6, outline ? 4 : 2.8],
      17,
      ["case", main, outline ? 22 : 19, outline ? 12 : 10],
      20,
      outline ? 70 : 66,
    ),
    "line-opacity": [
      "case",
      ["in", ["get", "class"], ["literal", ["path", "track", "service"]]],
      0.45,
      1,
    ],
  },
});
const labels = (id, source, line) => ({
  id,
  type: "symbol",
  source: "base",
  "source-layer": source,
  minzoom: line ? 11 : 1,
  layout: {
    "text-field": [
      "coalesce",
      ["get", "name:es"],
      ["get", "name"],
      ["get", "name:latin"],
    ],
    "text-font": ["Noto Sans Bold"],
    "text-size": line ? z(11, 10, 15, 13, 18, 16) : z(4, 11, 12, 15, 17, 17),
    "symbol-placement": line ? "line" : "point",
    "symbol-spacing": 250,
    "text-padding": 4,
  },
  paint: {
    "text-color": line ? "#52677b" : "#657886",
    "text-halo-color": "#ffffff",
    "text-halo-width": 1.6,
  },
});
export const cartography = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    base: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
  },
  layers: [
    {
      id: "land",
      type: "background",
      paint: { "background-color": "#f9f8f6" },
    },
    fill("landuse", [
      "match",
      ["get", "class"],
      "residential",
      "#f8f8f8",
      "industrial",
      "#f1f0ef",
      "hospital",
      "#faedea",
      "school",
      "#fbf4e6",
      "cemetery",
      "#e1efdf",
      "#f8f7f4",
    ]),
    fill("landcover", "#dfeedd", [
      "in",
      ["get", "class"],
      ["literal", ["wood", "grass", "forest", "park"]],
    ]),
    fill("park", "#dcefdc"),
    fill("water", "#8edbed"),
    {
      id: "stream",
      type: "line",
      source: "base",
      "source-layer": "waterway",
      paint: { "line-color": "#8edbed", "line-width": z(10, 1, 16, 5, 19, 12) },
    },
    { ...fill("building", "#e6e9ed"), minzoom: 13 },
    road("outline", true),
    road("street", false),
    labels("street-names", "transportation_name", true),
    labels("towns", "place", false),
  ],
};
