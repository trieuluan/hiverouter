import { NextResponse } from "next/server";
import { pingModelByKind } from "./ping";

// POST /api/models/test - Ping a single model via internal completions or embeddings
export async function POST(request) {
  try {
    const { model, kind, connectionId } = await request.json();
    if (!model) return NextResponse.json({ error: "Model required" }, { status: 400 });
    if (connectionId && (typeof connectionId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(connectionId) ||
        !/^(cx|codex)\//.test(model) || (kind && kind !== "llm"))) {
      return NextResponse.json({ error: "Invalid Codex test connection" }, { status: 400 });
    }
    const result = await pingModelByKind(model, kind || "llm", undefined, connectionId);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
