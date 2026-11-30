// A GPX file's length in metres, summed as the tool sums it for trimming:
// along each piece of the track, and across the jumps between pieces. A
// piece with one point is left out, as the tool leaves it out. It only sets
// the end of the trim sliders, and the tool still checks a trim

const RADIUS_M = 6_371_008.8;

function between(a, b) {
  const radians = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * radians) / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(((b.lon - a.lon) * radians) / 2) ** 2;
  return 2 * RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function points(parent, tag) {
  return [...parent.getElementsByTagNameNS('*', tag)]
    .map((point) => ({ lat: Number(point.getAttribute('lat')), lon: Number(point.getAttribute('lon')) }))
    .filter(({ lat, lon }) => Number.isFinite(lat) && Number.isFinite(lon));
}

// The length, or none for a file with no route in it
export async function routeLength(file) {
  const xml = new DOMParser().parseFromString(await file.text(), 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) return undefined;
  let pieces = [...xml.getElementsByTagNameNS('*', 'trkseg')].map((piece) => points(piece, 'trkpt'));
  if (!pieces.some((piece) => piece.length)) pieces = [...xml.getElementsByTagNameNS('*', 'rte')].map((route) => points(route, 'rtept'));
  const kept = pieces.filter((piece) => piece.length > 1).flat();
  let metres = 0;
  for (let at = 1; at < kept.length; at++) metres += between(kept[at - 1], kept[at]);
  return metres > 0 ? metres : undefined;
}
