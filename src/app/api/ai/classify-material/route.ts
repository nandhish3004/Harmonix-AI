import { NextResponse } from "next/server";

export const runtime = "nodejs";

const BACKEND_URL = process.env.PYTORCH_BACKEND_URL || "http://127.0.0.1:8000";

export async function POST(request: Request) {
  let body: { features?: unknown };
  try {
    body = (await request.json()) as { features?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (!Array.isArray(body?.features) || body.features.length !== 12) {
    return NextResponse.json({ error: "features must be a 12-element array" }, { status: 400 });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${BACKEND_URL}/api/ai/classify-material`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ features: body.features }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return NextResponse.json({ error: `Backend returned ${res.status}` }, { status: 502 });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "MaterialVisionNet backend offline" }, { status: 503 });
  }
}
