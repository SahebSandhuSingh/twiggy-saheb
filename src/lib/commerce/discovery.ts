import type { CartLine } from "./contracts";

type Listing = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  priceBand: number;
  openHours: string;
  isOpen: boolean;
  travelMinutes: number;
  distanceKm: number;
};
type Item = Omit<CartLine, "dishId"> & {
  id: string;
  rating: number;
  etaMinutes: number;
  eligible: boolean;
  reasons: string[];
  conflictingAllergens: string[];
};
export type Menu = { restaurant: Listing; items: Item[]; matchingCount: number };
export type Results = {
  city: string;
  budget: number;
  quantity: number;
  total: number;
  offset: number;
  restaurants: (Listing & { matchingCount: number; matches: Item[] })[];
  excluded: Record<string, number>;
};
