export const RAD = Math.PI / 180;

export type Coordinates = readonly [latitude: number, longitude: number];

// The point on Earth with the sun straight overhead at `date`, to within about half a degree:
// the declination from the day of the year, the longitude from UTC and the equation of time.
export function subsolarPoint(date: Date): Coordinates {
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 0);
  const today = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const day = (today - yearStart) / 86_400_000;
  const b = (2 * Math.PI * (day - 81)) / 365;
  const declination = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365);
  const equationOfTimeMin = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  return [declination, -15 * (hours - 12 + equationOfTimeMin / 60)];
}

// Whether it is dark at `place`. The sun a few degrees under the horizon still reads as day.
export function isNight([latitude, longitude]: Coordinates, date: Date): boolean {
  const [sunLatitude, sunLongitude] = subsolarPoint(date);
  const height =
    Math.sin(latitude * RAD) * Math.sin(sunLatitude * RAD) +
    Math.cos(latitude * RAD) *
      Math.cos(sunLatitude * RAD) *
      Math.cos((longitude - sunLongitude) * RAD);
  return height < -0.05;
}
