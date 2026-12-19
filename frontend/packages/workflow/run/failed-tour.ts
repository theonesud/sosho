export interface TourPlace {
  readonly path: string;
}

export function failedPaths(
  order: readonly TourPlace[],
  statusOf: (path: string) => string,
): readonly string[] {
  return order.filter((place) => statusOf(place.path) === "failed").map((place) => place.path);
}
