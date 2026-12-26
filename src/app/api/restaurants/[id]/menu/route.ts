import { catalogueResponse } from "../../../../../lib/commerce/http";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return catalogueResponse(request, (await params).id);
}
