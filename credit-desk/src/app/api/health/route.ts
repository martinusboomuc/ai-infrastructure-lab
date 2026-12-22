/** For the k3s probes. It says the server runs, not that Odoo or Azure answer: restarting this pod
 * would not fix those. */
export function GET() {
  return Response.json({ status: "ok" });
}
