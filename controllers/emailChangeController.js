import { createHash, randomBytes } from "crypto";
import db from "../database/database.js";
import { sendEmail } from "../utils/mailer.js";

const normalizeEmail = (email) => email.trim().toLowerCase();
const isValidEmail = (email) =>
  email.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);

const sendEmailChangeRequest = async (targetUserId, requester, newEmail) => {
  const connection = await db.getConnection();
  let transactionStarted = false;
  let request;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const [users] = await connection.execute(
      "SELECT user_id, firstname, email FROM user WHERE user_id = ? FOR UPDATE",
      [targetUserId]
    );
    if (users.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return { result: "not-found" };
    }

    const user = users[0];
    if (normalizeEmail(user.email || "") === newEmail) {
      await connection.rollback();
      transactionStarted = false;
      return { result: "same-email" };
    }

    const [existingEmails] = await connection.execute(
      "SELECT user_id FROM user WHERE LOWER(email) = ? AND user_id <> ? LIMIT 1",
      [newEmail, targetUserId]
    );
    if (existingEmails.length > 0) {
      await connection.rollback();
      transactionStarted = false;
      return { result: "email-in-use" };
    }

    await connection.execute(
      `UPDATE email_change_request
       SET status = 'superseded'
       WHERE target_user_id = ? AND status = 'pending'`,
      [targetUserId]
    );

    const token = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const [insertResult] = await connection.execute(
      `INSERT INTO email_change_request
        (target_user_id, requested_by_user_id, requested_by_role_id,
         old_email, new_email, token_hash, status, requested_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', NOW(), DATE_ADD(NOW(), INTERVAL 30 MINUTE))`,
      [
        targetUserId,
        requester.id,
        requester.role_id,
        user.email,
        newEmail,
        tokenHash,
      ]
    );

    await connection.commit();
    transactionStarted = false;

    request = {
      id: insertResult.insertId,
      user,
      token,
      oldEmail: user.email,
    };
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback();
    }
    throw error;
  } finally {
    connection.release();
  }

  if (!request) return { result: "not-found" };

  const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
  const confirmationUrl = `${frontendUrl}/confirm-email-change?token=${encodeURIComponent(request.token)}`;
  let verificationEmail;
  try {
    verificationEmail = await sendEmail(
      newEmail,
      "Confirm your Crimson Event Hub email change",
      `<p>Hello ${escapeHtml(request.user.firstname || "there")},</p>
       <p>An email change was requested for your Crimson Event Hub account. Confirm that you own this address by using the link below. Your current email will remain unchanged until you confirm.</p>
       <p><a href="${confirmationUrl}">Confirm email change</a></p>
       <p>This link expires in 30 minutes. If you did not expect this request, ignore this message.</p>`
    );
  } catch (error) {
    console.error("Email-change verification delivery failed:", error);
    verificationEmail = { success: false };
  }

  if (!verificationEmail.success) {
    await db.execute(
      "UPDATE email_change_request SET status = 'delivery_failed' WHERE request_id = ? AND status = 'pending'",
      [request.id]
    );
    return { result: "email-delivery-failed" };
  }

  let oldEmailNotification;
  try {
    oldEmailNotification = await sendEmail(
      request.oldEmail,
      "Email change requested for your Crimson Event Hub account",
      `<p>An email change to ${escapeHtml(newEmail)} was requested for your account.</p>
       <p>Your current email remains unchanged until the new address is verified. If you did not expect this request, contact an administrator.</p>`
    );
  } catch (error) {
    console.error("Could not notify the previous email address about a pending change:", error);
    oldEmailNotification = { success: false };
  }

  if (!oldEmailNotification.success) {
    console.error("Could not notify the previous email address about a pending change.");
  }

  return {
    result: "requested",
    oldEmailNotified: oldEmailNotification.success,
  };
};

const getUserId = (value) => {
  const userId = Number(value);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
};

