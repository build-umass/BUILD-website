import type { NextApiRequest, NextApiResponse } from "next";
import {
  startBookingSchema,
  startInterview,
} from "../../../../../../database/db/models/interview/evaluations";
import { handleEvaluation } from "../../../../../server/interview/evaluation-route";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return handleEvaluation(req, res, ["POST"], (principal, id) =>
    startInterview(principal, id, startBookingSchema.parse(req.body)),
  );
}
