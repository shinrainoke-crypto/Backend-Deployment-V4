import db from "../database/database.js";
import {
  purgeExpiredArchivedAccounts,
  restoreArchivedAccount as restoreAccount,
} from "../service/archivedAccountService.js";

export const listArchivedAccounts = async (req, res) => {
  try {
    const page = Math.min(1000000, Math.max(1, parseInt(req.query.page, 10) || 1));
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 10));
    const offset = (page - 1) * pageSize;

    await purgeExpiredArchivedAccounts();
    const [items] = await db.execute(
      `SELECT archive_id AS id, user_id, display_name, email, status,
        DATE_FORMAT(archived_at, '%b %d, %Y %h:%i %p') AS archived_at,
        DATE_FORMAT(DATE_ADD(archived_at, INTERVAL 7 DAY), '%b %d, %Y %h:%i %p') AS expires_at
       FROM archived_account
       ORDER BY archived_at DESC
       LIMIT ${pageSize} OFFSET ${offset}`
    );
    const [[{ totalItems }]] = await db.execute(
      "SELECT COUNT(*) AS totalItems FROM archived_account"
    );

    return res.json({
      success: true,
      items,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
      },
    });
  } catch (error) {
    console.error("Failed to fetch archived accounts:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch archived accounts" });
  }
};

export const restoreArchivedAccount = async (req, res) => {
  const archiveId = Number(req.params.archiveId);
  if (!Number.isSafeInteger(archiveId) || archiveId <= 0) {
    return res.status(400).json({ success: false, message: "Invalid archived account ID" });
  }

  try {
    const restored = await restoreAccount(archiveId);
    if (!restored) {
      return res.status(404).json({ success: false, message: "Archived account not found" });
    }
    return res.json({ success: true, message: "Account restored successfully" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "This account cannot be restored because its email or ID is already in use.",
      });
    }
    console.error("Failed to restore archived account:", error);
    return res.status(500).json({ success: false, message: "Failed to restore account" });
  }
};

export const permanentlyDeleteArchivedAccount = async (req, res) => {
  const archiveId = Number(req.params.archiveId);
  if (!Number.isSafeInteger(archiveId) || archiveId <= 0) {
    return res.status(400).json({ success: false, message: "Invalid archived account ID" });
  }

  try {
    const [result] = await db.execute(
      "DELETE FROM archived_account WHERE archive_id = ?",
      [archiveId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: "Archived account not found" });
    }
    return res.json({ success: true, message: "Archived account permanently deleted" });
  } catch (error) {
    console.error("Failed to permanently delete archived account:", error);
    return res.status(500).json({ success: false, message: "Failed to delete archived account" });
  }
};
