import type { NextApiRequest, NextApiResponse } from "next";
import {
  evaluationSubmissionSchema,
  readEvaluation,
  submitEvaluation,
} from "../../../../../../database/db/models/interview/evaluations";
import { handleEvaluation } from "../../../../../server/interview/evaluation-route";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  return handleEvaluation(req, res, ["GET", "POST"], (principal, id) =>
    req.method === "GET"
      ? readEvaluation(principal, id)
      : submitEvaluation(
          principal,
          id,
          evaluationSubmissionSchema.parse(req.body),
        ),
  );
}
