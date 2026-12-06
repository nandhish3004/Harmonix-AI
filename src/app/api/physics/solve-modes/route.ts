import { NextResponse } from "next/server";

export const runtime = "nodejs";

const BACKEND_URL = process.env.PYTORCH_BACKEND_URL || "http://127.0.0.1:8000";

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const aMm = Number(body?.a_mm);
  const bMm = Number(body?.b_mm);
  const thickMm = Number(body?.thickness_mm);
  const eGpa = Number(body?.youngs_modulus_gpa);
  const rho = Number(body?.density_kg_m3);
  if (
    !Number.isFinite(aMm) || aMm <= 0 ||
    !Number.isFinite(bMm) || bMm <= 0 ||
    !Number.isFinite(thickMm) || thickMm <= 0 ||
    !Number.isFinite(eGpa) || eGpa <= 0 ||
    !Number.isFinite(rho) || rho <= 0
  ) {
    return NextResponse.json(
      { error: "a_mm, b_mm, thickness_mm, youngs_modulus_gpa, and density_kg_m3 must be positive numbers" },
      { status: 400 }
    );
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${BACKEND_URL}/api/physics/solve-modes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return NextResponse.json({ error: `Backend returned ${res.status}` }, { status: 502 });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "Physics eigensolver backend offline" }, { status: 503 });
  }
}
