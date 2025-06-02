import { Router } from "express";
import { body, query } from "express-validator";
import { contact } from "@/controllers";
import requestValidator from "@/middlewares/request-validator";
import sessionValidator from "@/middlewares/session-validator";

const router = Router({ mergeParams: true });
router.post("/", async (req, res) => {
    console.log(req.body);

    return "oke"

});
export default router;
