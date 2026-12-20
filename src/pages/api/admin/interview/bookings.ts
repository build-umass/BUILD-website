import type { NextApiRequest, NextApiResponse } from "next";
import {
  bookingsQuerySchema,
  listAdminBookings,
  listBookingPeriods,
  saveBooking,
  saveBookingSchema,
} from "../../../../../database/db/models/interview/bookings";
import { requireAdmin } from "../../../../server/admin-access";
import {
  allowMethods,
  requireInterviewFeature,
  requireInterviewWrite,
  sendInterviewError,
} from "../../../../server/interview/http";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET", "POST"]))
    return;
  const session = await requireAdmin(req, res);
  if (!session || (req.method === "POST" && !requireInterviewWrite(req, res)))
    return;

  try {
    if (req.method === "GET") {
      const query = bookingsQuerySchema.safeParse(req.query);
      if (!query.success)
        return res.status(422).json({
          code: "INVALID_PERIOD",
          error: "Choose an interview period",
        });
      if ("periods" in query.data)
        return res.status(200).json(await listBookingPeriods());
      return res.status(200).json(await listAdminBookings(query.data.periodId));
    }

    const request = saveBookingSchema.safeParse(req.body);
    if (!request.success)
      return res.status(422).json({
        code: "INVALID_BOOKING",
        error: "Choose and confirm a valid booking action",
      });
    return res
      .status(200)
      .json(await saveBooking(request.data, session.adminSessionId));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Admin interview booking request failed");
    return res.status(500).json({
      code: "BOOKING_REQUEST_FAILED",
      error: "Unable to manage interview bookings",
    });
  }
}