export const requestAdminEmailChange = async (req, res) => {
  if (req.user?.role_id !== 3) {
    return res.status(403).json({ success: false, message: "Admins only" });
  }

  const targetUserId = getUserId(req.params.id);
  const requestedEmail = typeof req.body?.email === "string"
    ? normalizeEmail(req.body.email)
    : "";
  if (!targetUserId || !isValidEmail(requestedEmail)) {
    return res.status(400).json({ success: false, message: "A valid user ID and email address are required" });
  }

  try {
    const result = await sendEmailChangeRequest(
      targetUserId,
      req.user,
      requestedEmail
    );
    if (result.result === "not-found") {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    if (result.result === "same-email") {
      return res.status(400).json({ success: false, message: "That is already the user's email address" });
    }
    if (result.result === "email-in-use") {
      return res.status(409).json({ success: false, message: "That email address is already associated with another account" });
    }
    if (result.result === "email-delivery-failed") {
      return res.status(502).json({ success: false, message: "Could not send the verification email. The account email was not changed." });
    }
    return res.json({
      success: true,
      message: result.oldEmailNotified
        ? "Verification link sent to the new address, and the current address was notified."
        : "Verification link sent to the new address, but the current address could not be notified.",
      oldEmailNotified: result.oldEmailNotified,
    });
  } catch (error) {
    console.error("Failed to request user email change:", error);
    if (error.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({
        success: false,
        message: "Email-change verification is not configured. Apply the email-change migration.",
      });
    }
    return res.status(500).json({ success: false, message: "Failed to request email change" });
  }
};

export const confirmEmailChange = async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ success: false, message: "Invalid or expired email confirmation link" });
  }

  const tokenHash = createHash("sha256").update(token).digest("hex");
  const connection = await db.getConnection();
  let transactionStarted = false;
  let confirmed;

  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const [requestOwners] = await connection.execute(
      `SELECT target_user_id
       FROM email_change_request
       WHERE token_hash = ? AND status = 'pending' AND expires_at > NOW()`,
      [tokenHash]
    );
    if (requestOwners.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ success: false, message: "This email confirmation link is invalid or expired" });
    }

    const targetUserId = requestOwners[0].target_user_id;
    const [users] = await connection.execute(
      "SELECT user_id FROM user WHERE user_id = ? FOR UPDATE",
      [targetUserId]
    );

    const [requests] = await connection.execute(
      `SELECT request_id, target_user_id, old_email, new_email
       FROM email_change_request
       WHERE token_hash = ? AND status = 'pending' AND expires_at > NOW()
       FOR UPDATE`,
      [tokenHash]
    );
    if (requests.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ success: false, message: "This email confirmation link is invalid or expired" });
    }

    const request = requests[0];
    if (users.length === 0) {
      await connection.execute(
        "UPDATE email_change_request SET status = 'cancelled' WHERE request_id = ?",
        [request.request_id]
      );
      await connection.commit();
      transactionStarted = false;
      return res.status(404).json({ success: false, message: "The account for this email change no longer exists" });
    }

    const [conflicts] = await connection.execute(
      "SELECT user_id FROM user WHERE LOWER(email) = ? AND user_id <> ? LIMIT 1",
      [request.new_email.toLowerCase(), request.target_user_id]
    );
    if (conflicts.length > 0) {
      await connection.execute(
        "UPDATE email_change_request SET status = 'conflict' WHERE request_id = ?",
        [request.request_id]
      );
      await connection.commit();
      transactionStarted = false;
      return res.status(409).json({ success: false, message: "That email address is now associated with another account" });
    }

    await connection.execute(
      "UPDATE user SET email = ? WHERE user_id = ?",
      [request.new_email, request.target_user_id]
    );
    await connection.execute(
      `UPDATE email_change_request
       SET status = 'confirmed', confirmed_at = NOW()
       WHERE request_id = ?`,
      [request.request_id]
    );
    await connection.execute(
      `INSERT INTO user_admin_audit_log
        (actor_user_id, target_user_id, action, before_data, after_data)
       VALUES (NULL, ?, 'email_change_confirmed', ?, ?)`,
      [
        request.target_user_id,
        JSON.stringify({ email: request.old_email }),
        JSON.stringify({ email: request.new_email }),
      ]
    );

    await connection.commit();
    transactionStarted = false;
    confirmed = request;
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback();
    }
    console.error("Failed to confirm email change:", error);
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "That email address is now associated with another account" });
    }
    if (error.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({
        success: false,
        message: "Email-change verification is not configured. Apply the email-change migration.",
      });
    }
    return res.status(500).json({ success: false, message: "Failed to confirm email change" });
  } finally {
    connection.release();
  }

  let oldEmailNotification;
  try {
    oldEmailNotification = await sendEmail(
      confirmed.old_email,
      "Your Crimson Event Hub email was changed",
      `<p>The email address for your account was changed to ${escapeHtml(confirmed.new_email)}.</p>
       <p>If you did not approve this change, contact an administrator.</p>`
    );
  } catch (error) {
    console.error("Could not notify the previous email address after confirmation:", error);
    oldEmailNotification = { success: false };
  }

  return res.json({
    success: true,
    message: "Email address verified and updated successfully",
    oldEmailNotified: oldEmailNotification.success,
  });
};
