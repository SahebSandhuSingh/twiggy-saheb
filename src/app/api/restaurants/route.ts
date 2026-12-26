import { catalogueResponse } from "../../../lib/commerce/http";
export function GET(request: Request) {
  return catalogueResponse(request);
}
