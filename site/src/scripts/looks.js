// One-tap looks: each sets the season, the weather, the time of day and the
// sun together, as a visitor could set them by hand. The light comes from
// the sun set by hand, so a look works on any date and place, and on a
// track without times. Nothing about a look is kept: its button shows as
// pressed while the four controls hold its values

export const LOOK_OPTIONS = ['season', 'weather', 'time', 'sun'];

export const LOOKS = [
  { id: 'walked', name: 'As walked', values: {} },
  { id: 'golden', name: 'Golden hour', values: { weather: 'clear', sun: '250,6' } },
  { id: 'night', name: 'Starry night', values: { weather: 'clear', sun: '0,-30' } },
  { id: 'winter', name: 'Deep winter', values: { season: 'winter', weather: 'snow' } },
  { id: 'rain', name: 'Rain', values: { weather: 'rain' } },
  { id: 'mist', name: 'Morning mist', values: { weather: 'fog', sun: '100,8' } },
];

// Whether the controls hold this look's values, `valueOf` reading them
export function matches(look, valueOf) {
  return LOOK_OPTIONS.every((name) => look.values[name] === valueOf(name));
}
