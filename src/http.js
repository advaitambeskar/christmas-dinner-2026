export const text = (value) => (typeof value === "string" ? value.trim() : "");
export const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const fail = (status, error) => json({ error }, status);
