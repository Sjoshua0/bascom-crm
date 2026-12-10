// Scheduled: weekday mornings about 8 AM Central (13:00 UTC). Does nothing unless email sending is configured.
import { runDigest, emailConfigured } from "../lib/digest-core.mjs";

export default async () => {
  if (!emailConfigured()) return new Response("Email sending isn't configured; nothing sent.");
  const results = await runDigest();
  return new Response(JSON.stringify(results.map((r) => ({ sent: r.sent, reason: r.reason || "" }))));
};

export const config = { schedule: "0 13 * * 1-5" };
