import type { Profile } from "../profile";
export type Constraints = {
  diet?: Profile["diet"];
  exclude?: Profile["allergens"];
  maxTotal?: number;
  maxEta?: number;
};
export type Mutation = { version: number } & (
  | {
      action: "add";
      dishId: string;
      quantity: number;
      switchRestaurant?: boolean;
      constraints?: Constraints;
    }
  | { action: "set"; dishId: string; quantity: number }
  | { action: "remove"; dishId: string }
  | { action: "swap"; dishId: string; replacementId: string }
  | { action: "limit"; maxTotal: number | null }
  | { action: "clear" }
);
export type Decision = "approve" | "high_value" | "decline";
export type CartLine = {
  dishId: string;
  name: string;
  quantity: number;
  price: number;
  total: number;
  prepMinutes: number;
  allergens: Profile["allergens"];
  spiceLevel: number;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
};
export type Cart = {
  version: number;
  restaurant: { id: string; name: string } | null;
  lines: CartLine[];
  constraints: Constraints;
  total: number;
  etaMinutes: number;
  travelMinutes: number;
  address: string;
  city: string;
  budget: number;
  overBudget: boolean;
  highValue: boolean;
  problems: string[];
};
export type Preview = {
  confirmation_id: string;
  expiresAt: string;
  cart: Cart;
  approval_url?: string;
};
export const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type Stage = (typeof stages)[number] | "CANCELLED";
export type Receipt = {
  id: string;
  cart: Cart;
  status: Stage;
  createdAt: string;
  events: { status: Stage; at: string }[];
  canCancel: boolean;
};
