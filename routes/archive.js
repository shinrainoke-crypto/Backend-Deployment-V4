// archiveRoute.js
import express from "express";
import { archiveController, deleteArchivedItem, archiveControllerByUser } from "../controllers/archiveController.js";
import {
  listArchivedAccounts,
  permanentlyDeleteArchivedAccount,
  restoreArchivedAccount,
} from "../controllers/archivedAccountController.js";
import { verifyAdmin, verifyToken } from "../middleware/authMiddleware.js"; // optional: only admin can fetch

const router = express.Router();

// Admin fetch archived events/announcements
router.get("/", verifyAdmin, archiveController);

router.delete("/delete", verifyAdmin, deleteArchivedItem);

router.get("/accounts", verifyAdmin, listArchivedAccounts);
router.post("/accounts/:archiveId/restore", verifyAdmin, restoreArchivedAccount);
router.delete("/accounts/:archiveId", verifyAdmin, permanentlyDeleteArchivedAccount);

router.get("/user", verifyToken, archiveControllerByUser);

router.post("/user/delete", verifyToken, deleteArchivedItem);

export default router;
