import db from "../database/database.js";
import { sendEmail } from "../utils/mailer.js";

const writeAdminAudit = async (connection, actorId, targetId, action, before, after) => {
  await connection.execute(
    `INSERT INTO user_admin_audit_log
      (actor_user_id, target_user_id, action, before_data, after_data)
     VALUES (?, ?, ?, ?, ?)`,
    [actorId, targetId, action, JSON.stringify(before), JSON.stringify(after)]
  );
};

export const approveOrganizer = async (req, res) => {
  const userId = Number(req.body?.user_id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return res.status(400).json({ msg: "A valid user ID is required" });
  }

  const connection = await db.getConnection();
  let transactionStarted = false;
  let user;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [results] = await connection.execute(
      "SELECT firstname, email, role_id, status FROM user WHERE user_id = ? AND LOWER(status) = 'pending' FOR UPDATE",
      [userId]
    );
    if (results.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ msg: "Pending user not found" });
    }

    user = results[0];
    await connection.execute(
      "UPDATE user SET status = 'active', role_id = 2 WHERE user_id = ?",
      [userId]
    );
    await writeAdminAudit(
      connection,
      req.user.id,
      userId,
      "organizer_approved",
      { role_id: user.role_id, status: user.status },
      { role_id: 2, status: "active" }
    );
    await connection.commit();
    transactionStarted = false;

    // Send approval email
    try {
      const emailResult = await sendEmail(
        user.email,
        "Your Organizer Application is Approved!",
        `<h1>Hi ${user.firstname}!</h1>
         <p>Congratulations! Your application to become an Organizer has been approved.</p>
         <p>You now have full access to Organizer features.</p>`
      );
      
      if (emailResult.success) {
        console.log("✅ Approval email sent to:", user.email);
      } else {
        console.warn("⚠️ Approval email failed:", emailResult);
      }
    } catch (err) {
      console.error("❌ Failed to send approval email:", err);
    }

    return res.json({ msg: "User approved and notified successfully." });
  } catch (err) {
    if (transactionStarted) await connection.rollback();
    console.error("Admin approval error:", err);
    if (err.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({ msg: "Admin audit is not configured. Apply the email-change and audit migration." });
    }
    return res.status(500).json({ msg: "Server error" });
  } finally {
    connection.release();
  }
};

export const rejectOrganizer = async (req, res) => {
  const user_id = req.body?.user_id;

  if (!user_id) {
    return res.status(400).json({ msg: "User ID is required" });
  }

  const targetUserId = Number(user_id);
  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    return res.status(400).json({ msg: "A valid user ID is required" });
  }

  const connection = await db.getConnection();
  let transactionStarted = false;
  let user;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [results] = await connection.execute(
      "SELECT firstname, email, role_id, status FROM user WHERE user_id = ? AND LOWER(status) = 'pending' AND role_id IS NULL FOR UPDATE",
      [targetUserId]
    );

    if (results.length === 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ msg: "Pending organizer request not found" });
    }

    user = results[0];
    await connection.execute(
      "UPDATE user SET status = 'rejected' WHERE user_id = ? AND LOWER(status) = 'pending' AND role_id IS NULL",
      [targetUserId]
    );
    await writeAdminAudit(
      connection,
      req.user.id,
      targetUserId,
      "organizer_rejected",
      { role_id: user.role_id, status: user.status },
      { role_id: user.role_id, status: "rejected" }
    );
    await connection.commit();
    transactionStarted = false;

    let emailSent = false;
    try {
      const emailResult = await sendEmail(
        user.email,
        "Your Organizer Application Update",
        `<h1>Organizer application update</h1>
         <p>Your request to become an organizer was not approved at this time.</p>
         <p>If you have questions, please contact the site administrators.</p>`
      );
      emailSent = emailResult.success;

      if (!emailSent) {
        console.error("Organizer rejection email failed:", emailResult.message);
      }
    } catch (emailError) {
      console.error("Failed to send organizer rejection email:", emailError);
    }

    return res.json({
      msg: emailSent
        ? "Organizer request rejected and applicant notified."
        : "Organizer request rejected, but the notification email could not be sent.",
      emailSent,
    });
  } catch (err) {
    if (transactionStarted) await connection.rollback();
    console.error("Admin organizer rejection error:", err);
    if (err.code === "ER_NO_SUCH_TABLE") {
      return res.status(503).json({ msg: "Admin audit is not configured. Apply the email-change and audit migration." });
    }
    return res.status(500).json({ msg: "Server error" });
  } finally {
    connection.release();
  }
};
