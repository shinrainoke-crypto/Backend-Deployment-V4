import db from "../database/database.js";
import bcrypt from "bcryptjs";
import multer from "multer";
import path from "path";
import fs from "fs";
import { deactivateInactiveAccounts } from "../service/inactiveAccountService.js";
import { archiveAccountForDeletion } from "../service/archivedAccountService.js";

// Ensure upload directory exists
const uploadDir = "uploads/profiles";
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Multer setup
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    if (!req.user || !req.user.id) {
      return cb(new Error("User not found for file upload"));
    }
    const ext = path.extname(file.originalname);
    cb(null, `${req.user.id}_${Date.now()}${ext}`);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, 
  fileFilter: (req, file, cb) => {
    const allowedTypes = ["image/jpeg", "image/png", "image/jpg"];
    if (!allowedTypes.includes(file.mimetype)) {
      const error = new Error("Only JPEG and PNG files are allowed");
      error.code = "LIMIT_FILE_TYPES";
      return cb(error, false);
    }
    cb(null, true);
  },
});

// Get user profile
export const getUserProfile = async (req, res) => {
  try {
    const userId = req.user.id;
    const [results] = await db.query("SELECT * FROM user WHERE user_id = ?", [userId]);

    if (results.length === 0) return res.status(404).json({ message: "User not found" });

    const user = results[0];
    res.json({
      id: user.user_id,
      username: user.username,
      email: user.email,
      firstname: user.firstname || "",
      lastname: user.lastname || "",
      birthday: user.birthday || "",
      gender: user.gender || "",
      student_id: user.student_id || "",
      department: user.department || "",
      year_level: user.year_level || "",
      course: user.course || "",
      phone: user.phone || "",
      profile_image: user.profile_image || null,
      created_at: user.created_at ? user.created_at.toISOString() : null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Database error", err });
  }
};

// Update user profile
export const updateUserProfile = async (req, res) => {
  let userId;

  try {
    userId = req.user.id;

    const {
      firstname,
      lastname,
      birthday,
      gender,
      email,
      student_id,
      department,
      year_level,
      course,
      phone,
      currentPassword,
      newPassword,
    } = req.body;

    // Get existing user
    const [results] = await db.query(
      "SELECT * FROM user WHERE user_id = ?",
      [userId]
    );

    if (results.length === 0)
      return res.status(404).json({ message: "User not found" });

    const user = results[0];
    if (
      typeof email === "string" &&
      email.trim() &&
      email.trim().toLowerCase() !== String(user.email || "").toLowerCase()
    ) {
      return res.status(400).json({
        success: false,
        message: "Email changes must be requested through an administrator and verified using the link sent to the new address.",
      });
    }

    let hashedPassword = user.password;

    // ✔ Handle password change
    if (newPassword) {
      if (!currentPassword)
        return res
          .status(400)
          .json({ message: "Current password is required" });

      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch)
        return res
          .status(400)
          .json({ message: "Current password is incorrect" });

      hashedPassword = await bcrypt.hash(newPassword, 10);
    }

    // ✔ Handle profile image
    let profileImagePath = user.profile_image;

    if (req.file) {
      profileImagePath = `/uploads/profiles/${req.file.filename}`;
    }

    // ✔ Update Query
    await db.query(
      `
      UPDATE user SET
        firstname=?, lastname=?, birthday=?, gender=?,
        student_id=?, department=?, year_level=?, course=?, phone=?, 
        password=?, profile_image=?
      WHERE user_id=?
    `,
      [
        firstname || user.firstname,
        lastname || user.lastname,
        birthday || user.birthday,
        gender || user.gender,
        student_id || user.student_id,
        department || user.department,
        year_level || user.year_level,
        course || user.course,
        phone || user.phone,
        hashedPassword,
        profileImagePath,
        userId,
      ]
    );

    res.json({
      success: true,
      message: "Profile updated successfully",
      profile_image: profileImagePath,
    });
  } catch (err) {
    console.error("UPDATE PROFILE ERROR:", err);
    res.status(500).json({ message: "Server error", error: err.message });
  }
};


// Get all users
export const getAllUsers = async (req, res) => {
  try {
    await deactivateInactiveAccounts();
    const [results] = await db.query("SELECT * FROM user");
    res.status(200).json(results);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error fetching users" });
  }
};

// Delete user
export const deleteUser = async (req, res) => {
  try {
    const { id } = req.params;
    const { result, archiveId } = await archiveAccountForDeletion(id);

    if (result === "not-found") {
      return res.status(404).json({ error: "User not found" });
    }
    if (result === "ineligible") {
      return res.status(403).json({ error: "Only inactive or banned accounts can be deleted" });
    }

    res.json({
      success: true,
      message: "Account moved to the deleted-account archive and will be permanently deleted after 7 days.",
      archiveId,
    });
  } catch (err) {
    console.error(err);
    if (err.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({
        error: "Account archive is not configured. Apply Backend/migrations/create_archived_account_table.sql and retry.",
      });
    }
    res.status(500).json({ error: "Failed to delete user", details: err.message });
  }
};

const writeAdminAudit = async (connection, actorId, targetId, action, before, after) => {
  await connection.execute(
    `INSERT INTO user_admin_audit_log
      (actor_user_id, target_user_id, action, before_data, after_data)
     VALUES (?, ?, ?, ?, ?)`,
    [actorId, targetId, action, JSON.stringify(before), JSON.stringify(after)]
  );
};

// Update basic user profile details (admin)
export const updateUser = async (req, res) => {
  if (req.user?.role_id !== 3) {
    return res.status(403).json({ success: false, message: "Admins only" });
  }

  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return res.status(400).json({ success: false, message: "Invalid user ID" });
  }

  const fields = ["firstname", "lastname", "department"];
  const values = {};
  for (const field of fields) {
    if (typeof req.body?.[field] !== "string") {
      return res.status(400).json({ success: false, message: `Invalid ${field}` });
    }
    values[field] = req.body[field].trim();
  }

  const connection = await db.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [users] = await connection.execute(
      "SELECT firstname, lastname, department FROM user WHERE user_id = ? FOR UPDATE",
      [userId]
    );

    if (users.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const before = users[0];
    await connection.execute(
      "UPDATE user SET firstname = ?, lastname = ?, department = ? WHERE user_id = ?",
      [values.firstname, values.lastname, values.department, userId]
    );
    await writeAdminAudit(connection, req.user.id, userId, "profile_updated", before, values);
    await connection.commit();
    transactionStarted = false;
    return res.json({ success: true, message: "User profile updated successfully", user: values });
  } catch (err) {
    if (transactionStarted) await connection.rollback();
    console.error("Admin profile update failed:", err);
    if (err.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({
        success: false,
        message: "Admin audit is not configured. Apply the email-change and audit migration.",
      });
    }
    return res.status(500).json({ success: false, message: "Failed to update user profile" });
  } finally {
    connection.release();
  }
};

