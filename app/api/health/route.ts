import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({
    status: "ok",
    service: "paysplit",
    time: new Date().toISOString(),
  });
}
