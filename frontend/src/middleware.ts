import { NextRequest, NextResponse } from "next/server";

// The backend still enforces credentials. This controls which UI is served by a
// particular frontend deployment, not the authorization of API requests.
export function middleware(request: NextRequest) {
  const surface = process.env.OMNIFEX_UI_SURFACE ?? "combined";
  const admin = request.nextUrl.pathname === "/admin" || request.nextUrl.pathname.startsWith("/admin/");
  if (surface === "customer" && admin) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (surface === "operator" && !admin) {
    return NextResponse.redirect(new URL("/admin", request.url));
  }
  return NextResponse.next();
}
export const config = { matcher: ["/", "/admin/:path*"] };
