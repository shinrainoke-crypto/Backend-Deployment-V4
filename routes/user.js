import express from "express";
import { getUserProfile, updateUserProfile, upload } from "../controllers/userController.js";
import { verifyAdmin, verifyToken } from "../middleware/authMiddleware.js";
import {
  getAllUsers,
  deleteUser,
  updateUser,
  updateUserAccess,
  countActiveUsers,
} from "../controllers/userController.js";
import {
  confirmEmailChange,
  requestAdminEmailChange,
} from "../controllers/emailChangeController.js";
const router = express.Router();

router.get("/profile", verifyToken, getUserProfile);
router.put("/profile", verifyToken, upload.single("profileImage"), updateUserProfile);
router.get("/", verifyAdmin, getAllUsers);
router.post("/email-change/confirm", confirmEmailChange);
router.post("/admin/:id/email-change", verifyAdmin, requestAdminEmailChange);
router.delete("/:id", verifyAdmin, deleteUser);
router.put("/update/:id", verifyAdmin, updateUser);
router.patch("/access/:id", verifyAdmin, updateUserAccess);
router.get("/count-active", verifyToken, countActiveUsers);


export default router;
