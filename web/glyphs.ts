/** Outlines on a grid of 24 for the buttons of the preview, by widget. */
const SEARCH = 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM14.5 14.5 20 20';
const PIN = 'M12 21s6-6 6-11a6 6 0 0 0-12 0c0 5 6 11 6 11zM12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z';
const PENCIL = 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3';
const GRID = 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z';
const TABLE = 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 10v9';

const GLYPHS: Record<string, string> = {
  'add-data': 'M12 5v14M5 12h14',
  'basemap-gallery': GRID,
  bookmark: 'M7 4h10v16l-5-4-5 4z',
  chart: 'M4 20h16M7 20v-7M12 20V6M17 20v-10',
  coordinates: 'M12 3v18M3 12h18M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  'coordinate-conversion': 'M12 3v18M3 12h18M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  directions: 'M6 20V9h11M13 5l4 4-4 4',
  draw: PENCIL,
  edit: PENCIL,
  filter: 'M4 5h16l-6 7v7l-4-2v-5z',
  legend: 'M4 5h4v4H4zM4 15h4v4H4zM11 7h9M11 17h9',
  'map-layers': 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
  measurement: 'M3 15L15 3l6 6L9 21zM7 11l2 2M10 8l3 3M13 5l2 2',
  'my-location': PIN,
  'near-me': PIN,
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z',
  query: SEARCH,
  search: SEARCH,
  select: 'M4 4h9M4 4v9M4 17v3h3M17 4h3v3M11 11l9 3-4 2-2 4z',
  share: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7',
  suitability: GRID,
  swipe: 'M4 5h16v14H4zM12 5v14',
  table: TABLE,
  text: 'M5 6h14M12 6v13M9 19h6',
  timeline: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  home: 'M4 11l8-7 8 7M6 10v10h12V10',
  zoomIn: 'M12 6v12M6 12h12',
  zoomOut: 'M6 12h12',
};
const OTHER = 'M5 5h14v14H5z';

export function glyph(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement;
  svg.setAttribute('viewBox', '0 0 24 24');
  path.setAttribute('d', GLYPHS[name] ?? OTHER);
  svg.append(path);
  return svg;
}