export const updateUserAccess = async (req, res) => {
  if (req.user?.role_id !== 3) {
    return res.status(403).json({ success: false, message: "Admins only" });
  }

  const targetUserId = Number(req.params.id);
  const rawRoleId = req.body?.role_id;
  const roleId = rawRoleId === null || rawRoleId === "" ? null : Number(rawRoleId);
  const status = typeof req.body?.status === "string" ? req.body.status.trim().toLowerCase() : "";
  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ success: false, message: "Invalid user ID" });
  }
  if (![1, 2, 3].includes(roleId) && !(roleId === null && status === "pending")) {
    return res.status(400).json({ success: false, message: "Invalid user role" });
  }
  if (!["active", "inactive", "banned", "pending", "rejected"].includes(status)) {
    return res.status(400).json({ success: false, message: "Invalid account status" });
  }
  if (String(targetUserId) === String(req.user.id)) {
    return res.status(400).json({ success: false, message: "You cannot change your own role or status" });
  }

  const connection = await db.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [users] = await connection.execute(
      "SELECT role_id, status FROM user WHERE user_id = ? FOR UPDATE",
      [targetUserId]
    );
    if (users.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const before = { role_id: users[0].role_id, status: users[0].status };
    const after = { role_id: roleId, status };
    await connection.execute(
      "UPDATE user SET role_id = ?, status = ? WHERE user_id = ?",
      [roleId, status, targetUserId]
    );
    await writeAdminAudit(connection, req.user.id, targetUserId, "access_updated", before, after);
    await connection.commit();
    transactionStarted = false;
    return res.json({ success: true, message: "User access updated successfully", user: after });
  } catch (err) {
    if (transactionStarted) await connection.rollback();
    console.error("Admin access update failed:", err);
    if (err.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({
        success: false,
        message: "Admin audit is not configured. Apply the email-change and audit migration.",
      });
    }
    return res.status(500).json({ success: false, message: "Failed to update user access" });
  } finally {
    connection.release();
  }
};

export const countActiveUsers = async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT COUNT(*) AS activeUsers FROM user WHERE status = 'active'"
    );
    res.json({ activeUsers: rows[0].activeUsers });
  } catch (err) {
    console.error("Error fetching active user count:", err);
    res.status(500).json({ msg: "Server error" });
  }
};

