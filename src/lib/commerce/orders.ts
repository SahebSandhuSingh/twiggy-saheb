import type { Receipt } from "./contracts";
export type History = (Pick<Receipt, "id" | "createdAt" | "status"> &
  Pick<Receipt["cart"], "restaurant" | "total">)[];
